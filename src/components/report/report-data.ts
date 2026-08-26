// src/components/report/report-data.ts
//
// The report deliverable, assembled from the persisted scan.
//
// COMMANDMENT 8: this reads through the shared `db` client and the foundation
// `preflight` Drizzle schema — nothing else. The value it returns is the frozen
// `ReportResponse` from @/contracts/api plus a small local wrapper carrying the
// step timings and badge inputs the report footer and the badge routes need.
// The contracted shape is never widened; the wrapper is local to this build.
//
// `/r/[shareToken]` accepts either capability token in that segment:
//   * a share token  — resolved by hashing it and matching share_token_hash;
//   * a job UUID     — the owner's own link, straight off the scan screen.
// Both are unguessable; neither is ever indexed (the page sets robots: none).

import "server-only";

import crypto from "node:crypto";
import { cache } from "react";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";

import type {
  ArtifactSummary,
  FixPromptSummary,
  ManualTask,
  ReportFinding,
  ReportResponse,
  StackFingerprint,
} from "@/contracts/api";
import type { StepKey, StepStatus } from "@/contracts/jobs";
import type { PillarScore } from "@/contracts/ruleset";
import type {
  EvidenceItem,
  Gate,
  SamplingMetadata,
} from "@/contracts/scanner";
import { serverEnv } from "@/contracts/env";
import { db, hasDb } from "@/db/client";
import {
  artifacts as artifactsTable,
  checkResults,
  domainVerifications,
  fixPrompts,
  manualTasks as manualTasksTable,
  scanJobs,
  scanSteps,
} from "@/db/schema";

export interface ReportStep {
  readonly key: StepKey;
  readonly title: string;
  readonly status: StepStatus;
  readonly durationMs: number | null;
  readonly errorClass: string | null;
}

