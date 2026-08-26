// src/lib/jobs/lease.ts — the concurrency model.
//
// There is no queue and no worker pool. Any invocation — the browser pump, the
// v1 API, the cron, a monitor — may try to advance any job at any moment, and
// two of them may try at the same instant. Correctness therefore rests on two
// statements:
//
//   1. LEASE: one `UPDATE ... FOR UPDATE SKIP LOCKED` picks exactly one
//      eligible step and stamps a fresh `fence` uuid on it. Twenty callers race
//      and nineteen get nothing.
//   2. COMPLETE: a compare-and-set on (id, fence, status='running') that also
//      writes the snapshot part in the SAME statement. A worker whose lease
//      expired while it was off doing network I/O finds zero rows and must
//      discard its result, because a newer attempt now owns the step.
//
// Everything is expressed as raw SQL through the postgres.js tag rather than
// Drizzle, because these two statements are the ones that must be exactly what
// they look like. Pooler constraints (COMMANDMENT 15) rule out advisory locks,
// LISTEN/NOTIFY and session state, which is why the fence column exists.
import "server-only";

import { LEASE_SECONDS, type StepKey, type StepStatus } from "@/contracts/jobs";
import { sql } from "@/db/client";
import type { JsonValue } from "@/contracts/scanner";
import { PART_BYTES_LIMIT } from "@/contracts/jobs";
import { backoffMs, safeMessage, validationFailure, type StepErrorClass } from "./errors";
import { canonicalJson, sha256Bytes, utf8Bytes } from "@/lib/scoring";

/** A leased step, as the lease statement returns it. */
export interface LeasedStep {
  readonly id: string;
  readonly jobId: string;
  readonly key: StepKey;
  readonly seq: number;
  readonly title: string;
  readonly kind: "collect" | "evaluate" | "materialize";
  readonly status: StepStatus;
  readonly deps: readonly StepKey[];
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly fence: string;
}

interface RawStepRow {
  readonly id: string;
  readonly job_id: string;
  readonly key: StepKey;
  readonly seq: number;
  readonly title: string;
  readonly kind: "collect" | "evaluate" | "materialize";
  readonly status: StepStatus;
  readonly deps: readonly StepKey[] | null;
  readonly attempt: number;
  readonly max_attempts: number;
  readonly fence: string | null;
}

function toLeased(row: RawStepRow): LeasedStep | null {
  if (row.fence === null) return null;
  return {
    id: row.id,
    jobId: row.job_id,
    key: row.key,
    seq: row.seq,
    title: row.title,
    kind: row.kind,
    status: row.status,
    deps: row.deps ?? [],
    attempt: row.attempt,
    maxAttempts: row.max_attempts,
    fence: row.fence,
  };
}

/**
 * Lease the next eligible step of a job, or null when nothing is ready.
 *
 * Eligibility is: attempts remain, it is either pending-and-due or
 * running-with-an-expired-lease, and every declared dependency has reached a
 * TERMINAL state. Note that `failed` and `skipped` satisfy a dependency — a
 * failed acquisition must not deadlock the checks that would have used it; they
 * run and gate themselves to UNKNOWN.
 *
 * The lease runs 70 seconds, comfortably past the 35s work deadline, so the two
 * can never overlap at the boundary.
 */
