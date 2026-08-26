// src/lib/ops/manual.ts — the manual-review checklist.
//
// COMMANDMENT 14. A manual result is a HUMAN OBSERVATION recorded alongside the
// automated evidence. This module writes to `manual_tasks` and to nothing else:
// it cannot alter a `check_results` row, a score, a coverage figure or a piece
// of evidence, and the screen says so.
import "server-only";

import { and, eq, sql } from "drizzle-orm";

import type { ManualTask } from "@/contracts/api";
import type { CheckState, Pillar } from "@/contracts/scanner";
import { db } from "@/db/client";
import { checkResults, manualTasks, scanJobs, type ManualTaskStatus } from "@/db/schema";
import { MANUAL_STATUS_LABELS, MAX_MANUAL_NOTE } from "@/lib/ops/vocabulary";

export {
  MANUAL_STATUSES,
  MANUAL_STATUS_CLASSES,
  MANUAL_STATUS_LABELS,
  MAX_MANUAL_NOTE,
  parseManualStatus,
} from "@/lib/ops/vocabulary";

export interface ManualTaskView extends ManualTask {
  readonly id: string;
  readonly updatedAtIso: string;
}

export interface ManualJobView {
  readonly jobId: string;
  readonly requestedUrl: string;
  readonly host: string;
  readonly jobStatus: string;
  readonly demo: boolean;
  readonly tasks: readonly ManualTaskView[];
  readonly done: number;
  readonly total: number;
  /** Read-only context: what the automated pass concluded. Never edited here. */
  readonly automated: Readonly<Record<CheckState, number>>;
}

export async function getManualJobView(jobId: string): Promise<ManualJobView | null> {
  const jobRows = await db
    .select({
      id: scanJobs.id,
      requestedUrl: scanJobs.requestedUrl,
      host: scanJobs.host,
      status: scanJobs.status,
      demo: scanJobs.demo,
    })
    .from(scanJobs)
    .where(eq(scanJobs.id, jobId))
    .limit(1);
  const job = jobRows[0];
  if (job === undefined) return null;

  const [taskRows, stateRows] = await Promise.all([
    db
      .select()
      .from(manualTasks)
      .where(eq(manualTasks.jobId, jobId))
      .orderBy(manualTasks.pillar, manualTasks.key),
    db
      .select({ state: checkResults.state, total: sql<number>`count(*)::int` })
      .from(checkResults)
      .where(eq(checkResults.jobId, jobId))
      .groupBy(checkResults.state),
  ]);

  const automated: Record<CheckState, number> = {
    PASS: 0,
    FAIL: 0,
    UNKNOWN: 0,
    NOT_APPLICABLE: 0,
  };
  for (const row of stateRows) automated[row.state] = row.total;

  const tasks: ManualTaskView[] = taskRows.map((row) => ({
    id: row.id,
    key: row.key,
    pillar: row.pillar as Pillar,
    title: row.title,
    instructions: row.instructions,
    expected: row.expected,
    status: row.status,
    note: row.note,
    updatedAtIso: row.updatedAt.toISOString(),
  }));

  return {
    jobId: job.id,
    requestedUrl: job.requestedUrl,
    host: job.host,
    jobStatus: job.status,
    demo: job.demo,
    tasks,
    done: tasks.filter((task) => task.status !== "todo").length,
    total: tasks.length,
    automated,
  };
}

export interface ManualUpdateResult {
  readonly ok: boolean;
  readonly message: string;
  readonly updatedAtIso: string | null;
}

/**
 * Writes one manual task. Idempotent: the same status and note applied twice
 * produces the same row. Touches nothing automated.
 */
export async function updateManualTask(
  jobId: string,
  taskKey: string,
  status: ManualTaskStatus,
  note: string | null,
  now = new Date(),
): Promise<ManualUpdateResult> {
  const trimmed = note === null ? null : note.trim().slice(0, MAX_MANUAL_NOTE);
  const updated = await db
    .update(manualTasks)
    .set({
      status,
      note: trimmed === null || trimmed === "" ? null : trimmed,
      updatedAt: now,
    })
    .where(and(eq(manualTasks.jobId, jobId), eq(manualTasks.key, taskKey)))
    .returning({ updatedAt: manualTasks.updatedAt });

  const row = updated[0];
  if (row === undefined) {
    return {
      ok: false,
      message: "That checklist item does not belong to this scan.",
      updatedAtIso: null,
    };
  }
  return {
    ok: true,
    message: `Saved as "${MANUAL_STATUS_LABELS[status]}". Recorded as a human observation — no automated result was changed.`,
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

export interface ManualQueueEntry {
  readonly jobId: string;
  readonly host: string;
  readonly outstanding: number;
  readonly total: number;
}

/** Scans that still have unchecked manual tasks. Drives the dashboard queue. */
export async function listManualQueue(limit = 8): Promise<ManualQueueEntry[]> {
  const rows = await db
    .select({
      jobId: manualTasks.jobId,
      host: scanJobs.host,
      outstanding: sql<number>`count(*) filter (where ${manualTasks.status} = 'todo')::int`,
      total: sql<number>`count(*)::int`,
    })
    .from(manualTasks)
    .innerJoin(scanJobs, eq(scanJobs.id, manualTasks.jobId))
    .groupBy(manualTasks.jobId, scanJobs.host)
    .limit(limit);

  return rows
    .filter((row) => row.outstanding > 0)
    .map((row) => ({
      jobId: row.jobId,
      host: row.host,
      outstanding: row.outstanding,
      total: row.total,
    }));
}
