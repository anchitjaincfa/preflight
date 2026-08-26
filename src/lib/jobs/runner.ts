// src/lib/jobs/runner.ts — `driveJob` is the ONE executor.
//
// The browser pump, the v1 API, the cron, the monitors, a rescan and a lead
// batch all advance a scan through this function and nothing else. There is no
// second code path that assumes a browser is open, because there frequently
// isn't one: a caller can close the tab mid-scan and the cron has to be able to
// finish the job with exactly the same code.
//
// Each turn of the loop is: lease -> load parts -> assemble -> run -> validate
// -> fenced-complete. The database is authoritative about eligibility, the
// fence is authoritative about who may persist, and neither depends on this
// process still being alive.
import "server-only";

import { and, eq, sql as drizzleSql } from "drizzle-orm";

import type { JobStatus, StepKey, StepStatus } from "@/contracts/jobs";
import { PERSIST_RESERVE_MS, WORK_DEADLINE_MS } from "@/contracts/jobs";
import { getDb } from "@/db/client";
import { scanJobs } from "@/db/schema";
import {
  buildProgress,
  loadJob,
  loadSnapshotParts,
  loadSteps,
  markJobRunning,
  markJobTerminal,
  refreshJobBudgetUsage,
  tallySteps,
} from "@/lib/repo";
import type { ScanProgress } from "@/contracts/api";
import type { ScanJob } from "@/db/schema";
import { dispatchStep, type DispatchResult } from "./dispatch";
import { classifyThrown } from "./errors";
import {
  completeStepWithPart,
  failStep,
  leaseNextStep,
  persistPartWithStatus,
  reapExpiredLeases,
  type LeasedStep,
} from "./lease";
import { assertSnapshotWithinLimit, buildSnapshot, type SnapshotJobFacts } from "./snapshot";

export interface DriveOptions {
  /** Stop after this many steps. The browser pump passes 1. */
  readonly maxSteps?: number;
  /** Skip the opportunistic reap — the caller has just done one. */
  readonly skipReap?: boolean;
}

export interface RanStep {
  readonly key: StepKey;
  readonly status: StepStatus;
  readonly durationMs: number;
}

export interface DriveResult {
  readonly jobId: string;
  readonly status: JobStatus;
  readonly ran: readonly RanStep[];
  readonly remaining: number;
  readonly done: boolean;
  readonly progress: ScanProgress;
}

function jobFacts(job: ScanJob): SnapshotJobFacts {
  return {
    id: job.id,
    source: job.source,
    profile: job.profile,
    requestedUrl: job.requestedUrl,
    normalizedUrl: job.normalizedUrl,
    host: job.host,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    rulesetId: job.rulesetId,
    rulesetSemver: job.rulesetSemver,
    rulesetHash: job.rulesetHash,
    evidenceSchema: job.evidenceSchema,
    scannerBuildSha: job.scannerBuildSha,
  };
}

/**
 * Advance a job for as long as the invocation's deadline allows.
 *
 * `deadlineMs` is an ABSOLUTE epoch-ms wall for the whole call, normally
 * `Date.now() + 50_000` under a 60s function. A step is only started when there
 * is room for its 35s work deadline plus the 5s persist reserve; the 70s lease
 * always outlives both, so two workers can never overlap at the boundary.
 */
export async function driveJob(
  jobId: string,
  deadlineMs: number,
  options: DriveOptions = {},
): Promise<DriveResult> {
  const maxSteps = options.maxSteps ?? Number.POSITIVE_INFINITY;

  // The Hobby-tier cron runs daily, which is far too slow to rescue a user who
  // is watching a progress bar. Reaping here is what actually unsticks a job
  // whose worker was killed mid-step.
  if (options.skipReap !== true) await reapExpiredLeases(jobId);

  const job = await loadJob(jobId);
  if (job === null) {
    throw new Error(`driveJob called for unknown job ${jobId}`);
  }
  const facts = jobFacts(job);

  const ran: RanStep[] = [];
  let startedJob = job.status !== "queued";

  while (ran.length < maxSteps) {
    // Leave the persist reserve untouched: a step that cannot finish AND write
    // its part is worse than a step that was never started.
    if (Date.now() + PERSIST_RESERVE_MS >= deadlineMs) break;

    const step = await leaseNextStep(jobId);
    if (step === null) break;

    if (!startedJob) {
      await markJobRunning(jobId);
      startedJob = true;
    }

    const stepDeadline = Math.min(
      Date.now() + WORK_DEADLINE_MS,
      deadlineMs - PERSIST_RESERVE_MS,
    );
    const startedAt = Date.now();
    const status = await runOneStep(facts, step, stepDeadline);
    ran.push({ key: step.key, status, durationMs: Date.now() - startedAt });
  }

  const steps = await loadSteps(jobId);
  const tally = tallySteps(steps);

  // The job is only settled once every step is terminal. A scan whose
  // `finalize` step failed is a failed scan: without a score there is nothing
  // honest to show. A scan where a COLLECTION step failed still succeeds — the
  // checks that needed it gated to UNKNOWN, which lowers coverage, not truth.
  if (tally.done) {
    const finalize = steps.find((candidate) => candidate.key === "finalize");
    if (finalize !== undefined && finalize.status === "succeeded") {
      await markJobTerminal(jobId, "succeeded");
    } else {
      await markJobTerminal(jobId, "failed", {
        errorClass: finalize?.errorClass ?? "INTERNAL",
        message: finalize?.error ?? "The scan could not be scored.",
      });
    }
  }

  const refreshed = (await loadJob(jobId)) ?? job;
  return {
    jobId,
    status: refreshed.status,
    ran,
    remaining: tally.remaining,
    done: tally.done,
    progress: buildProgress(refreshed, steps),
  };
}

