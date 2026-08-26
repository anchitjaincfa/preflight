// src/lib/repo/jobs.ts — scan_jobs and scan_steps.
//
// COMMANDMENT 15: every transaction here is short and touches nothing but the
// database. No fetch, no provider call, no await on anything that could block
// on a remote host happens between BEGIN and COMMIT.
import "server-only";

import { and, asc, eq, inArray, lt, sql as drizzleSql } from "drizzle-orm";

import type { CreateScanResponse, ScanProgress } from "@/contracts/api";
import { publicEnv, serverEnv } from "@/contracts/env";
import {
  MAX_ATTEMPTS,
  STEP_GRAPH,
  TERMINAL_STEP_STATUSES,
  type EvaluationProfile,
  type JobSource,
  type JobStatus,
  type StepKey,
  type StepStatus,
} from "@/contracts/jobs";
import { EVIDENCE_SCHEMA, RULESET_ID, RULESET_SEMVER } from "@/contracts/ruleset";
import { getDb, sql } from "@/db/client";
import { scanJobs, scanSteps, type ScanJob, type ScanStep } from "@/db/schema";
import { hashPresentedToken, mintTokenPair, verifyToken } from "@/lib/auth";
import { notFound } from "./http";
import type { AcceptedTarget } from "./url";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A malformed id is a 404, not a database error about invalid uuid syntax. */
export function assertJobId(value: unknown): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) throw notFound("No such scan.");
  return value;
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** drizzle surfaces numeric(5,2) as a string. Parse once, here, or not at all. */
export function numericToNumber(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export interface CreateJobInput {
  readonly target: AcceptedTarget;
  readonly source: JobSource;
  readonly profile: EvaluationProfile;
  readonly rulesetHash: string;
  readonly demo?: boolean;
  readonly seedKey?: string | null;
  readonly contactEmail?: string | null;
}

export interface CreatedJob {
  readonly jobId: string;
  readonly runToken: string;
  readonly shareToken: string;
}

/**
 * Create a job and its full 14-step graph in one transaction. Either the whole
 * graph exists or none of it does — a job with a partial graph would deadlock
 * on a dependency that can never be satisfied.
 */
export async function createScanJob(input: CreateJobInput): Promise<CreatedJob> {
  const db = getDb();
  const run = mintTokenPair("run");
  const share = mintTokenPair("share");

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(scanJobs)
      .values({
        requestedUrl: input.target.requestedUrl,
        normalizedUrl: input.target.normalizedUrl,
        host: input.target.host,
        status: "queued",
        source: input.source,
        profile: input.profile,
        rulesetId: RULESET_ID,
        rulesetSemver: RULESET_SEMVER,
        rulesetHash: input.rulesetHash,
        evidenceSchema: EVIDENCE_SCHEMA,
        scannerBuildSha: serverEnv.scannerBuildSha,
        runTokenHash: run.hash,
        shareTokenHash: share.hash,
        demo: input.demo ?? false,
        seedKey: input.seedKey ?? null,
        contactEmail: input.contactEmail ?? null,
      })
      .returning({ id: scanJobs.id });

    const job = inserted[0];
    if (job === undefined) throw new Error("scan_jobs insert returned no row");

    await tx.insert(scanSteps).values(
      STEP_GRAPH.map((spec) => ({
        jobId: job.id,
        seq: spec.seq,
        key: spec.key,
        title: spec.title,
        kind: spec.kind,
        status: "pending" as StepStatus,
        deps: [...spec.deps],
        attempt: 0,
        maxAttempts: MAX_ATTEMPTS,
      })),
    );

    return { jobId: job.id, runToken: run.token, shareToken: share.token };
  });
}

/** The URLs handed back to a caller. Tokens travel in the body, never in a path. */
export function scanResponseUrls(jobId: string): Omit<CreateScanResponse, "jobId" | "runToken" | "shareToken"> {
  const base = publicEnv.appUrl.replace(/\/+$/, "");
  return {
    statusUrl: `${base}/api/scan/${jobId}/status`,
    stepUrl: `${base}/api/scan/${jobId}/step`,
    reportUrl: `${base}/api/scan/${jobId}/report`,
  };
}

export async function loadJob(jobId: string): Promise<ScanJob | null> {
  const db = getDb();
  const rows = await db.select().from(scanJobs).where(eq(scanJobs.id, jobId)).limit(1);
  return rows[0] ?? null;
}

export async function requireJob(jobId: string): Promise<ScanJob> {
  const job = await loadJob(jobId);
  if (job === null) throw notFound("No such scan.");
  return job;
}

export async function loadSteps(jobId: string): Promise<readonly ScanStep[]> {
  const db = getDb();
  return db.select().from(scanSteps).where(eq(scanSteps.jobId, jobId)).orderBy(asc(scanSteps.seq));
}

/**
 * Find a job by its share token. The lookup is by HMAC digest against a unique
 * index; malformed and oversized tokens are rejected before any hashing, and an
 * unknown token is indistinguishable from a wrong one.
 */
export async function findJobByShareToken(token: unknown): Promise<ScanJob | null> {
  const digest = hashPresentedToken(token, "share");
  if (digest === null) return null;
  const db = getDb();
  const rows = await db
    .select()
    .from(scanJobs)
    .where(eq(scanJobs.shareTokenHash, digest))
    .limit(1);
  const job = rows[0];
  if (job === undefined) return null;
  // Belt and braces: re-verify in constant time against the stored bytes.
  return verifyShareToken(job, token) ? job : null;
}

