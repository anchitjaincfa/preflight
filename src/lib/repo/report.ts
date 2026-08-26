// src/lib/repo/report.ts — assembling `ReportResponse` from the canonical tables.
//
// The report is a projection of `check_results`, never a second source of
// truth. Evidence is flattened for transport (the report client does not get a
// JSON pointer resolver), but nothing is invented: a SAMPLED result keeps its
// sampling metadata so the copy can say "in the N pages we sampled", and an
// UNKNOWN keeps its gate so it can say why we could not tell.
import "server-only";

import type {
  ArtifactSummary,
  FixPromptSummary,
  ManualTask,
  ReportFinding,
  ReportResponse,
  StackFingerprint,
} from "@/contracts/api";
import { PILLAR_WEIGHTS, type HeadlineStatus, type PillarScore } from "@/contracts/ruleset";
import type { Pillar, Severity } from "@/contracts/scanner";
import type {
  ArtifactRow,
  CheckResultRow,
  FixPromptRow,
  ManualTaskRow,
  ScanJob,
} from "@/db/schema";
import { numericToNumber } from "./jobs";

const SEVERITY_ORDER: Readonly<Record<Severity, number>> = {
  blocker: 0,
  critical: 1,
  warning: 2,
  info: 3,
};

/** Failures first, then unknowns, then passes: the order a reader needs. */
const STATE_ORDER: Readonly<Record<string, number>> = {
  FAIL: 0,
  UNKNOWN: 1,
  PASS: 2,
  NOT_APPLICABLE: 3,
};

const UNKNOWN_STACK: StackFingerprint = {
  builder: null,
  confidence: "none",
  signals: [],
  host: "unknown",
};

function truncatedExcerpt(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.length === 0 ? null : value;
}

export function toReportFinding(row: CheckResultRow): ReportFinding {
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
    evidence: row.evidence.map((item) => ({
      kind: item.kind,
      label: item.label,
      observed: item.observed,
      expected: item.expected,
      locator: item.source.locator,
      excerpt: truncatedExcerpt(item.source.excerpt?.text),
    })),
    sampling:
      row.sampling === null
        ? null
        : {
            unit: row.sampling.unit,
            selected: row.sampling.selected,
            completed: row.sampling.completed,
            populationTotal: row.sampling.populationTotal,
            truncated: row.sampling.truncated,
            note: row.sampling.selectionNote,
          },
    gate:
      row.gate === null
        ? null
        : {
            reason: row.gate.reason,
            unmet: row.gate.unmet.map((entry) => `${entry.capability}: ${entry.reason}`),
          },
    notApplicableReason: row.notApplicableReason,
    fix:
      row.fix === null
        ? null
        : {
            summary: row.fix.summary,
            effort: row.fix.effort,
            precheck: row.fix.precheck,
            apply: row.fix.apply,
            verify: row.fix.verify,
            rollback: row.fix.rollback,
            artifactKinds: row.fix.artifactKinds,
          },
  };
}

function sortFindings(a: ReportFinding, b: ReportFinding): number {
  const state = (STATE_ORDER[a.state] ?? 9) - (STATE_ORDER[b.state] ?? 9);
  if (state !== 0) return state;
  const severity = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
  if (severity !== 0) return severity;
  const pillar = (PILLAR_WEIGHTS[b.pillar] ?? 0) - (PILLAR_WEIGHTS[a.pillar] ?? 0);
  if (pillar !== 0) return pillar;
  return a.checkId < b.checkId ? -1 : a.checkId > b.checkId ? 1 : 0;
}

export interface ReportBundle {
  readonly job: ScanJob;
  readonly results: readonly CheckResultRow[];
  readonly artifacts: readonly ArtifactRow[];
  readonly fixPrompts: readonly FixPromptRow[];
  readonly manualTasks: readonly ManualTaskRow[];
  /** Capability -> human-readable state, taken from the assembled snapshot. */
  readonly capabilities: Readonly<Record<string, string>>;
  /** Where the target actually resolved to after redirects, when we saw it. */
  readonly finalUrl?: string | null;
}

export function buildReportResponse(bundle: ReportBundle): ReportResponse {
  const { job } = bundle;
  const findings = bundle.results.map(toReportFinding).sort(sortFindings);

  const pillars = job.pillarScores as readonly PillarScore[];
  const score =
    job.scoreRaw === null || job.scoreDisplayed === null || job.headlineStatus === null
      ? null
      : {
          raw: job.scoreRaw,
          displayed: job.scoreDisplayed,
          coverage: numericToNumber(job.coverage) ?? 0,
          headlineStatus: job.headlineStatus as HeadlineStatus,
          confirmedBlockers: bundle.results
            .filter(
              (row) =>
                row.state === "FAIL" &&
                row.severity === "blocker" &&
                row.confirmation === "CONFIRMED",
            )
            .map((row) => row.checkId)
            .sort(),
          pillars,
        };

  const artifactSummaries: readonly ArtifactSummary[] = bundle.artifacts.map((row) => ({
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
  }));

  const prompts: readonly FixPromptSummary[] = bundle.fixPrompts.map((row) => ({
    checkId: row.checkId,
    builder: row.builder,
    prompt: row.prompt,
  }));

  const tasks: readonly ManualTask[] = bundle.manualTasks.map((row) => ({
    key: row.key,
    pillar: row.pillar as Pillar,
    title: row.title,
    instructions: row.instructions,
    expected: row.expected,
    status: row.status,
    note: row.note,
  }));

  // `scan_jobs.stack` defaults to `{}` until `finalize` writes a fingerprint.
  // An empty object is "we have not fingerprinted this", not "no builder".
  const stack = (job.stack ?? UNKNOWN_STACK) as StackFingerprint;

  return {
    job: {
      id: job.id,
      requestedUrl: job.requestedUrl,
      // The URL we actually ended up at. Falls back to the normalized request
      // when no observation established a final URL — never to a guess.
      finalUrl: bundle.finalUrl ?? job.normalizedUrl,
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
    stack: stack.builder === undefined ? UNKNOWN_STACK : stack,
    findings,
    manualTasks: tasks,
    artifacts: artifactSummaries,
    fixPrompts: prompts,
    capabilities: bundle.capabilities,
  };
}
