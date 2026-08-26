// src/lib/repo/results.ts — check_results and the deliverable tables.
//
// `check_results` is canonical: the score and the report are both derived from
// it, so EVERY result is stored — PASS and NOT_APPLICABLE included. A report
// that only listed failures could not honestly say what was checked, and a
// score recomputed from failures alone would be meaningless.
import "server-only";

import { asc, eq, sql as drizzleSql } from "drizzle-orm";

import type { ArtifactSummary, FixPromptSummary, ManualTask } from "@/contracts/api";
import type { CheckResult } from "@/contracts/scanner";
import { getDb } from "@/db/client";
import {
  artifacts,
  checkResults,
  fixPrompts,
  manualTasks,
  type ArtifactRow,
  type CheckResultRow,
  type FixPromptRow,
  type ManualTaskRow,
} from "@/db/schema";
import type { ScorableResult } from "@/lib/scoring";

/** `excluded.<column>` inside an ON CONFLICT DO UPDATE. */
function sqlExcluded(column: string) {
  return drizzleSql.raw(`excluded.${column}`);
}

/**
 * Upsert a batch of results. Keyed on (job_id, check_id) so a retried
 * evaluation step replaces its own rows instead of duplicating them — the
 * idempotency COMMANDMENT 16 requires of every worker step.
 */
export async function persistCheckResults(
  jobId: string,
  results: readonly CheckResult[],
): Promise<number> {
  if (results.length === 0) return 0;
  const db = getDb();
  const values = results.map((result) => ({
    jobId,
    checkId: result.checkId,
    checkVersion: result.checkVersion,
    pillar: result.pillar,
    severity: result.severity,
    weight: result.weight,
    state: result.state,
    confirmation: result.confirmation,
    evidenceMode: result.evidenceMode,
    title: result.title,
    summary: result.summary,
    whyItMatters: result.whyItMatters,
    evidence: result.evidence,
    sampling: result.sampling,
    gate: result.gate,
    fix: result.fix,
    notApplicableReason: result.notApplicableReason,
    durationMs: result.durationMs,
  }));

  await db
    .insert(checkResults)
    .values(values)
    .onConflictDoUpdate({
      target: [checkResults.jobId, checkResults.checkId],
      set: {
        checkVersion: sqlExcluded("check_version"),
        pillar: sqlExcluded("pillar"),
        severity: sqlExcluded("severity"),
        weight: sqlExcluded("weight"),
        state: sqlExcluded("state"),
        confirmation: sqlExcluded("confirmation"),
        evidenceMode: sqlExcluded("evidence_mode"),
        title: sqlExcluded("title"),
        summary: sqlExcluded("summary"),
        whyItMatters: sqlExcluded("why_it_matters"),
        evidence: sqlExcluded("evidence"),
        sampling: sqlExcluded("sampling"),
        gate: sqlExcluded("gate"),
        fix: sqlExcluded("fix"),
        notApplicableReason: sqlExcluded("not_applicable_reason"),
        durationMs: sqlExcluded("duration_ms"),
      },
    });
  return values.length;
}

export async function loadCheckResults(jobId: string): Promise<readonly CheckResultRow[]> {
  const db = getDb();
  return db
    .select()
    .from(checkResults)
    .where(eq(checkResults.jobId, jobId))
    .orderBy(asc(checkResults.checkId));
}

/** The scoring engine's view of the canonical table. */
export function toScorable(rows: readonly CheckResultRow[]): readonly ScorableResult[] {
  return rows.map((row) => ({
    checkId: row.checkId,
    pillar: row.pillar,
    severity: row.severity,
    weight: row.weight,
    state: row.state,
    confirmation: row.confirmation,
  }));
}

export async function loadScorableResults(jobId: string): Promise<readonly ScorableResult[]> {
  return toScorable(await loadCheckResults(jobId));
}

export interface DeliverableBundle {
  readonly artifacts: readonly ArtifactSummary[];
  readonly fixPrompts: readonly FixPromptSummary[];
  readonly manualTasks: readonly ManualTask[];
}

/**
 * Persist the fix kit. Each table has a unique key per job, so a rerun of
 * `build_deliverables` overwrites rather than duplicates. Manual-task *status*
 * and *note* are deliberately NOT overwritten: an operator ticking off a
 * browser check must not be undone by a rescan of the same job.
 */
export async function persistDeliverables(
  jobId: string,
  bundle: DeliverableBundle,
): Promise<void> {
  const db = getDb();
  await db.transaction(async (tx) => {
    if (bundle.artifacts.length > 0) {
      await tx
        .insert(artifacts)
        .values(
          bundle.artifacts.map((artifact, index) => ({
            jobId,
            kind: artifact.kind,
            filename: artifact.filename,
            language: artifact.language,
            content: artifact.content,
            additive: artifact.additive,
            precheck: artifact.precheck,
            apply: artifact.apply,
            verify: artifact.verify,
            rollback: artifact.rollback,
            notes: artifact.notes,
            ordering: index,
          })),
        )
        .onConflictDoUpdate({
          target: [artifacts.jobId, artifacts.filename],
          set: {
            kind: sqlExcluded("kind"),
            language: sqlExcluded("language"),
            content: sqlExcluded("content"),
            additive: sqlExcluded("additive"),
            precheck: sqlExcluded("precheck"),
            apply: sqlExcluded("apply"),
            verify: sqlExcluded("verify"),
            rollback: sqlExcluded("rollback"),
            notes: sqlExcluded("notes"),
            ordering: sqlExcluded("ordering"),
          },
        });
    }

    // fix_prompts has no unique key, so replacement is delete-then-insert
    // inside this transaction rather than an upsert.
    await tx.delete(fixPrompts).where(eq(fixPrompts.jobId, jobId));
    if (bundle.fixPrompts.length > 0) {
      await tx.insert(fixPrompts).values(
        bundle.fixPrompts.map((prompt, index) => ({
          jobId,
          checkId: prompt.checkId,
          builder: prompt.builder,
          prompt: prompt.prompt,
          ordering: index,
        })),
      );
    }

    if (bundle.manualTasks.length > 0) {
      await tx
        .insert(manualTasks)
        .values(
          bundle.manualTasks.map((task) => ({
            jobId,
            key: task.key,
            pillar: task.pillar,
            title: task.title,
            instructions: task.instructions,
            expected: task.expected,
            status: task.status,
            note: task.note,
          })),
        )
        .onConflictDoUpdate({
          target: [manualTasks.jobId, manualTasks.key],
          set: {
            pillar: sqlExcluded("pillar"),
            title: sqlExcluded("title"),
            instructions: sqlExcluded("instructions"),
            expected: sqlExcluded("expected"),
            updatedAt: drizzleSql`now()`,
          },
        });
    }
  });
}

export async function loadArtifacts(jobId: string): Promise<readonly ArtifactRow[]> {
  const db = getDb();
  return db
    .select()
    .from(artifacts)
    .where(eq(artifacts.jobId, jobId))
    .orderBy(asc(artifacts.ordering));
}

export async function loadFixPrompts(jobId: string): Promise<readonly FixPromptRow[]> {
  const db = getDb();
  return db
    .select()
    .from(fixPrompts)
    .where(eq(fixPrompts.jobId, jobId))
    .orderBy(asc(fixPrompts.ordering));
}

export async function loadManualTasks(jobId: string): Promise<readonly ManualTaskRow[]> {
  const db = getDb();
  return db
    .select()
    .from(manualTasks)
    .where(eq(manualTasks.jobId, jobId))
    .orderBy(asc(manualTasks.key));
}
