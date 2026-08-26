// src/lib/repo/monitors.ts — claiming monitors for the maintenance cron.
//
// Vercel can deliver a cron more than once. The claim below is the idempotency
// key: `last_run_at` is advanced in the same statement that selects the due
// monitors, so a duplicate delivery a second later selects nothing and no
// second monitor run is created. COMMANDMENT 16.
import "server-only";

import { desc, eq } from "drizzle-orm";

import type { MonitorCadence } from "@/db/schema";
import { getDb, sql } from "@/db/client";
import { monitorRuns, monitors } from "@/db/schema";

export interface DueMonitor {
  readonly id: string;
  readonly url: string;
  readonly host: string;
  readonly label: string;
  readonly cadence: MonitorCadence;
  readonly lastJobId: string | null;
  readonly lastScore: number | null;
  readonly demo: boolean;
}

interface RawMonitorRow {
  readonly id: string;
  readonly url: string;
  readonly host: string;
  readonly label: string;
  readonly cadence: MonitorCadence;
  readonly last_job_id: string | null;
  readonly last_score: number | null;
  readonly demo: boolean;
}

/**
 * Atomically claim up to `limit` monitors that are due, advancing `last_run_at`
 * as part of the same statement. Manual-cadence monitors are never claimed by
 * the cron — they only run when an operator asks.
 */
export async function claimDueMonitors(limit: number): Promise<readonly DueMonitor[]> {
  const rows = await sql<RawMonitorRow[]>`
    WITH due AS (
      SELECT m.id FROM preflight.monitors AS m
      WHERE m.active = true
        AND m.cadence IN ('daily','weekly')
        AND (
          m.last_run_at IS NULL
          OR (m.cadence = 'daily'  AND m.last_run_at < clock_timestamp() - interval '1 day')
          OR (m.cadence = 'weekly' AND m.last_run_at < clock_timestamp() - interval '7 days')
        )
      ORDER BY m.last_run_at NULLS FIRST, m.id
      FOR UPDATE OF m SKIP LOCKED
      LIMIT ${limit}
    )
    UPDATE preflight.monitors AS m
    SET last_run_at = clock_timestamp()
    FROM due AS d WHERE m.id = d.id
    RETURNING m.id, m.url, m.host, m.label, m.cadence, m.last_job_id, m.last_score, m.demo
  `;
  return rows.map((row) => ({
    id: row.id,
    url: row.url,
    host: row.host,
    label: row.label,
    cadence: row.cadence,
    lastJobId: row.last_job_id,
    lastScore: row.last_score,
    demo: row.demo,
  }));
}

export async function recordMonitorRun(input: {
  readonly monitorId: string;
  readonly jobId: string;
  readonly score: number | null;
  readonly delta: number | null;
  readonly comparable: boolean;
  readonly note: string | null;
  readonly demo: boolean;
}): Promise<void> {
  const db = getDb();
  await db.insert(monitorRuns).values({
    monitorId: input.monitorId,
    jobId: input.jobId,
    score: input.score,
    delta: input.delta,
    comparable: input.comparable,
    note: input.note,
    demo: input.demo,
  });
  await db
    .update(monitors)
    .set({ lastJobId: input.jobId, lastScore: input.score })
    .where(eq(monitors.id, input.monitorId));
}

export async function latestMonitorRun(monitorId: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(monitorRuns)
    .where(eq(monitorRuns.monitorId, monitorId))
    .orderBy(desc(monitorRuns.createdAt))
    .limit(1);
  return rows[0] ?? null;
}