export function verifyRunToken(job: ScanJob, token: unknown): boolean {
  return verifyToken(token, job.runTokenHash, "run");
}

export function verifyShareToken(job: ScanJob, token: unknown): boolean {
  return verifyToken(token, job.shareTokenHash, "share");
}

export function buildProgress(job: ScanJob, steps: readonly ScanStep[]): ScanProgress {
  const completed = steps.filter((step) => TERMINAL_STEP_STATUSES.includes(step.status)).length;
  return {
    jobId: job.id,
    status: job.status,
    requestedUrl: job.requestedUrl,
    startedAt: job.startedAt === null ? null : job.startedAt.toISOString(),
    finishedAt: job.finishedAt === null ? null : job.finishedAt.toISOString(),
    completed,
    total: steps.length,
    steps: steps.map((step) => ({
      key: step.key,
      title: step.title,
      status: step.status,
      durationMs: step.durationMs,
      errorClass: step.errorClass,
    })),
  };
}

/** Mark a job running the first time any of its steps is leased. Idempotent. */
export async function markJobRunning(jobId: string): Promise<void> {
  const db = getDb();
  await db
    .update(scanJobs)
    .set({ status: "running", startedAt: drizzleSql`COALESCE(${scanJobs.startedAt}, now())` })
    .where(and(eq(scanJobs.id, jobId), inArray(scanJobs.status, ["queued", "paused"])));
}

export async function markJobTerminal(
  jobId: string,
  status: Extract<JobStatus, "succeeded" | "failed" | "cancelled">,
  error?: { readonly errorClass: string; readonly message: string },
): Promise<void> {
  const db = getDb();
  await db
    .update(scanJobs)
    .set({
      status,
      finishedAt: drizzleSql`COALESCE(${scanJobs.finishedAt}, now())`,
      errorClass: error?.errorClass ?? null,
      error: error?.message ?? null,
    })
    .where(and(eq(scanJobs.id, jobId), inArray(scanJobs.status, ["queued", "running", "paused"])));
}

/**
 * Recompute `scan_jobs.requests_used` / `decoded_bytes_used` from the parts on
 * record.
 *
 * Nothing used to write these columns at all, so a completed scan reported 0
 * requests and 0 bytes no matter what it had actually spent. They are recomputed
 * ABSOLUTELY rather than incremented: `snapshot_parts` is keyed on
 * (job_id, step_key), so a retried step replaces its part instead of adding a
 * second one, and running this twice writes the same numbers (COMMANDMENT 16).
 *
 * The non-collector rows the runner writes for the same job — evaluation,
 * deliverable and score summaries — carry no `budgetUsed`, and the
 * `jsonb_typeof` guard skips them rather than trusting a cast.
 */
export async function refreshJobBudgetUsage(jobId: string): Promise<void> {
  await sql`
    UPDATE preflight.scan_jobs AS j
    SET requests_used = t.requests_used,
        decoded_bytes_used = t.decoded_bytes_used
    FROM (
      SELECT
        COALESCE(SUM(
          CASE WHEN jsonb_typeof(p.payload #> '{budgetUsed,requests}') = 'number'
               THEN GREATEST((p.payload #>> '{budgetUsed,requests}')::numeric, 0)
               ELSE 0 END), 0)::integer AS requests_used,
        COALESCE(SUM(
          CASE WHEN jsonb_typeof(p.payload #> '{budgetUsed,decodedBytes}') = 'number'
               THEN GREATEST((p.payload #>> '{budgetUsed,decodedBytes}')::numeric, 0)
               ELSE 0 END), 0)::integer AS decoded_bytes_used
      FROM preflight.snapshot_parts AS p
      WHERE p.job_id = ${jobId}::uuid
    ) AS t
    WHERE j.id = ${jobId}::uuid
  `;
}

export interface StepTally {
  readonly total: number;
  readonly terminal: number;
  readonly failed: number;
  readonly succeeded: number;
  readonly remaining: number;
  readonly done: boolean;
}

export function tallySteps(steps: readonly ScanStep[]): StepTally {
  let terminal = 0;
  let failed = 0;
  let succeeded = 0;
  for (const step of steps) {
    if (TERMINAL_STEP_STATUSES.includes(step.status)) terminal += 1;
    if (step.status === "failed") failed += 1;
    if (step.status === "succeeded") succeeded += 1;
  }
  return {
    total: steps.length,
    terminal,
    failed,
    succeeded,
    remaining: steps.length - terminal,
    done: terminal === steps.length,
  };
}

/** Jobs that were started and then abandoned — the cron's cleanup target. */
export async function findAbandonedJobs(
  olderThanMs: number,
  limit: number,
): Promise<readonly { id: string }[]> {
  const db = getDb();
  const cutoff = new Date(Date.now() - olderThanMs);
  return db
    .select({ id: scanJobs.id })
    .from(scanJobs)
    .where(and(inArray(scanJobs.status, ["queued", "running"]), lt(scanJobs.createdAt, cutoff)))
    .orderBy(asc(scanJobs.createdAt))
    .limit(limit);
}

export type { ScanJob, ScanStep, StepKey };
