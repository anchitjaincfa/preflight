// POST /api/v1/scan — the public REST surface.
//
// Two deliberate differences from the internal API:
//
//  1. It answers 202 Accepted, never 200, and the body contains a `status_url`
//     rather than a report. A scan takes tens of seconds; implying otherwise
//     would make every integrator write a broken client.
//  2. It is snake_case. `/docs/api` publishes it that way, and the internal
//     camelCase contract in `@/contracts/api` is frozen — so the mapping
//     happens here, at the boundary, rather than by bending either side.
import "server-only";

import type { NextRequest } from "next/server";

import { publicEnv } from "@/contracts/env";
import type { EvaluationProfile } from "@/contracts/jobs";
import { requireApiKey } from "@/lib/auth";
import { allChecks, reapExpiredLeases } from "@/lib/jobs";
import {
  RATE_LIMITS,
  acceptTarget,
  badRequest,
  countInFlightScans,
  createScanJob,
  hitRateLimit,
  jsonResponse,
  rateLimitHeaders,
  readJson,
  registerInFlightScan,
  routeHandler,
  tooManyRequests,
} from "@/lib/repo";
import { computeRulesetHash } from "@/lib/scoring";

export const runtime = "nodejs";
export const maxDuration = 60;

/** The public, snake_case 202 body. Documented on /docs/api. */
export interface V1CreateScanResponse {
  readonly job_id: string;
  readonly status_url: string;
  readonly share_token: string;
  readonly status: "queued";
  readonly profile: EvaluationProfile;
  readonly requested_url: string;
}

function readProfile(value: unknown): EvaluationProfile {
  if (value === undefined || value === null) return "core";
  if (value === "core" || value === "extended-psi") return value;
  throw badRequest("Unknown profile.", "profile must be 'core' or 'extended-psi'.");
}

export async function POST(request: NextRequest) {
  return routeHandler(async () => {
    const key = await requireApiKey(request, "scan:write");

    const body = await readJson(request);
    const target = acceptTarget(body["url"] ?? body["site_url"]);
    const profile = readProfile(body["profile"]);

    // 10 scans per key per hour — the published number.
    const hourly = await hitRateLimit({
      bucket: `v1:scan:key:${key.id}`,
      limit: RATE_LIMITS.apiScansPerHour.limit,
      windowMs: RATE_LIMITS.apiScansPerHour.windowMs,
    });
    if (!hourly.allowed) {
      throw tooManyRequests(
        `This key may start ${RATE_LIMITS.apiScansPerHour.limit} scans per hour.`,
        hourly.retryAfterSeconds,
      );
    }

    // 2 concurrent scans per key. Counted from jobs that have not finished, so
    // a crashed worker cannot leak a slot.
    const inFlight = await countInFlightScans(key.id);
    if (inFlight >= RATE_LIMITS.apiConcurrentScans) {
      throw tooManyRequests(
        `This key already has ${inFlight} scans running. Wait for one to finish.`,
        30,
      );
    }

    // One scan per target host per ten minutes — politeness to the site being
    // scanned, not just fairness between our callers.
    const hostLimit = await hitRateLimit({
      bucket: `scan:host:${target.host}`,
      limit: RATE_LIMITS.scansPerHostPerTenMinutes.limit,
      windowMs: RATE_LIMITS.scansPerHostPerTenMinutes.windowMs,
    });
    if (!hostLimit.allowed) {
      throw tooManyRequests(
        `${target.host} was scanned very recently. We only scan a site once every ten minutes.`,
        hostLimit.retryAfterSeconds,
      );
    }

    const created = await createScanJob({
      target,
      source: "api",
      profile,
      rulesetHash: computeRulesetHash(allChecks()),
    });
    await registerInFlightScan(key.id, created.jobId);
    await reapExpiredLeases().catch(() => 0);

    const base = publicEnv.appUrl.replace(/\/+$/, "");
    const payload: V1CreateScanResponse = {
      job_id: created.jobId,
      status_url: `${base}/api/v1/scan/${created.jobId}`,
      share_token: created.shareToken,
      status: "queued",
      profile,
      requested_url: target.normalizedUrl,
    };
    // 202: accepted for processing. The report is NOT ready.
    return jsonResponse(payload, { status: 202, headers: rateLimitHeaders(hourly) });
  });
}
