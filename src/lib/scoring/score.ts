// src/lib/scoring/score.ts — the scoring engine.
//
// The product's credibility lives in this file. Three rules matter more than
// the arithmetic:
//
//   1. UNKNOWN never moves the score. It lowers coverage, which is how we say
//      "we could not tell" instead of inventing a failure.
//   2. A pillar we know nothing about scores `null`. Not 0 (a lie that says the
//      site is broken), not 100 (a lie that says it is fine).
//   3. Only a CONFIRMED blocker failure caps the headline. An INFERRED one is a
//      suspicion, and suspicions do not get to call a site BLOCKED.
import type { CheckState, Pillar, Severity } from "@/contracts/scanner";
import {
  BLOCKED_SCORE_CAP,
  COVERAGE_INSUFFICIENT,
  COVERAGE_PROVISIONAL,
  EVIDENCE_SCHEMA,
  PILLAR_WEIGHTS,
  RULESET_ID,
  RULESET_SEMVER,
  isApplicable,
  isKnown,
  type HeadlineStatus,
  type PillarScore,
  type ScoreResult,
} from "@/contracts/ruleset";

/**
 * The minimum a result must expose to be scored. Both an in-memory
 * `CheckResult` and a persisted `check_results` row satisfy this structurally,
 * so the score can always be recomputed from the canonical table.
 */
export interface ScorableResult {
  readonly checkId: string;
  readonly pillar: Pillar;
  readonly severity: Severity;
  readonly weight: number;
  readonly state: CheckState;
  readonly confirmation: "CONFIRMED" | "INFERRED" | null;
}

export interface ScoreInput {
  readonly rulesetId?: string;
  readonly rulesetSemver?: string;
  readonly rulesetHash: string;
  readonly evidenceSchema?: string;
}

export type CoverageBand = "insufficient" | "provisional" | "normal";

/** Score bands above the blocked cap. Named, so no call site guesses them. */
export const LAUNCH_READY_SCORE = 90;
export const NEARLY_READY_SCORE = 70;

export const ALL_PILLARS = Object.keys(PILLAR_WEIGHTS) as readonly Pillar[];
export const ALL_STATES: readonly CheckState[] = ["PASS", "FAIL", "UNKNOWN", "NOT_APPLICABLE"];
export const ALL_SEVERITIES: readonly Severity[] = ["blocker", "critical", "warning", "info"];

function emptyCounts(): Record<CheckState, number> {
  return { PASS: 0, FAIL: 0, UNKNOWN: 0, NOT_APPLICABLE: 0 };
}

function emptySeverities(): Record<Severity, number> {
  return { blocker: 0, critical: 0, warning: 0, info: 0 };
}

export function coverageBand(coverage: number): CoverageBand {
  if (coverage < COVERAGE_INSUFFICIENT) return "insufficient";
  if (coverage < COVERAGE_PROVISIONAL) return "provisional";
  return "normal";
}

/**
 * A check's weight, clamped to a non-negative number. Weights arrive from the
 * database as smallint; a negative there is corruption, not a policy, and it
 * must not be allowed to subtract from a score.
 */
function safeWeight(weight: number): number {
  return Number.isFinite(weight) && weight > 0 ? weight : 0;
}

interface Accumulator {
  knownWeight: number;
  passWeight: number;
  applicableWeight: number;
  counts: Record<CheckState, number>;
  bySeverity: Record<Severity, number>;
}

function newAccumulator(): Accumulator {
  return {
    knownWeight: 0,
    passWeight: 0,
    applicableWeight: 0,
    counts: emptyCounts(),
    bySeverity: emptySeverities(),
  };
}

function accumulate(target: Accumulator, result: ScorableResult): void {
  const weight = safeWeight(result.weight);
  target.counts[result.state] += 1;
  // `bySeverity` counts FAILURES by severity — what the badge rules and the
  // report header read ("2 blockers, 5 criticals"), not a census of checks.
  if (result.state === "FAIL") target.bySeverity[result.severity] += 1;
  if (isApplicable(result.state)) target.applicableWeight += weight;
  if (isKnown(result.state)) {
    target.knownWeight += weight;
    if (result.state === "PASS") target.passWeight += weight;
  }
}

/**
 * `P_p = 100 * passWeight / knownWeight`, or null when the pillar has no known
 * weight at all. NOT rounded — rounding here and then aggregating would let a
 * dozen half-point errors add up to a different headline score.
 */
function pillarScoreValue(accumulator: Accumulator): number | null {
  if (accumulator.knownWeight <= 0) return null;
  return (100 * accumulator.passWeight) / accumulator.knownWeight;
}

