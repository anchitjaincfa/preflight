// POST /api/scan — create a scan job and hand back the tokens that drive it.
//
// Creation is deliberately cheap: it writes a job plus its 14-step graph and
// returns. Nothing is fetched here. The first actual work happens when someone
// pumps `/step`, which means a user who closes the tab has still created a job
// the cron can finish.
import "server-only";

import type { NextRequest } from "next/server";

import type { CreateScanResponse } from "@/contracts/api";
import type { EvaluationProfile } from "@/contracts/jobs";
import { allChecks, reapExpiredLeases } from "@/lib/jobs";
import {
  RATE_LIMITS,
  acceptTarget,
  badRequest,
  clientIp,
  createScanJob,
  enforceRateLimit,
  hitRateLimit,
  jsonResponse,
  rateLimitHeaders,
  readJson,
  routeHandler,
  scanResponseUrls,
  tooManyRequests,
} from "@/lib/repo";
import { computeRulesetHash } from "@/lib/scoring";

export const runtime = "nodejs";
export const maxDuration = 60;

function readProfile(value: unknown): EvaluationProfile {
  if (value === undefined || value === null) return "core";
  if (value === "core" || value === "extended-psi") return value;
  throw badRequest("Unknown profile.", "profile must be 'core' or 'extended-psi'.");
}

export async function POST(request: NextRequest) {
  return routeHandler(async () => {
    const body = await readJson(request);
    const target = acceptTarget(body["url"]);
    const profile = readProfile(body["profile"]);

    // Per-caller fairness.
    await enforceRateLimit(
      { bucket: `scan:ip:${clientIp(request)}`, limit: 12, windowMs: 10 * 60 * 1000 },
      "You have started several scans recently. Give it a few minutes.",
    );

    // Per-target politeness. This one is not about fairness to our users: it is
    // what stops Preflight being pointed at someone else's site as a hammer.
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

    // The ruleset hash is stamped on the job at creation, so a scan is always
    // attributable to the exact rules that scored it.
    const rulesetHash = computeRulesetHash(allChecks());

    const created = await createScanJob({
      target,
      source: "public",
      profile,
      rulesetHash,
    });

    // Opportunistic and global: whoever creates a job also rescues any job
    // whose worker died mid-step. The daily Hobby cron is far too slow for that.
    await reapExpiredLeases().catch(() => 0);

    const payload: CreateScanResponse = {
      jobId: created.jobId,
      runToken: created.runToken,
      shareToken: created.shareToken,
      ...scanResponseUrls(created.jobId),
    };
    return jsonResponse(payload, {
      status: 201,
      headers: rateLimitHeaders(hostLimit),
    });
  });
}
