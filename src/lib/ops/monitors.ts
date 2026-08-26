// src/lib/ops/monitors.ts — scheduled rescans and regression deltas.
//
// CADENCE HONESTY. This deploys to Vercel Hobby, where scheduled functions run
// AT MOST ONCE PER DAY and the exact time is not ours to choose. So the console
// offers daily, weekly and manual — and says plainly that "daily" means "once a
// day, at a time we do not control". Hourly monitoring is not offered anywhere,
// because we could not deliver it.
//
// DELTA HONESTY. A delta is only shown when `isComparable` from the ruleset
// says the two scans are actually comparable. When they are not, the reason is
// shown instead of a number — a ruleset change must never read as a change to
// the customer's site.
import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";

import { isComparable, type ComparabilityKey, type HeadlineStatus } from "@/contracts/ruleset";
import { db } from "@/db/client";
import {
  monitorRuns,
  monitors,
  scanJobs,
  type MonitorCadence,
} from "@/db/schema";
import { enqueueScan } from "@/lib/ops/scan-bridge";
import { checkTargetUrl, trimmedString } from "@/lib/ops/url";
import { parseCadence } from "@/lib/ops/vocabulary";

export {
  CADENCES,
  CADENCE_LABELS,
  CADENCE_NOTES,
  CRON_REALITY,
  parseCadence,
} from "@/lib/ops/vocabulary";

/* -------------------------------------------------------------------------- */
/* Views                                                                       */
/* -------------------------------------------------------------------------- */

export interface MonitorRunView {
  readonly id: string;
  readonly jobId: string | null;
  readonly jobStatus: string | null;
  readonly score: number | null;
  readonly headlineStatus: HeadlineStatus | null;
  readonly createdAtIso: string;
  readonly demo: boolean;
  /** null when we will not claim a delta. `reason` then says why. */
  readonly delta: number | null;
  readonly comparable: boolean;
  readonly reason: string | null;
}

export interface MonitorView {
  readonly id: string;
  readonly url: string;
  readonly host: string;
  readonly label: string;
  readonly cadence: MonitorCadence;
  readonly active: boolean;
  readonly demo: boolean;
  readonly lastRunAtIso: string | null;
  readonly latestScore: number | null;
  readonly latestDelta: number | null;
  readonly latestReason: string | null;
  readonly runs: readonly MonitorRunView[];
}

interface JobFacts {
  readonly id: string;
  readonly status: string;
  readonly score: number | null;
  readonly headlineStatus: HeadlineStatus | null;
  readonly key: ComparabilityKey;
}

function reasonFor(a: ComparabilityKey, b: ComparabilityKey): string {
  const parts: string[] = [];
  if (a.rulesetHash !== b.rulesetHash) parts.push("the ruleset changed between the two scans");
  if (a.profile !== b.profile) parts.push("the two scans used different evaluation profiles");
  if (a.evidenceSchema !== b.evidenceSchema) parts.push("the evidence schema changed");
  return parts.length === 0
    ? "These scans are not comparable."
    : `No delta shown because ${parts.join(", and ")}.`;
}

