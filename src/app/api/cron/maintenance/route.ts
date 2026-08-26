// GET /api/cron/maintenance — the thing that finishes what nobody watched.
//
// Vercel can deliver a cron more than once, so every action here is idempotent:
//   * reaping an expired lease twice reaps nothing the second time
//   * driving a job is the same `driveJob` a browser uses, and the fence stops
//     two invocations doing the same step
//   * a monitor is CLAIMED by advancing `last_run_at` in the same statement
//     that selects it, so a duplicate delivery selects nothing
//   * pruning old rate-limit windows is a delete of rows that already expired
//
// Uncached, and gated on a bearer secret compared in constant time.
import "server-only";

import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

import { serverEnv } from "@/contracts/env";
import { PERSIST_RESERVE_MS } from "@/contracts/jobs";
import { unauthorized } from "@/lib/auth";
import { abandonJob, allChecks, driveJobSafely, reapExpiredLeases } from "@/lib/jobs";
import {
  claimDueMonitors,
  createScanJob,
  findAbandonedJobs,
  jsonResponse,
  pruneRateLimitWindows,
  recordMonitorRun,
  routeHandler,
} from "@/lib/repo";
import { computeRulesetHash } from "@/lib/scoring";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";
export const revalidate = 0;

const INVOCATION_BUDGET_MS = 50_000;
/** A job that has been queued or running for this long is never finishing. */
const ABANDON_AFTER_MS = 2 * 60 * 60 * 1000;
const MAX_JOBS_PER_RUN = 6;
const MAX_MONITORS_PER_RUN = 5;

function bearerMatches(header: string | null, secret: string): boolean {
  if (header === null) return false;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const presented = match?.[1]?.trim();
  if (presented === undefined) return false;
  const a = Buffer.from(presented, "utf8");
  const b = Buffer.from(secret, "utf8");
  // Length is compared first because timingSafeEqual throws on a mismatch. The
  // length of a secret is not the secret.
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface MaintenanceReport {
  readonly ok: true;
  readonly reapedSteps: number;
  readonly jobsDriven: readonly { jobId: string; ok: boolean; ran: number }[];
  readonly jobsAbandoned: readonly string[];
  readonly monitorsRun: readonly { monitorId: string; jobId: string }[];
  readonly rateLimitWindowsPruned: number;
  readonly durationMs: number;
}

export async function GET(request: NextRequest) {
  return routeHandler(async () => {
    const startedAt = Date.now();
    const secret = serverEnv.cronSecret;
    // No secret configured means the endpoint is closed, not open.
    if (secret === null || !bearerMatches(request.headers.get("authorization"), secret)) {
      throw unauthorized("This endpoint requires the cron bearer secret.");
    }

    const deadline = startedAt + INVOCATION_BUDGET_MS - PERSIST_RESERVE_MS;

    // 1. Rescue every step whose worker died, across all jobs.
    const reapedSteps = await reapExpiredLeases();

    // 2. Start monitors that are due. Claiming advances `last_run_at` in the
    //    same statement, which is what makes a duplicate delivery a no-op.
    const monitorsRun: { monitorId: string; jobId: string }[] = [];
    const due = await claimDueMonitors(MAX_MONITORS_PER_RUN);
    if (due.length > 0) {
      const rulesetHash = computeRulesetHash(allChecks());
      for (const monitor of due) {
        const created = await createScanJob({
          target: {
            requestedUrl: monitor.url,
            normalizedUrl: monitor.url,
            host: monitor.host,
          },
          source: "monitor",
          profile: "core",
          rulesetHash,
          demo: monitor.demo,
        });
        await recordMonitorRun({
          monitorId: monitor.id,
          jobId: created.jobId,
          score: null,
          delta: null,
          // Nothing has been scored yet, so nothing is comparable yet. The
          // delta is filled in by the operator console once the scan lands.
          comparable: false,
          note: "Scheduled rescan started.",
          demo: monitor.demo,
        });
        monitorsRun.push({ monitorId: monitor.id, jobId: created.jobId });
      }
    }

    // 3. Drive whatever is still in flight, oldest first, until the budget runs
    //    out. `driveJobSafely` means one poisoned job cannot stop the sweep.
    const jobsDriven: { jobId: string; ok: boolean; ran: number }[] = [];
    const jobsAbandoned: string[] = [];
    const inFlight = await findAbandonedJobs(0, MAX_JOBS_PER_RUN);
    for (const job of inFlight) {
      if (Date.now() + PERSIST_RESERVE_MS >= deadline) break;
      const driven = await driveJobSafely(job.id, deadline, { skipReap: true });
      jobsDriven.push({ jobId: driven.jobId, ok: driven.ok, ran: driven.ran });
    }

    // 4. Give up, in writing, on jobs that can never finish.
    const stale = await findAbandonedJobs(ABANDON_AFTER_MS, MAX_JOBS_PER_RUN);
    for (const job of stale) {
      await abandonJob(job.id, "This scan was abandoned before it finished.");
      jobsAbandoned.push(job.id);
    }

    const rateLimitWindowsPruned = await pruneRateLimitWindows();

    const payload: MaintenanceReport = {
      ok: true,
      reapedSteps,
      jobsDriven,
      jobsAbandoned,
      monitorsRun,
      rateLimitWindowsPruned,
      durationMs: Date.now() - startedAt,
    };
    return jsonResponse(payload);
  });
}