function pillarCoverageValue(accumulator: Accumulator): number | null {
  if (accumulator.applicableWeight <= 0) return null;
  return (100 * accumulator.knownWeight) / accumulator.applicableWeight;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface ScoreDetail extends ScoreResult {
  /** Unrounded pillar scores, kept for tests and for regression diffing. */
  readonly exactPillarScores: Readonly<Record<Pillar, number | null>>;
  readonly coverageBand: CoverageBand;
  /** Blocker failures we could only infer. Reported, never used to cap. */
  readonly inferredBlockers: readonly string[];
}

export function computeScore(
  results: readonly ScorableResult[],
  input: ScoreInput,
): ScoreDetail {
  const byPillar = new Map<Pillar, Accumulator>();
  for (const pillar of ALL_PILLARS) byPillar.set(pillar, newAccumulator());
  const overall = newAccumulator();

  const confirmedBlockers: string[] = [];
  const inferredBlockers: string[] = [];

  for (const result of results) {
    const accumulator = byPillar.get(result.pillar);
    // A result for an unrecognised pillar is corrupt data, not a scoring input.
    if (accumulator === undefined) continue;
    accumulate(accumulator, result);
    accumulate(overall, result);
    if (result.state === "FAIL" && result.severity === "blocker") {
      if (result.confirmation === "CONFIRMED") confirmedBlockers.push(result.checkId);
      else inferredBlockers.push(result.checkId);
    }
  }

  const pillars: PillarScore[] = [];
  const exact: Partial<Record<Pillar, number | null>> = {};
  let weightedSum = 0;
  let weightTotal = 0;

  for (const pillar of ALL_PILLARS) {
    const accumulator = byPillar.get(pillar) ?? newAccumulator();
    const exactScore = pillarScoreValue(accumulator);
    const coverage = pillarCoverageValue(accumulator);
    exact[pillar] = exactScore;
    pillars.push({
      pillar,
      // Presentation rounding only. Aggregation below uses `exactScore`.
      score: exactScore === null ? null : Math.round(exactScore),
      coverage: coverage === null ? null : round2(coverage),
      counts: { ...accumulator.counts },
      bySeverity: { ...accumulator.bySeverity },
    });
    const pillarWeight = PILLAR_WEIGHTS[pillar];
    if (exactScore !== null && pillarWeight > 0) {
      weightedSum += pillarWeight * exactScore;
      weightTotal += pillarWeight;
    }
  }

  // No pillar has a defined score: we know nothing. The headline becomes
  // INSUFFICIENT_EVIDENCE below and the number is inert rather than a claim.
  const rawScore = weightTotal > 0 ? Math.round(weightedSum / weightTotal) : 0;
  const coverage =
    overall.applicableWeight > 0
      ? round2((100 * overall.knownWeight) / overall.applicableWeight)
      : 0;

  const blocked = confirmedBlockers.length > 0;
  const displayedScore = blocked ? Math.min(rawScore, BLOCKED_SCORE_CAP) : rawScore;

  const headlineStatus = resolveHeadline({
    blocked,
    scored: weightTotal > 0,
    coverage,
    displayedScore,
  });

  confirmedBlockers.sort();
  inferredBlockers.sort();

  return {
    rulesetId: input.rulesetId ?? RULESET_ID,
    rulesetSemver: input.rulesetSemver ?? RULESET_SEMVER,
    rulesetHash: input.rulesetHash,
    evidenceSchema: input.evidenceSchema ?? EVIDENCE_SCHEMA,
    rawScore,
    displayedScore,
    coverage,
    headlineStatus,
    confirmedBlockers,
    pillars,
    exactPillarScores: exact as Readonly<Record<Pillar, number | null>>,
    coverageBand: coverageBand(coverage),
    inferredBlockers,
  };
}

function resolveHeadline(args: {
  readonly blocked: boolean;
  readonly scored: boolean;
  readonly coverage: number;
  readonly displayedScore: number;
}): HeadlineStatus {
  // A confirmed blocker is an observed fact. It outranks thin coverage: we saw
  // the thing that will stop the launch, whatever else we could not see.
  if (args.blocked) return "BLOCKED";
  if (!args.scored) return "INSUFFICIENT_EVIDENCE";
  if (args.coverage < COVERAGE_INSUFFICIENT) return "INSUFFICIENT_EVIDENCE";
  if (args.displayedScore >= LAUNCH_READY_SCORE) return "LAUNCH_READY";
  if (args.displayedScore >= NEARLY_READY_SCORE) return "NEARLY_READY";
  return "NOT_READY";
}

/** The badge gate. Never awards a badge on thin evidence. */
export function meetsBadgeRequirements(
  score: ScoreResult,
  domainVerified: boolean,
  requirements: {
    readonly maxBlockers: number;
    readonly maxCriticals: number;
    readonly minScore: number;
    readonly minCoverage: number;
    readonly requiresDomainVerification: boolean;
  },
): boolean {
  let blockers = 0;
  let criticals = 0;
  for (const pillar of score.pillars) {
    blockers += pillar.bySeverity.blocker;
    criticals += pillar.bySeverity.critical;
  }
  if (blockers > requirements.maxBlockers) return false;
  if (criticals > requirements.maxCriticals) return false;
  if (score.displayedScore < requirements.minScore) return false;
  if (score.coverage < requirements.minCoverage) return false;
  if (requirements.requiresDomainVerification && !domainVerified) return false;
  return true;
}
