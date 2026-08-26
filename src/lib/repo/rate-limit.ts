// src/lib/repo/rate-limit.ts — fixed-window counters in `rate_limit_windows`.
//
// Fixed windows, not a sliding log: one upsert per request, no read-modify-write
// race, and nothing that depends on connection identity — all of which matter
// through a transaction-mode pooler. The trade is the usual one: a caller can
// spend two windows' worth of budget across a window boundary. For "don't let
// one IP queue fifty scans" that is entirely adequate.
import "server-only";

import { lt } from "drizzle-orm";

import { getDb, sql } from "@/db/client";
import { rateLimitWindows } from "@/db/schema";
import { tooManyRequests } from "./http";

/* -------------------------------------------------------------------------- */
/* The published limits                                                        */
/* -------------------------------------------------------------------------- */

/**
 * These numbers are a PUBLIC PROMISE: `/docs/api` states them and tells readers
 * to trust the `X-RateLimit-*` headers. They are defined once, here, so the
 * documentation and the enforcement cannot drift apart.
 */
export const RATE_LIMITS = {
  /** Scans per API key per hour. */
  apiScansPerHour: { limit: 10, windowMs: 60 * 60 * 1000 },
  /** Simultaneous un-finished scans per API key. */
  apiConcurrentScans: 2,
  /** Status polls per caller per hour. */
  statusPollsPerHour: { limit: 600, windowMs: 60 * 60 * 1000 },
  /**
   * One scan per target host per ten minutes. This is not only fairness: it is
   * what stops Preflight being pointed at a third-party site as a hammer.
   */
  scansPerHostPerTenMinutes: { limit: 1, windowMs: 10 * 60 * 1000 },
} as const;

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly count: number;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAt: Date;
  readonly retryAfterSeconds: number;
}

export interface RateLimitOptions {
  readonly bucket: string;
  readonly limit: number;
  readonly windowMs: number;
}

function windowStartFor(windowMs: number, now: number): Date {
  return new Date(Math.floor(now / windowMs) * windowMs);
}

/**
 * Count one hit against a bucket and report whether it is allowed. The counter
 * is incremented even when the answer is "no" — a caller that keeps hammering
 * keeps failing for the rest of the window, which is the point.
 */
export async function hitRateLimit(options: RateLimitOptions): Promise<RateLimitDecision> {
  const now = Date.now();
  const windowStart = windowStartFor(options.windowMs, now);
  const resetAt = new Date(windowStart.getTime() + options.windowMs);

  const rows = await sql<{ count: number }[]>`
    INSERT INTO preflight.rate_limit_windows (bucket, window_start, count)
    VALUES (${options.bucket}, ${windowStart}, 1)
    ON CONFLICT (bucket, window_start)
      DO UPDATE SET count = preflight.rate_limit_windows.count + 1
    RETURNING count
  `;

  const count = rows[0]?.count ?? 1;
  const allowed = count <= options.limit;
  return {
    allowed,
    count,
    limit: options.limit,
    remaining: Math.max(0, options.limit - count),
    resetAt,
    retryAfterSeconds: Math.max(1, Math.ceil((resetAt.getTime() - now) / 1000)),
  };
}

/** Same as `hitRateLimit`, but throws the contracted 429 when over budget. */
export async function enforceRateLimit(
  options: RateLimitOptions,
  message: string,
): Promise<RateLimitDecision> {
  const decision = await hitRateLimit(options);
  if (!decision.allowed) throw tooManyRequests(message, decision.retryAfterSeconds);
  return decision;
}

/** The headers `/docs/api` promises. Emitted on success AND on refusal. */
export function rateLimitHeaders(decision: RateLimitDecision): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(decision.limit),
    "X-RateLimit-Remaining": String(decision.remaining),
    "X-RateLimit-Reset": String(Math.floor(decision.resetAt.getTime() / 1000)),
  };
}

/* -------------------------------------------------------------------------- */
/* Concurrency                                                                 */
/* -------------------------------------------------------------------------- */

const INFLIGHT_PREFIX = "v1:inflight:";

function inflightBucket(apiKeyId: string, jobId: string): string {
  return `${INFLIGHT_PREFIX}${apiKeyId}:${jobId}`;
}

/**
 * Record that an API key started a scan.
 *
 * The frozen schema has no column linking a job to the key that created it, and
 * COMMANDMENT 4 forbids adding one. `rate_limit_windows.bucket` is free-form
 * text, so the association lives there: one row per (key, job), aged out by the
 * maintenance cron along with every other window.
 */
export async function registerInFlightScan(apiKeyId: string, jobId: string): Promise<void> {
  await sql`
    INSERT INTO preflight.rate_limit_windows (bucket, window_start, count)
    VALUES (${inflightBucket(apiKeyId, jobId)}, clock_timestamp(), 1)
    ON CONFLICT (bucket, window_start) DO NOTHING
  `;
}

/**
 * How many of this key's scans have not finished. Counted by joining the marker
 * rows back to the jobs themselves, so a crashed worker cannot leak a slot: the
 * moment the job reaches a terminal status it stops counting.
 */
export async function countInFlightScans(apiKeyId: string): Promise<number> {
  const prefix = `${INFLIGHT_PREFIX}${apiKeyId}:`;
  const rows = await sql<{ inflight: number }[]>`
    SELECT count(*)::int AS inflight
    FROM preflight.rate_limit_windows AS r
    JOIN preflight.scan_jobs AS j ON j.id = right(r.bucket, 36)::uuid
    WHERE r.bucket LIKE ${`${prefix}%`}
      AND length(r.bucket) = ${prefix.length + 36}
      AND j.status IN ('queued','running')
  `;
  return rows[0]?.inflight ?? 0;
}

/**
 * Drop windows that closed long ago. Called from the maintenance cron; safe to
 * call at any time and from any number of invocations at once.
 */
export async function pruneRateLimitWindows(olderThanMs = 24 * 60 * 60 * 1000): Promise<number> {
  const db = getDb();
  const cutoff = new Date(Date.now() - olderThanMs);
  const deleted = await db
    .delete(rateLimitWindows)
    .where(lt(rateLimitWindows.windowStart, cutoff))
    .returning({ bucket: rateLimitWindows.bucket });
  return deleted.length;
}
