// POST /api/scan/[id]/step — the pump.
//
// The browser calls this in a loop while the progress bar is on screen. It runs
// AT MOST ONE step per call, because `StepResponse` reports a single step and
// because a short call is a call the user can watch. Everything it does,
// `driveJob` also does for the cron — there is no browser-only path.
import "server-only";

import type { NextRequest } from "next/server";

import type { StepResponse } from "@/contracts/api";
import { PERSIST_RESERVE_MS } from "@/contracts/jobs";
import { unauthorized } from "@/lib/auth";
import { driveJob, reapExpiredLeases } from "@/lib/jobs";
import {
  assertJobId,
  jsonResponse,
  requireJob,
  routeHandler,
  verifyRunToken,
} from "@/lib/repo";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Leave headroom inside the 60s function so the response itself is never cut off. */
const INVOCATION_BUDGET_MS = 50_000;

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/scan/[id]/step">,
) {
  return routeHandler(async () => {
    const params = await context.params;
    const jobId = assertJobId(params.id);

    const job = await requireJob(jobId);
    // A token never travels in the query string — it would end up in access logs.
    if (!verifyRunToken(job, request.headers.get("x-run-token"))) {
      throw unauthorized("This scan requires its run token.");
    }

    await reapExpiredLeases(jobId);

    const deadline = Date.now() + INVOCATION_BUDGET_MS - PERSIST_RESERVE_MS;
    const result = await driveJob(jobId, deadline, { maxSteps: 1, skipReap: true });
    const ran = result.ran[0] ?? null;

    const payload: StepResponse = {
      jobId,
      status: result.status,
      ranStep: ran === null ? null : ran.key,
      stepStatus: ran === null ? null : ran.status,
      durationMs: ran === null ? null : ran.durationMs,
      remaining: result.remaining,
      done: result.done,
      progress: result.progress,
    };
    return jsonResponse(payload);
  });
}
