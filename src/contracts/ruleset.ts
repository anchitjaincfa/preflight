// src/contracts/ruleset.ts — foundation-owned. The scoring model. Do not edit.
import type { CheckState, Pillar, Severity } from "@/contracts/scanner";

export const RULESET_ID = "preflight-core" as const;
export const RULESET_SEMVER = "1.0.0" as const;
export const EVIDENCE_SCHEMA = "scan-snapshot/1" as const;

/** Pillar weights sum to 100. `stack` is diagnostic only and never scored. */
export const PILLAR_WEIGHTS: Readonly<Record<Pillar, number>> = {
  seo: 16,
  security: 16,
  performance: 14,
  infrastructure: 10,
  a11y: 10,
  mobile: 7,
  metadata: 6,
  aeo: 6,
  analytics: 5,
  cro: 5,
  trust: 5,
  stack: 0,
};

export const SEVERITY_WEIGHTS: Readonly<Record<Severity, number>> = {
  blocker: 8,
  critical: 5,
  warning: 2,
  info: 0,
};

export const PILLAR_LABELS: Readonly<Record<Pillar, string>> = {
  seo: "SEO & indexability",
  security: "Security",
  performance: "Performance",
  infrastructure: "Infrastructure",
  a11y: "Accessibility",
  mobile: "Mobile",
  metadata: "Metadata & social",
  aeo: "AEO / AI answer engines",
  analytics: "Analytics",
  cro: "Conversion",
  trust: "Trust & legal",
  stack: "Stack fingerprint",
};

/** Resolve the effective weight of a check. Stored on every check_result row. */
export function resolveWeight(severity: Severity, explicit?: number): number {
  return explicit ?? SEVERITY_WEIGHTS[severity];
}

/** known = PASS | FAIL. Only known results move the score. */
export function isKnown(state: CheckState): boolean {
  return state === "PASS" || state === "FAIL";
}

/** applicable = PASS | FAIL | UNKNOWN. NOT_APPLICABLE is excluded entirely. */
export function isApplicable(state: CheckState): boolean {
  return state === "PASS" || state === "FAIL" || state === "UNKNOWN";
}

export type HeadlineStatus =
  | "BLOCKED"
  | "NOT_READY"
  | "NEARLY_READY"
  | "LAUNCH_READY"
  | "INSUFFICIENT_EVIDENCE";

export interface PillarScore {
  readonly pillar: Pillar;
  /** null when the pillar has no known (PASS|FAIL) weight — never coerce to 0. */
  readonly score: number | null;
  readonly coverage: number | null;
  readonly counts: Readonly<Record<CheckState, number>>;
  readonly bySeverity: Readonly<Record<Severity, number>>;
}

export interface ScoreResult {
  readonly rulesetId: string;
  readonly rulesetSemver: string;
  readonly rulesetHash: string;
  readonly evidenceSchema: string;
  /** Uncapped aggregate, stored for diagnostics. */
  readonly rawScore: number;
  /** What the UI shows. Capped at 49 when a CONFIRMED blocker failed. */
  readonly displayedScore: number;
  readonly coverage: number;
  readonly headlineStatus: HeadlineStatus;
  /** Only CONFIRMED blocker failures may cap the headline. */
  readonly confirmedBlockers: readonly string[];
  readonly pillars: readonly PillarScore[];
}

export const BLOCKED_SCORE_CAP = 49;
export const COVERAGE_INSUFFICIENT = 40;
export const COVERAGE_PROVISIONAL = 80;

export const BADGE_REQUIREMENTS = {
  maxBlockers: 0,
  maxCriticals: 0,
  minScore: 90,
  minCoverage: 85,
  requiresDomainVerification: true,
} as const;

/**
 * Two scans are only comparable when ruleset hash, profile AND evidence schema
 * match — a parser change must never read as a change to the site.
 */
export interface ComparabilityKey {
  readonly rulesetHash: string;
  readonly profile: "core" | "extended-psi";
  readonly evidenceSchema: string;
}

export function isComparable(a: ComparabilityKey, b: ComparabilityKey): boolean {
  return (
    a.rulesetHash === b.rulesetHash &&
    a.profile === b.profile &&
    a.evidenceSchema === b.evidenceSchema
  );
}
