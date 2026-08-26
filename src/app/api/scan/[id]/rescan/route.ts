// POST /api/scan/[id]/rescan — scan the same target again as a NEW job.
//
// A rescan is never an in-place mutation. The original job keeps its evidence,
// its ruleset hash and its score, because "before and after" is only meaningful
// if the before still exists.
import "server-only";

import type { NextRequest } from "next/server";

import type { CreateScanResponse } from "@/contracts/api";
import { getOperatorSession, unauthorized } from "@/lib/auth";
import { allChecks, reapExpiredLeases } from "@/lib/jobs";
import {
  RATE_LIMITS,
  assertJobId,
  createScanJob,
  hitRateLimit,
  jsonResponse,
  rateLimitHeaders,
  requireJob,
  routeHandler,
  scanResponseUrls,
  tooManyRequests,
  verifyRunToken,
} from "@/lib/repo";
import { computeRulesetHash } from "@/lib/scoring";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/scan/[id]/rescan">,
) {
  return routeHandler(async () => {
    const params = await context.params;
    const jobId = assertJobId(params.id);
    const job = await requireJob(jobId);

    const operator = await getOperatorSession();
    if (!verifyRunToken(job, request.headers.get("x-run-token")) && operator === null) {
      throw unauthorized("Rescanning requires the run token for this scan, or an operator session.");
    }

    const hostLimit = await hitRateLimit({
      bucket: `scan:host:${job.host}`,
      limit: RATE_LIMITS.scansPerHostPerTenMinutes.limit,
      windowMs: RATE_LIMITS.scansPerHostPerTenMinutes.windowMs,
    });
    if (!hostLimit.allowed) {
      throw tooManyRequests(
        `${job.host} was scanned very recently. We only scan a site once every ten minutes.`,
        hostLimit.retryAfterSeconds,
      );
    }

    // A rescan re-reads the CURRENT ruleset hash on purpose. If the rules moved
    // since the first scan, the comparison endpoint will honestly refuse to
    // subtract the two scores rather than blaming the site for our change.
    const created = await createScanJob({
      target: {
        requestedUrl: job.requestedUrl,
        normalizedUrl: job.normalizedUrl,
        host: job.host,
      },
      source: job.source === "demo" ? "public" : job.source,
      profile: job.profile,
      rulesetHash: computeRulesetHash(allChecks()),
    });

    await reapExpiredLeases().catch(() => 0);

    const payload: CreateScanResponse = {
      jobId: created.jobId,
      runToken: created.runToken,
      shareToken: created.shareToken,
      ...scanResponseUrls(created.jobId),
    };
    return jsonResponse(payload, { status: 201, headers: rateLimitHeaders(hostLimit) });
  });
}
