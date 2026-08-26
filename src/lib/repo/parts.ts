// src/lib/repo/parts.ts — snapshot_parts reads.
//
// Writes go through the fenced statements in `@/lib/jobs/lease`, never from
// here: a part and the step transition that produced it must land in the same
// statement, or a worker that lost its lease could overwrite a newer result.
import "server-only";

import { asc, eq } from "drizzle-orm";

import type { StepKey } from "@/contracts/jobs";
import { PART_SCHEMA_VERSION, type SnapshotPart } from "@/lib/collectors";
import { getDb } from "@/db/client";
import { snapshotParts } from "@/db/schema";

function isSnapshotPart(value: unknown): value is SnapshotPart {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { schemaVersion?: unknown; stepKey?: unknown };
  return (
    candidate.schemaVersion === PART_SCHEMA_VERSION && typeof candidate.stepKey === "string"
  );
}

/**
 * Every part persisted for a job, ready to hand to `assembleSnapshot`.
 *
 * Rows that are not collector parts — the evaluation, deliverable and score
 * summaries the runner writes for the same job — are filtered out here rather
 * than being fed to an assembler that would not know what to do with them.
 */
export async function loadSnapshotParts(jobId: string): Promise<readonly SnapshotPart[]> {
  const db = getDb();
  const rows = await db
    .select({ stepKey: snapshotParts.stepKey, payload: snapshotParts.payload })
    .from(snapshotParts)
    .where(eq(snapshotParts.jobId, jobId))
    .orderBy(asc(snapshotParts.stepKey));

  const parts: SnapshotPart[] = [];
  for (const row of rows) {
    if (isSnapshotPart(row.payload)) parts.push(row.payload);
  }
  return parts;
}

/** The non-collector summaries, keyed by step. Used by the status/report views. */
export async function loadStepSummaries(
  jobId: string,
): Promise<ReadonlyMap<StepKey, unknown>> {
  const db = getDb();
  const rows = await db
    .select({ stepKey: snapshotParts.stepKey, payload: snapshotParts.payload })
    .from(snapshotParts)
    .where(eq(snapshotParts.jobId, jobId));
  const summaries = new Map<StepKey, unknown>();
  for (const row of rows) {
    if (!isSnapshotPart(row.payload)) summaries.set(row.stepKey, row.payload);
  }
  return summaries;
}

export async function deleteSnapshotParts(jobId: string): Promise<void> {
  const db = getDb();
  await db.delete(snapshotParts).where(eq(snapshotParts.jobId, jobId));
}