export async function listMonitors(limit = 100): Promise<MonitorView[]> {
  const monitorRows = await db
    .select()
    .from(monitors)
    .orderBy(desc(monitors.createdAt))
    .limit(limit);
  if (monitorRows.length === 0) return [];

  const ids = monitorRows.map((row) => row.id);
  const runRows = await db
    .select()
    .from(monitorRuns)
    .where(inArray(monitorRuns.monitorId, ids))
    .orderBy(desc(monitorRuns.createdAt))
    .limit(400);

  const jobIds = runRows
    .map((row) => row.jobId)
    .filter((value): value is string => value !== null);

  const jobRows =
    jobIds.length === 0
      ? []
      : await db
          .select({
            id: scanJobs.id,
            status: scanJobs.status,
            score: scanJobs.scoreDisplayed,
            headlineStatus: scanJobs.headlineStatus,
            rulesetHash: scanJobs.rulesetHash,
            profile: scanJobs.profile,
            evidenceSchema: scanJobs.evidenceSchema,
          })
          .from(scanJobs)
          .where(inArray(scanJobs.id, jobIds));

  const jobById = new Map<string, JobFacts>(
    jobRows.map((row) => [
      row.id,
      {
        id: row.id,
        status: row.status,
        score: row.score,
        headlineStatus: row.headlineStatus,
        key: {
          rulesetHash: row.rulesetHash,
          profile: row.profile,
          evidenceSchema: row.evidenceSchema,
        },
      },
    ]),
  );

  const runsByMonitor = new Map<string, MonitorRunView[]>();
  for (const monitor of monitorRows) runsByMonitor.set(monitor.id, []);

  // runRows are newest-first; walk each monitor's list and compare each run
  // with the next older run that actually produced a score.
  const grouped = new Map<string, typeof runRows>();
  for (const run of runRows) {
    const bucket = grouped.get(run.monitorId) ?? [];
    bucket.push(run);
    grouped.set(run.monitorId, bucket);
  }

  for (const [monitorId, bucket] of grouped) {
    const views: MonitorRunView[] = [];
    for (let index = 0; index < bucket.length; index += 1) {
      const run = bucket[index];
      if (run === undefined) continue;
      const job = run.jobId === null ? undefined : jobById.get(run.jobId);
      const score = job?.score ?? run.score ?? null;

      let delta: number | null = null;
      let comparable = false;
      let reason: string | null = null;

      if (score === null) {
        reason =
          job === undefined
            ? "This run has no finished scan attached yet."
            : `The scan for this run is ${job.status}, so there is no score to compare.`;
      } else {
        let previous: JobFacts | undefined;
        for (let back = index + 1; back < bucket.length; back += 1) {
          const older = bucket[back];
          if (older === undefined || older.jobId === null) continue;
          const olderJob = jobById.get(older.jobId);
          if (olderJob !== undefined && olderJob.score !== null) {
            previous = olderJob;
            break;
          }
        }
        if (previous === undefined) {
          reason = "First scored run for this monitor — nothing to compare it with yet.";
        } else if (job === undefined) {
          reason = "The scan behind this run is no longer available.";
        } else if (!isComparable(job.key, previous.key)) {
          reason = reasonFor(job.key, previous.key);
        } else {
          comparable = true;
          delta = score - (previous.score ?? 0);
        }
      }

      views.push({
        id: run.id,
        jobId: run.jobId,
        jobStatus: job?.status ?? null,
        score,
        headlineStatus: job?.headlineStatus ?? null,
        createdAtIso: run.createdAt.toISOString(),
        demo: run.demo,
        delta,
        comparable,
        reason,
      });
    }
    runsByMonitor.set(monitorId, views);
  }

  return monitorRows.map((row) => {
    const runs = runsByMonitor.get(row.id) ?? [];
    const latest = runs[0];
    return {
      id: row.id,
      url: row.url,
      host: row.host,
      label: row.label,
      cadence: row.cadence,
      active: row.active,
      demo: row.demo,
      lastRunAtIso: row.lastRunAt === null ? null : row.lastRunAt.toISOString(),
      latestScore: latest?.score ?? row.lastScore ?? null,
      latestDelta: latest?.comparable === true ? (latest.delta ?? null) : null,
      latestReason: latest?.reason ?? null,
      runs: runs.slice(0, 12),
    };
  });
}

/** Monitors whose newest comparable delta is negative. Drives the dashboard. */
export function regressions(views: readonly MonitorView[]): readonly MonitorView[] {
  return views.filter(
    (view) => view.latestDelta !== null && view.latestDelta < 0,
  );
}

/* -------------------------------------------------------------------------- */
/* Mutations                                                                   */
/* -------------------------------------------------------------------------- */

export interface MonitorMutation {
  readonly ok: boolean;
  readonly code: "OK" | "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT";
  readonly message: string;
  readonly monitorId?: string;
}

