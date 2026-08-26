// src/lib/demo/score.ts — the seeded scores, DERIVED from the seeded checks.
//
// The scoring engine that runs in production belongs to the platform agent. This
// is a local, honest re-derivation for the seed only, using the frozen invariants
// in @/contracts/ruleset, so that a demo row's score, coverage, headline status
// and pillar breakdown always agree with the check results sitting underneath it.
// A hand-typed score that disagreed with its own evidence would be exactly the
// kind of fabrication this product exists to argue against.

import {
  BLOCKED_SCORE_CAP,
  COVERAGE_INSUFFICIENT,
  COVERAGE_PROVISIONAL,
  PILLAR_WEIGHTS,
  isApplicable,
  isKnown,
  type HeadlineStatus,
  type PillarScore,
} from "@/contracts/ruleset";
import type { CheckResult, CheckState, Pillar, Severity } from "@/contracts/scanner";

const PILLARS = Object.keys(PILLAR_WEIGHTS) as readonly Pillar[];
const STATES: readonly CheckState[] = ["PASS", "FAIL", "UNKNOWN", "NOT_APPLICABLE"];
const SEVERITIES: readonly Severity[] = ["blocker", "critical", "warning", "info"];

export interface DemoScore {
  readonly rawScore: number;
  readonly displayedScore: number;
  /** numeric(5,2) in the database, so it travels as a fixed-precision string. */
  readonly coverage: string;
  readonly headlineStatus: HeadlineStatus;
  readonly confirmedBlockers: readonly string[];
  readonly pillars: readonly PillarScore[];
}

function emptyCounts(): Record<CheckState, number> {
  return { PASS: 0, FAIL: 0, UNKNOWN: 0, NOT_APPLICABLE: 0 };
}

function emptySeverities(): Record<Severity, number> {
  return { blocker: 0, critical: 0, warning: 0, info: 0 };
}

export function deriveDemoScore(results: readonly CheckResult[]): DemoScore {
  const pillars: PillarScore[] = [];
  let weightedScoreTotal = 0;
  let weightedPillarWeight = 0;
  let applicableWeightAll = 0;
  let knownWeightAll = 0;

  for (const pillar of PILLARS) {
    const inPillar = results.filter((result) => result.pillar === pillar);
    if (inPillar.length === 0) continue;

    const counts = emptyCounts();
    const bySeverity = emptySeverities();
    let knownWeight = 0;
    let earnedWeight = 0;
    let applicableWeight = 0;

    for (const result of inPillar) {
      counts[result.state] += 1;
      if (result.state === "FAIL") bySeverity[result.severity] += 1;
      if (isApplicable(result.state)) applicableWeight += result.weight;
      if (isKnown(result.state)) {
        knownWeight += result.weight;
        if (result.state === "PASS") earnedWeight += result.weight;
      }
    }

    applicableWeightAll += applicableWeight;
    knownWeightAll += knownWeight;

    // A pillar with no known weight scores null. Never 0, never 100.
    const score = knownWeight === 0 ? null : round((earnedWeight / knownWeight) * 100);
    const coverage = applicableWeight === 0 ? null : round((knownWeight / applicableWeight) * 100);

    pillars.push({ pillar, score, coverage, counts, bySeverity });

    const pillarWeight = PILLAR_WEIGHTS[pillar];
    if (score !== null && pillarWeight > 0) {
      weightedScoreTotal += score * pillarWeight;
      weightedPillarWeight += pillarWeight;
    }
  }

  const rawScore = weightedPillarWeight === 0 ? 0 : Math.round(weightedScoreTotal / weightedPillarWeight);
  const coverageValue = applicableWeightAll === 0 ? 0 : (knownWeightAll / applicableWeightAll) * 100;

  const confirmedBlockers = results
    .filter(
      (result) =>
        result.state === "FAIL" && result.severity === "blocker" && result.confirmation === "CONFIRMED",
    )
    .map((result) => result.checkId)
    .sort();

  const displayedScore =
    confirmedBlockers.length > 0 ? Math.min(rawScore, BLOCKED_SCORE_CAP) : rawScore;

  const headlineStatus = resolveHeadline(displayedScore, coverageValue, confirmedBlockers.length > 0);

  return {
    rawScore,
    displayedScore,
    coverage: coverageValue.toFixed(2),
    headlineStatus,
    confirmedBlockers,
    pillars,
  };
}

function resolveHeadline(displayed: number, coverage: number, blocked: boolean): HeadlineStatus {
  if (blocked) return "BLOCKED";
  if (coverage < COVERAGE_INSUFFICIENT) return "INSUFFICIENT_EVIDENCE";
  // Below the provisional threshold a high score means "we could not check very
  // much and what we did check was fine" — which is not the same claim as
  // LAUNCH_READY, so the headline is held back rather than earned cheaply.
  if (displayed >= 90 && coverage >= COVERAGE_PROVISIONAL) return "LAUNCH_READY";
  if (displayed >= 70) return "NEARLY_READY";
  return "NOT_READY";
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Pillar scores as the compare screen reads them, for delta calculations. */
export function pillarScoreMap(score: DemoScore): ReadonlyMap<Pillar, number | null> {
  return new Map(score.pillars.map((pillar) => [pillar.pillar, pillar.score]));
}

export { STATES as DEMO_CHECK_STATES, SEVERITIES as DEMO_SEVERITIES };
