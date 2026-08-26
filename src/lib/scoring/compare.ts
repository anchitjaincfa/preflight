// src/lib/scoring/compare.ts — honest comparison of two scans.
//
// A parser upgrade must never read as a change to the site. Two scans are
// comparable only when the ruleset hash, the profile AND the evidence schema
// all match. When they do not we say so with a typed reason, instead of
// subtracting two numbers that were never measured the same way.
import type { CompareResponse, CompareSide } from "@/contracts/api";
import type { EvaluationProfile, JobStatus } from "@/contracts/jobs";
import {
  isComparable,
  type ComparabilityKey,
  type HeadlineStatus,
  type PillarScore,
} from "@/contracts/ruleset";
import type { Pillar } from "@/contracts/scanner";
import { ALL_PILLARS, type ScorableResult } from "./score";

export type CompareRefusalCode =
  | "SAME_JOB"
  | "DIFFERENT_HOST"
  | "NOT_FINISHED"
  | "NOT_SCORED"
  | "EVIDENCE_SCHEMA_MISMATCH"
  | "PROFILE_MISMATCH"
  | "RULESET_HASH_MISMATCH";

export interface CompareRefusal {
  readonly code: CompareRefusalCode;
  readonly message: string;
}

export interface ComparableScan {
  readonly jobId: string;
  readonly url: string;
  readonly host: string;
  readonly status: JobStatus;
  readonly finishedAt: string | null;
  readonly rulesetHash: string;
  readonly profile: EvaluationProfile;
  readonly evidenceSchema: string;
  readonly score: number | null;
  readonly coverage: number | null;
  readonly headlineStatus: HeadlineStatus | null;
  readonly pillars: readonly PillarScore[];
  readonly results: readonly ScorableResult[];
}

function keyOf(scan: ComparableScan): ComparabilityKey {
  return {
    rulesetHash: scan.rulesetHash,
    profile: scan.profile,
    evidenceSchema: scan.evidenceSchema,
  };
}

function sideOf(scan: ComparableScan): CompareSide {
  return {
    jobId: scan.jobId,
    url: scan.url,
    score: scan.score,
    coverage: scan.coverage,
    headlineStatus: scan.headlineStatus,
    finishedAt: scan.finishedAt,
  };
}

/**
 * The reason two scans may NOT be compared, or null when they may be. Ordered
 * from the most fundamental mismatch to the most incidental, so the message the
 * user sees names the real problem.
 */
export function comparabilityRefusal(
  a: ComparableScan,
  b: ComparableScan,
): CompareRefusal | null {
  if (a.jobId === b.jobId) {
    return { code: "SAME_JOB", message: "Both ids refer to the same scan." };
  }
  if (a.host !== b.host) {
    return {
      code: "DIFFERENT_HOST",
      message: `These scans are of different sites (${a.host} and ${b.host}).`,
    };
  }
  if (a.status !== "succeeded" || b.status !== "succeeded") {
    return {
      code: "NOT_FINISHED",
      message: "One of these scans has not finished, so there is nothing settled to compare.",
    };
  }
  if (a.score === null || b.score === null) {
    return {
      code: "NOT_SCORED",
      message: "One of these scans produced no score, so a delta would be invented.",
    };
  }
  if (a.evidenceSchema !== b.evidenceSchema) {
    return {
      code: "EVIDENCE_SCHEMA_MISMATCH",
      message:
        "These scans were captured with different evidence schemas. A change in what we can " +
        "observe is not a change in the site.",
    };
  }
  if (a.profile !== b.profile) {
    return {
      code: "PROFILE_MISMATCH",
      message: `These scans used different profiles (${a.profile} and ${b.profile}).`,
    };
  }
  if (!isComparable(keyOf(a), keyOf(b))) {
    return {
      code: "RULESET_HASH_MISMATCH",
      message:
        "These scans were scored by different rulesets. The scoring model changed between " +
        "them, so any difference is not attributable to the site.",
    };
  }
  return null;
}

function pillarMap(pillars: readonly PillarScore[]): Map<Pillar, PillarScore> {
  const map = new Map<Pillar, PillarScore>();
  for (const pillar of pillars) map.set(pillar.pillar, pillar);
  return map;
}

function stateOf(results: readonly ScorableResult[]): Map<string, ScorableResult> {
  const map = new Map<string, ScorableResult>();
  for (const result of results) map.set(result.checkId, result);
  return map;
}

/**
 * `a` is the earlier scan (from), `b` the later one (to).
 * `resolved` = failed then, passes now. `regressed` = passed then, fails now.
 * A check that moved to or from UNKNOWN is neither: we stopped being able to
 * tell, which is a coverage story, not a fix and not a regression.
 */
export function compareScans(a: ComparableScan, b: ComparableScan): CompareResponse {
  const refusal = comparabilityRefusal(a, b);
  if (refusal !== null) {
    return {
      comparable: false,
      reason: refusal.message,
      a: sideOf(a),
      b: sideOf(b),
      deltas: [],
      resolved: [],
      regressed: [],
    };
  }

  const fromPillars = pillarMap(a.pillars);
  const toPillars = pillarMap(b.pillars);
  const deltas = ALL_PILLARS.map((pillar) => {
    const from = fromPillars.get(pillar)?.score ?? null;
    const to = toPillars.get(pillar)?.score ?? null;
    return { pillar, from, to, delta: from === null || to === null ? null : to - from };
  });

  const before = stateOf(a.results);
  const after = stateOf(b.results);
  const resolved: string[] = [];
  const regressed: string[] = [];
  for (const [checkId, later] of after) {
    const earlier = before.get(checkId);
    if (earlier === undefined) continue;
    if (earlier.state === "FAIL" && later.state === "PASS") resolved.push(checkId);
    if (earlier.state === "PASS" && later.state === "FAIL") regressed.push(checkId);
  }
  resolved.sort();
  regressed.sort();

  return { comparable: true, reason: null, a: sideOf(a), b: sideOf(b), deltas, resolved, regressed };
}