export async function leaseNextStep(jobId: string): Promise<LeasedStep | null> {
  const rows = await sql<RawStepRow[]>`
    WITH candidate AS MATERIALIZED (
      SELECT s.id FROM preflight.scan_steps AS s
      WHERE s.job_id = ${jobId}::uuid
        AND s.attempt < s.max_attempts
        AND ( (s.status='pending' AND s.available_at <= clock_timestamp())
           OR (s.status='running' AND s.lease_until < clock_timestamp()) )
        AND NOT EXISTS (
          SELECT 1 FROM unnest(s.deps) AS dep(key)
          LEFT JOIN preflight.scan_steps AS d ON d.job_id=s.job_id AND d.key=dep.key
          WHERE d.id IS NULL OR d.status NOT IN ('succeeded','failed','skipped') )
      ORDER BY s.seq, s.id
      FOR UPDATE OF s SKIP LOCKED
      LIMIT 1 )
    UPDATE preflight.scan_steps AS s
    SET status='running', attempt=s.attempt+1, fence=gen_random_uuid(),
        lease_until=clock_timestamp() + (${LEASE_SECONDS}::integer * interval '1 second'),
        started_at=COALESCE(s.started_at, clock_timestamp()),
        attempt_started_at=clock_timestamp(), error_class=NULL, error=NULL
    FROM candidate AS c WHERE s.id=c.id RETURNING s.*
  `;
  const row = rows[0];
  return row === undefined ? null : toLeased(row);
}

/** Serialise a part and enforce the contracted 512 KiB cap before writing it. */
function encodePart(payload: JsonValue): { json: string; bytes: number } {
  const json = canonicalJson(payload);
  const bytes = utf8Bytes(json);
  if (bytes > PART_BYTES_LIMIT) {
    throw validationFailure(
      `Step produced ${bytes} bytes, over the ${PART_BYTES_LIMIT}-byte part limit.`,
    );
  }
  return { json, bytes };
}

/**
 * Fenced completion. The CAS and the snapshot-part write are one statement, so
 * a worker that lost its lease cannot clobber a newer attempt's result.
 *
 * Returns false when the fence no longer matches. The caller MUST then discard
 * its output silently — it is stale by definition, and reporting it as an error
 * would turn a normal race into a visible failure.
 */
export async function completeStepWithPart(args: {
  readonly stepId: string;
  readonly fence: string;
  readonly schemaVersion: string;
  readonly payload: JsonValue;
}): Promise<boolean> {
  const { json, bytes } = encodePart(args.payload);
  const digest = sha256Bytes(json);

  const rows = await sql<{ completed: boolean }[]>`
    WITH won AS (
      UPDATE preflight.scan_steps SET status='succeeded', lease_until=NULL,
        finished_at=clock_timestamp(),
        duration_ms=floor(extract(epoch FROM clock_timestamp()-attempt_started_at)*1000)::integer
      WHERE id=${args.stepId}::uuid AND fence=${args.fence}::uuid AND status='running'
      RETURNING job_id, key, fence ),
    written AS (
      INSERT INTO preflight.snapshot_parts (job_id, step_key, schema_version, fence, payload, payload_bytes, payload_sha256)
      SELECT won.job_id, won.key, ${args.schemaVersion}, won.fence, ${json}::jsonb, ${bytes}::integer, ${digest}
      FROM won
      ON CONFLICT (job_id, step_key) DO UPDATE SET schema_version=EXCLUDED.schema_version,
        fence=EXCLUDED.fence, payload=EXCLUDED.payload, payload_bytes=EXCLUDED.payload_bytes,
        payload_sha256=EXCLUDED.payload_sha256, created_at=clock_timestamp()
      RETURNING 1 )
    SELECT EXISTS (SELECT 1 FROM written) AS completed
  `;
  return rows[0]?.completed === true;
}

/**
 * A collector never throws: an internal failure comes back as a `failed` part
 * whose owned capabilities are UNAVAILABLE. That part still has to be PERSISTED
 * — it is the evidence that lets dependent checks gate to UNKNOWN honestly
 * instead of reading a missing observation as an absence.
 *
 * So this is the fenced completion again, with two differences: the step lands
 * on a non-succeeded status, and when attempts remain it goes back to `pending`
 * with a backoff so a retry can overwrite the part.
 *
 * The part's `fence` is taken from the parameter rather than from RETURNING,
 * because RETURNING yields post-update values and the retry path clears it.
 */