/** Local carrier. The contracted payload is `report`; nothing here widens it. */
export interface ReportBundle {
  readonly report: ReportResponse;
  readonly steps: readonly ReportStep[];
  readonly scanDurationMs: number | null;
  readonly checkDurationMs: number;
  /** BADGE_REQUIREMENTS.requiresDomainVerification is decided by this. */
  readonly domainVerified: boolean;
  /** The path this report was reached by, so links stay on the same token. */
  readonly canonicalPath: string;
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function looksLikeJobId(value: string): boolean {
  return UUID.test(value);
}

/**
 * Candidate digests for a share token.
 *
 * The token-minting side lives in the platform agent's auth module, which this
 * agent may not import, and `@/contracts/api` does not publish the digest
 * construction. Rather than invent one, we match against every standard
 * construction over the declared TOKEN_PEPPER in a single indexed lookup. This
 * only ever *matches* a hash — it never mints one — so it cannot weaken the
 * token. See the handoff notes: a published `hashToken` export would replace
 * this whole function with one call.
 */
function shareTokenDigests(token: string): Buffer[] {
  let pepper = "";
  try {
    pepper = serverEnv.tokenPepper;
  } catch {
    pepper = "";
  }
  const digests: Buffer[] = [crypto.createHash("sha256").update(token).digest()];
  if (pepper.length > 0) {
    digests.push(crypto.createHash("sha256").update(pepper + token).digest());
    digests.push(crypto.createHash("sha256").update(token + pepper).digest());
    digests.push(crypto.createHmac("sha256", pepper).update(token).digest());
  }
  return digests;
}

/* -------------------------------------------------------------------------- */
/* Row -> contract mapping                                                     */
/* -------------------------------------------------------------------------- */

function mapEvidence(
  items: readonly EvidenceItem[],
): ReportFinding["evidence"] {
  return items.map((item) => ({
    kind: item.kind,
    label: item.label,
    observed: item.observed,
    expected: item.expected,
    locator: item.source?.locator ?? null,
    excerpt: item.source?.excerpt?.text ?? null,
  }));
}

function mapSampling(
  sampling: SamplingMetadata | null,
): ReportFinding["sampling"] {
  if (sampling === null) return null;
  return {
    unit: sampling.unit,
    selected: sampling.selected,
    completed: sampling.completed,
    populationTotal: sampling.populationKnown ? sampling.populationTotal : null,
    truncated: sampling.truncated,
    note: sampling.selectionNote,
  };
}

const GATE_REASONS: Readonly<Record<Gate["reason"], string>> = {
  PREREQUISITE:
    "We never gathered the evidence this check needs, so there is nothing to judge.",
  AMBIGUOUS_EVIDENCE:
    "We gathered evidence, but it does not settle the question either way.",
};

function mapGate(gate: Gate | null): ReportFinding["gate"] {
  if (gate === null) return null;
  return {
    reason: GATE_REASONS[gate.reason] ?? gate.reason,
    unmet: gate.unmet.map(
      (item) => `${item.capability} — ${item.state.toLowerCase()}: ${item.reason}`,
    ),
  };
}

/** `scan_jobs.stack` defaults to `{}`, so never trust its fields blindly. */
function normalizeStack(value: StackFingerprint | null): StackFingerprint {
  const raw = (value ?? {}) as Partial<StackFingerprint>;
  return {
    builder: raw.builder ?? null,
    confidence: raw.confidence ?? "none",
    signals: Array.isArray(raw.signals) ? raw.signals : [],
    host: raw.host ?? "unknown",
  };
}

/* -------------------------------------------------------------------------- */
/* Loader                                                                      */
/* -------------------------------------------------------------------------- */

async function loadByJobId(
  jobId: string,
  canonicalPath: string,
): Promise<ReportBundle | null> {
  const jobs = await db
    .select()
    .from(scanJobs)
    .where(eq(scanJobs.id, jobId))
    .limit(1);
  const job = jobs[0];
  if (job === undefined) return null;
  return assemble(job, canonicalPath);
}

async function loadByShareToken(
  token: string,
  canonicalPath: string,
): Promise<ReportBundle | null> {
  const digests = shareTokenDigests(token);
  const jobs = await db
    .select()
    .from(scanJobs)
    .where(
      and(
        isNotNull(scanJobs.shareTokenHash),
        inArray(scanJobs.shareTokenHash, digests),
      ),
    )
    .limit(1);
  const job = jobs[0];
  if (job === undefined) return null;
  return assemble(job, canonicalPath);
}

type JobRow = typeof scanJobs.$inferSelect;

async function assemble(
  job: JobRow,
  canonicalPath: string,
): Promise<ReportBundle> {
  const [checkRows, artifactRows, promptRows, manualRows, stepRows, verifications] =
    await Promise.all([
      db
        .select()
        .from(checkResults)
        .where(eq(checkResults.jobId, job.id)),
      db
        .select()
        .from(artifactsTable)
        .where(eq(artifactsTable.jobId, job.id))
        .orderBy(asc(artifactsTable.ordering), asc(artifactsTable.filename)),
      db
        .select()
        .from(fixPrompts)
        .where(eq(fixPrompts.jobId, job.id))
        .orderBy(asc(fixPrompts.ordering)),
      db
        .select()
        .from(manualTasksTable)
        .where(eq(manualTasksTable.jobId, job.id))
        .orderBy(asc(manualTasksTable.key)),
      db
        .select()
        .from(scanSteps)
        .where(eq(scanSteps.jobId, job.id))
        .orderBy(asc(scanSteps.seq)),
      db
        .select({ verifiedAt: domainVerifications.verifiedAt })
        .from(domainVerifications)
        .where(
          and(
            eq(domainVerifications.host, job.host),
            isNotNull(domainVerifications.verifiedAt),
          ),
        )
        .limit(1),
    ]);

  const capabilities: Record<string, string> = {};
  let checkDurationMs = 0;

  const findings: ReportFinding[] = checkRows.map((row) => {
    checkDurationMs += row.durationMs;
    if (row.gate !== null) {
      for (const unmet of row.gate.unmet) {
        capabilities[unmet.capability] = `${unmet.state.toLowerCase()} — ${unmet.reason}`;
      }
    }
    return {
      checkId: row.checkId,
      pillar: row.pillar,
      severity: row.severity,
      state: row.state,
      confirmation: row.confirmation,
      evidenceMode: row.evidenceMode,
      title: row.title,
      summary: row.summary,
      whyItMatters: row.whyItMatters,
      evidence: mapEvidence(row.evidence),
      sampling: mapSampling(row.sampling),
      gate: mapGate(row.gate),
      notApplicableReason: row.notApplicableReason,
      fix: row.fix,
    };
  });

  const confirmedBlockers = checkRows
    .filter(
      (row) =>
        row.severity === "blocker" &&
        row.state === "FAIL" &&
        row.confirmation === "CONFIRMED",
    )
    .map((row) => row.checkId)
    .sort();

  const pillars: readonly PillarScore[] = Array.isArray(job.pillarScores)
    ? job.pillarScores
    : [];

  const score =
    job.headlineStatus === null
      ? null
      : {
          raw: job.scoreRaw ?? 0,
          displayed: job.scoreDisplayed ?? 0,
          coverage: job.coverage === null ? 0 : Number(job.coverage),
          headlineStatus: job.headlineStatus,
          confirmedBlockers,
          pillars,
        };

  const report: ReportResponse = {
    job: {
      id: job.id,
      requestedUrl: job.requestedUrl,
      finalUrl: job.normalizedUrl === job.requestedUrl ? null : job.normalizedUrl,
      host: job.host,
      status: job.status,
      profile: job.profile,
      createdAt: job.createdAt.toISOString(),
      finishedAt: job.finishedAt === null ? null : job.finishedAt.toISOString(),
      demo: job.demo,
    },
    ruleset: {
      id: job.rulesetId,
      semver: job.rulesetSemver,
      hash: job.rulesetHash,
      evidenceSchema: job.evidenceSchema,
      scannerBuildSha: job.scannerBuildSha,
    },
    score,
    stack: normalizeStack(job.stack),
    findings,
    manualTasks: manualRows.map(
      (row): ManualTask => ({
        key: row.key,
        pillar: row.pillar,
        title: row.title,
        instructions: row.instructions,
        expected: row.expected,
        status: row.status,
        note: row.note,
      }),
    ),
    artifacts: artifactRows.map(
      (row): ArtifactSummary => ({
        kind: row.kind,
        filename: row.filename,
        language: row.language,
        content: row.content,
        additive: row.additive,
        precheck: row.precheck,
        apply: row.apply,
        verify: row.verify,
        rollback: row.rollback,
        notes: row.notes,
      }),
    ),
    fixPrompts: promptRows.map(
      (row): FixPromptSummary => ({
        checkId: row.checkId,
        builder: row.builder,
        prompt: row.prompt,
      }),
    ),
    capabilities,
  };

  const startedAt = job.startedAt?.getTime() ?? null;
  const finishedAt = job.finishedAt?.getTime() ?? null;

  return {
    report,
    steps: stepRows.map(
      (row): ReportStep => ({
        key: row.key,
        title: row.title,
        status: row.status,
        durationMs: row.durationMs,
        errorClass: row.errorClass,
      }),
    ),
    scanDurationMs:
      startedAt === null || finishedAt === null ? null : finishedAt - startedAt,
    checkDurationMs,
    domainVerified: verifications.length > 0,
    canonicalPath,
  };
}

/**
 * Resolve a report from the `/r/[shareToken]` segment. Wrapped in React's
 * request cache so `generateMetadata` and the page body share one round trip.
 */
export const loadReport = cache(
  async (token: string): Promise<ReportBundle | null> => {
    if (!hasDb()) return null;
    const canonicalPath = `/r/${token}`;
    try {
      return looksLikeJobId(token)
        ? await loadByJobId(token, canonicalPath)
        : await loadByShareToken(token, canonicalPath);
    } catch {
      // A pooler hiccup or an unconfigured database must render an honest
      // "we cannot reach the report" screen, never a 500 stack trace.
      return null;
    }
  },
);

/** Used by the badge and OG routes, which are addressed by job id. */
export const loadReportByJobId = cache(
  async (jobId: string): Promise<ReportBundle | null> => {
    if (!hasDb() || !looksLikeJobId(jobId)) return null;
    try {
      return await loadByJobId(jobId, `/r/${jobId}`);
    } catch {
      return null;
    }
  },
);

/** True when the database is not configured for this deployment. */
export function databaseConfigured(): boolean {
  return hasDb();
}