/**
 * Run exactly one leased step and land it. Returns the status the step reached,
 * or "running" when this worker lost its fence and had to discard its result —
 * the step is still owned by someone else and will land on their statement.
 */
async function runOneStep(
  job: SnapshotJobFacts,
  step: LeasedStep,
  deadlineMs: number,
): Promise<StepStatus> {
  let result: DispatchResult;
  try {
    // Reassembled from persisted parts on EVERY step: nothing survives in
    // memory between serverless invocations, and this is the same code path a
    // cold cron invocation takes.
    const parts = await loadSnapshotParts(job.id);
    const snapshot = buildSnapshot(job, parts);
    if (step.kind !== "collect") assertSnapshotWithinLimit(snapshot);

    result = await dispatchStep({ job, step, snapshot, parts, deadlineMs });
  } catch (error) {
    const failure = classifyThrown(error);
    const landed = await failStep({
      stepId: step.id,
      fence: step.fence,
      attempt: step.attempt,
      maxAttempts: step.maxAttempts,
      errorClass: failure.errorClass,
      message: failure.message,
      retryable: failure.retryable,
    });
    if (!landed.applied) return "running";
    return landed.terminal ? "failed" : "pending";
  }

  if (result.status === "succeeded") {
    const won = await completeStepWithPart({
      stepId: step.id,
      fence: step.fence,
      schemaVersion: result.schemaVersion,
      payload: result.payload,
    });
    // Zero rows: our lease expired and a newer attempt owns the step. Discard
    // silently — reporting this as an error would turn a normal race into a
    // visible failure.
    if (!won) return "running";

    if (step.key === "finalize" && result.score !== undefined) {
      await writeScore(job.id, result);
    }
    await recordBudgetUsage(job.id, step);
    return "succeeded";
  }

  // A collector that failed internally still produced a part worth keeping:
  // its capabilities are UNAVAILABLE, which is what lets dependent checks gate
  // to UNKNOWN instead of misreading a missing observation as an absence.
  const landed = await persistPartWithStatus({
    stepId: step.id,
    fence: step.fence,
    schemaVersion: result.schemaVersion,
    payload: result.payload,
    outcome: result.status,
    attempt: step.attempt,
    maxAttempts: step.maxAttempts,
    errorClass: result.errorClass ?? "INTERNAL",
    message: result.message ?? `Step ${step.key} did not complete.`,
    retryable: result.status !== "skipped",
  });
  if (!landed.applied) return "running";
  await recordBudgetUsage(job.id, step);
  return landed.status;
}

/**
 * Persist the scan's real outbound spend after a collection step lands.
 *
 * Recomputed from `snapshot_parts` rather than incremented, so it is correct
 * even when two invocations advanced two independent steps of the same job at
 * the same moment. It is a reporting figure — the ledgers, not this column, are
 * what actually stop a scan overspending — so a failure to write it must never
 * take down a step that has already landed successfully.
 */
async function recordBudgetUsage(jobId: string, step: LeasedStep): Promise<void> {
  if (step.kind !== "collect") return;
  try {
    await refreshJobBudgetUsage(jobId);
  } catch {
    // Left for the next step (or the next drive) to recompute.
  }
}

/**
 * Write the score onto the job row. Only the worker that won the finalize fence
 * gets here, and the values are a pure function of `check_results`, so running
 * it twice writes the same numbers.
 */
async function writeScore(jobId: string, result: DispatchResult): Promise<void> {
  const score = result.score;
  if (score === undefined) return;
  const db = getDb();
  await db
    .update(scanJobs)
    .set({
      scoreRaw: score.rawScore,
      scoreDisplayed: score.displayedScore,
      headlineStatus: score.headlineStatus,
      coverage: score.coverage.toFixed(2),
      pillarScores: score.pillars,
      ...(result.stack === undefined
        ? {}
        : { stack: result.stack as unknown as ScanJob["stack"] }),
      finishedAt: drizzleSql`COALESCE(${scanJobs.finishedAt}, now())`,
    })
    .where(eq(scanJobs.id, jobId));
}

/**
 * Drive a job without letting one bad job take down a batch. Used by the cron
 * and by lead batches, where the caller is looping over many jobs.
 */
export async function driveJobSafely(
  jobId: string,
  deadlineMs: number,
  options: DriveOptions = {},
): Promise<{ jobId: string; ok: boolean; ran: number; error: string | null }> {
  try {
    const result = await driveJob(jobId, deadlineMs, options);
    return { jobId, ok: true, ran: result.ran.length, error: null };
  } catch (error) {
    return { jobId, ok: false, ran: 0, error: classifyThrown(error).message };
  }
}

/** Mark a job that can never make progress as failed. Idempotent. */
export async function abandonJob(jobId: string, reason: string): Promise<void> {
  const db = getDb();
  await db
    .update(scanJobs)
    .set({
      status: "failed",
      errorClass: "ABANDONED",
      error: reason,
      finishedAt: drizzleSql`COALESCE(${scanJobs.finishedAt}, now())`,
    })
    .where(and(eq(scanJobs.id, jobId), drizzleSql`${scanJobs.status} in ('queued','running')`));
}