export async function persistPartWithStatus(args: {
  readonly stepId: string;
  readonly fence: string;
  readonly schemaVersion: string;
  readonly payload: JsonValue;
  /** "skipped" is terminal and never retried; "failed" retries while attempts last. */
  readonly outcome: "failed" | "skipped";
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly errorClass: StepErrorClass;
  readonly message: string;
  readonly retryable: boolean;
}): Promise<{ applied: boolean; terminal: boolean; status: StepStatus }> {
  const { json, bytes } = encodePart(args.payload);
  const digest = sha256Bytes(json);
  const exhausted =
    args.outcome === "skipped" || !args.retryable || args.attempt >= args.maxAttempts;
  const landing: StepStatus =
    args.outcome === "skipped" ? "skipped" : exhausted ? "failed" : "pending";
  const delayMs = exhausted ? 0 : backoffMs(args.attempt);

  const rows = await sql<{ written: boolean }[]>`
    WITH won AS (
      UPDATE preflight.scan_steps SET
        status = ${landing},
        lease_until = NULL,
        available_at = clock_timestamp() + (${delayMs}::integer * interval '1 millisecond'),
        finished_at = ${exhausted ? sql`clock_timestamp()` : sql`finished_at`},
        duration_ms = floor(extract(epoch FROM clock_timestamp()-attempt_started_at)*1000)::integer,
        error_class = ${args.errorClass},
        error = ${safeMessage(args.message)}
      WHERE id=${args.stepId}::uuid AND fence=${args.fence}::uuid AND status='running'
      RETURNING job_id, key ),
    written AS (
      INSERT INTO preflight.snapshot_parts (job_id, step_key, schema_version, fence, payload, payload_bytes, payload_sha256)
      SELECT won.job_id, won.key, ${args.schemaVersion}, ${args.fence}::uuid, ${json}::jsonb, ${bytes}::integer, ${digest}
      FROM won
      ON CONFLICT (job_id, step_key) DO UPDATE SET schema_version=EXCLUDED.schema_version,
        fence=EXCLUDED.fence, payload=EXCLUDED.payload, payload_bytes=EXCLUDED.payload_bytes,
        payload_sha256=EXCLUDED.payload_sha256, created_at=clock_timestamp()
      RETURNING 1 )
    SELECT EXISTS (SELECT 1 FROM written) AS written
  `;
  const applied = rows[0]?.written === true;
  return { applied, terminal: exhausted && applied, status: landing };
}

/**
 * Record a failed attempt. Under `max_attempts` the step goes back to `pending`
 * with a backoff on `available_at`; at the limit it becomes terminally `failed`
 * and the JOB CARRIES ON — dependent checks will gate to UNKNOWN, lowering
 * coverage rather than the score.
 *
 * Fenced like completion: a worker that lost its lease may not mark a newer
 * attempt as failed.
 */
export async function failStep(args: {
  readonly stepId: string;
  readonly fence: string;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly errorClass: StepErrorClass;
  readonly message: string;
  readonly retryable: boolean;
}): Promise<{ applied: boolean; terminal: boolean }> {
  const exhausted = !args.retryable || args.attempt >= args.maxAttempts;
  const delayMs = exhausted ? 0 : backoffMs(args.attempt);
  const message = safeMessage(args.message);

  const rows = await sql<{ status: StepStatus }[]>`
    UPDATE preflight.scan_steps SET
      status = ${exhausted ? "failed" : "pending"},
      lease_until = NULL,
      fence = NULL,
      available_at = clock_timestamp() + (${delayMs}::integer * interval '1 millisecond'),
      finished_at = ${exhausted ? sql`clock_timestamp()` : sql`finished_at`},
      duration_ms = floor(extract(epoch FROM clock_timestamp()-attempt_started_at)*1000)::integer,
      error_class = ${args.errorClass},
      error = ${message}
    WHERE id=${args.stepId}::uuid AND fence=${args.fence}::uuid AND status='running'
    RETURNING status
  `;
  const row = rows[0];
  return { applied: row !== undefined, terminal: exhausted && row !== undefined };
}

