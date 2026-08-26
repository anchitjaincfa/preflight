// GET /api/scan/[id]/status — progress for the scan screen.
//
// Carries no findings, no evidence and no tokens: only which steps have run.
// The job id is an unguessable uuid, which is the only thing standing between a
// stranger and the knowledge that someone scanned a URL, so this endpoint is
// readable with the id alone and returns nothing that would be worth guessing
// for.
import "server-only";

import type { NextRequest } from "next/server";

import type { ScanProgress } from "@/contracts/api";
import {
  RATE_LIMITS,
  assertJobId,
  buildProgress,
  clientIp,
  jsonResponse,
  loadSteps,
  rateLimitHeaders,
  requireJob,
  routeHandler,
  hitRateLimit,
  tooManyRequests,
} from "@/lib/repo";
import { reapExpiredLeases } from "@/lib/jobs";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/scan/[id]/status">,
) {
  return routeHandler(async () => {
    const params = await context.params;
    const jobId = assertJobId(params.id);

    const polls = await hitRateLimit({
      bucket: `status:${clientIp(request)}`,
      limit: RATE_LIMITS.statusPollsPerHour.limit,
      windowMs: RATE_LIMITS.statusPollsPerHour.windowMs,
    });
    if (!polls.allowed) {
      throw tooManyRequests("Slow down — that is a lot of polling.", polls.retryAfterSeconds);
    }

    // A user watching a progress bar cannot wait for a daily cron to notice
    // that the worker holding their step died. Reaping here is what unsticks it.
    await reapExpiredLeases(jobId);

    const job = await requireJob(jobId);
    const steps = await loadSteps(jobId);
    const payload: ScanProgress = buildProgress(job, steps);
    return jsonResponse(payload, { headers: rateLimitHeaders(polls) });
  });
}