export async function createMonitor(body: Record<string, unknown>): Promise<MonitorMutation> {
  const checked = checkTargetUrl(body["url"]);
  if (!checked.ok) {
    return { ok: false, code: "BAD_REQUEST", message: `That is not a public site URL: ${checked.reason}` };
  }
  const label = trimmedString(body["label"], 80) ?? checked.host;
  const cadence = parseCadence(body["cadence"]);
  if (cadence === null) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: "Cadence must be daily, weekly or manual.",
    };
  }

  const existing = await db
    .select({ id: monitors.id })
    .from(monitors)
    .where(and(eq(monitors.url, checked.url), eq(monitors.active, true)))
    .limit(1);
  if (existing[0] !== undefined) {
    return {
      ok: false,
      code: "CONFLICT",
      message: "There is already an active monitor for that URL.",
      monitorId: existing[0].id,
    };
  }

  const inserted = await db
    .insert(monitors)
    .values({
      url: checked.url,
      host: checked.host,
      label,
      cadence,
      active: true,
      demo: false,
    })
    .returning({ id: monitors.id });

  const created = inserted[0];
  if (created === undefined) {
    return { ok: false, code: "CONFLICT", message: "The monitor could not be created." };
  }
  return { ok: true, code: "OK", message: `Monitoring ${checked.host}.`, monitorId: created.id };
}

export async function updateMonitor(
  monitorId: string,
  body: Record<string, unknown>,
): Promise<MonitorMutation> {
  const rows = await db.select().from(monitors).where(eq(monitors.id, monitorId)).limit(1);
  const monitor = rows[0];
  if (monitor === undefined) {
    return { ok: false, code: "NOT_FOUND", message: "That monitor does not exist." };
  }

  const next: { active?: boolean; cadence?: MonitorCadence; label?: string } = {};
  if (typeof body["active"] === "boolean") next.active = body["active"];
  const cadence = body["cadence"] === undefined ? null : parseCadence(body["cadence"]);
  if (body["cadence"] !== undefined) {
    if (cadence === null) {
      return {
        ok: false,
        code: "BAD_REQUEST",
        message: "Cadence must be daily, weekly or manual.",
      };
    }
    next.cadence = cadence;
  }
  const label = body["label"] === undefined ? null : trimmedString(body["label"], 80);
  if (body["label"] !== undefined) {
    if (label === null) {
      return { ok: false, code: "BAD_REQUEST", message: "Give the monitor a short name." };
    }
    next.label = label;
  }
  if (Object.keys(next).length === 0) {
    return { ok: false, code: "BAD_REQUEST", message: "Nothing to change." };
  }

  await db.update(monitors).set(next).where(eq(monitors.id, monitorId));
  return { ok: true, code: "OK", message: "Monitor updated.", monitorId };
}

export async function deleteMonitor(monitorId: string): Promise<MonitorMutation> {
  const deleted = await db
    .delete(monitors)
    .where(eq(monitors.id, monitorId))
    .returning({ id: monitors.id });
  return deleted[0] === undefined
    ? { ok: false, code: "NOT_FOUND", message: "That monitor does not exist." }
    : { ok: true, code: "OK", message: "Monitor deleted." };
}

/**
 * Run now. The scan is queued, not completed — so the run row is created with
 * no score and says so. The score appears on this screen once the job runner
 * finishes the scan.
 */
export async function runMonitorNow(monitorId: string, now = new Date()): Promise<MonitorMutation> {
  const rows = await db.select().from(monitors).where(eq(monitors.id, monitorId)).limit(1);
  const monitor = rows[0];
  if (monitor === undefined) {
    return { ok: false, code: "NOT_FOUND", message: "That monitor does not exist." };
  }

  const ticket = await enqueueScan({ url: monitor.url, source: "monitor" });
  if (!ticket.ok) {
    return { ok: false, code: "CONFLICT", message: `No scan was started: ${ticket.reason}` };
  }

  await db.insert(monitorRuns).values({
    monitorId,
    jobId: ticket.jobId,
    score: null,
    delta: null,
    comparable: false,
    note: "Manual run. Queued — the score appears here once the scan finishes.",
    demo: false,
  });

  await db
    .update(monitors)
    .set({ lastJobId: ticket.jobId, lastRunAt: now })
    .where(eq(monitors.id, monitorId));

  return {
    ok: true,
    code: "OK",
    message: "Scan queued. The score and delta appear here once it finishes.",
    monitorId,
  };
}