/** Mark a step skipped without running it. Fenced. */
export async function skipStep(args: {
  readonly stepId: string;
  readonly fence: string;
  readonly reason: string;
}): Promise<boolean> {
  const rows = await sql<{ id: string }[]>`
    UPDATE preflight.scan_steps SET
      status='skipped', lease_until=NULL, fence=NULL, finished_at=clock_timestamp(),
      duration_ms=floor(extract(epoch FROM clock_timestamp()-attempt_started_at)*1000)::integer,
      error_class='SKIPPED', error=${safeMessage(args.reason)}
    WHERE id=${args.stepId}::uuid AND fence=${args.fence}::uuid AND status='running'
    RETURNING id
  `;
  return rows.length > 0;
}

/**
 * Return steps whose lease has expired to a runnable state — or to `failed`
 * when their attempts are spent.
 *
 * Called opportunistically on job creation, on every `/step` pump and on every
 * status read, because the daily Hobby-tier cron is far too slow to rescue a
 * user who is watching a progress bar right now. Idempotent: reaping twice
 * reaps nothing the second time.
 */
export async function reapExpiredLeases(jobId?: string): Promise<number> {
  const rows =
    jobId === undefined
      ? await sql<{ id: string }[]>`
          UPDATE preflight.scan_steps SET
            status = CASE WHEN attempt >= max_attempts THEN 'failed' ELSE 'pending' END,
            lease_until = NULL,
            fence = NULL,
            available_at = clock_timestamp(),
            finished_at = CASE WHEN attempt >= max_attempts THEN clock_timestamp() ELSE finished_at END,
            error_class = COALESCE(error_class, 'LEASE_EXPIRED'),
            error = COALESCE(error, 'The worker holding this step stopped before it finished.')
          WHERE status='running' AND lease_until IS NOT NULL AND lease_until < clock_timestamp()
          RETURNING id
        `
      : await sql<{ id: string }[]>`
          UPDATE preflight.scan_steps SET
            status = CASE WHEN attempt >= max_attempts THEN 'failed' ELSE 'pending' END,
            lease_until = NULL,
            fence = NULL,
            available_at = clock_timestamp(),
            finished_at = CASE WHEN attempt >= max_attempts THEN clock_timestamp() ELSE finished_at END,
            error_class = COALESCE(error_class, 'LEASE_EXPIRED'),
            error = COALESCE(error, 'The worker holding this step stopped before it finished.')
          WHERE job_id=${jobId}::uuid AND status='running'
            AND lease_until IS NOT NULL AND lease_until < clock_timestamp()
          RETURNING id
        `;
  return rows.length;
}

/**
 * Pure dependency resolution, mirroring the SQL predicate above. The runner
 * does not use it — the database is authoritative — but it is what lets the
 * eligibility rule be tested without a live PostgreSQL.
 */
export interface StepStateView {
  readonly key: StepKey;
  readonly seq: number;
  readonly status: StepStatus;
  readonly deps: readonly StepKey[];
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly availableAt: number;
  readonly leaseUntil: number | null;
}

export const TERMINAL: readonly StepStatus[] = ["succeeded", "failed", "skipped"];

export function isEligible(step: StepStateView, all: readonly StepStateView[], now: number): boolean {
  if (step.attempt >= step.maxAttempts) return false;
  const runnable =
    (step.status === "pending" && step.availableAt <= now) ||
    (step.status === "running" && step.leaseUntil !== null && step.leaseUntil < now);
  if (!runnable) return false;
  for (const dep of step.deps) {
    const upstream = all.find((candidate) => candidate.key === dep);
    // A dependency that does not exist can never become terminal: the graph is
    // broken and the step must not be leased.
    if (upstream === undefined) return false;
    if (!TERMINAL.includes(upstream.status)) return false;
  }
  return true;
}

/** The step the lease statement would pick: lowest `seq` among eligible ones. */
export function nextEligible(
  all: readonly StepStateView[],
  now: number,
): StepStateView | null {
  const eligible = all.filter((step) => isEligible(step, all, now));
  if (eligible.length === 0) return null;
  return eligible.reduce((best, step) => (step.seq < best.seq ? step : best));
}
