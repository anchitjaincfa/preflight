// src/lib/scoring/ruleset-hash.ts — the identity of the scoring model.
//
// Two scans may only be compared when they were produced by the same rules.
// The hash therefore covers everything that can move a score: pillar weights,
// every check's id/version/severity/weight/requirements, the thresholds, the
// blocked cap and the sampling limits. It deliberately does NOT cover check
// titles or copy — rewording a summary is not a rules change.
import type { CheckDefinition } from "@/contracts/scanner";
import {
  BLOCKED_SCORE_CAP,
  COVERAGE_INSUFFICIENT,
  COVERAGE_PROVISIONAL,
  EVIDENCE_SCHEMA,
  PILLAR_WEIGHTS,
  RULESET_ID,
  RULESET_SEMVER,
  SEVERITY_WEIGHTS,
  resolveWeight,
} from "@/contracts/ruleset";
import {
  EVIDENCE_ITEM_BYTES_LIMIT,
  EVIDENCE_PER_CHECK_BYTES_LIMIT,
  EXCERPT_BYTES_LIMIT,
  PART_BYTES_LIMIT,
  SCAN_BUDGET,
  SNAPSHOT_BYTES_LIMIT,
} from "@/contracts/jobs";
import { canonicalJson, sha256Hex } from "./canonical";

export interface RulesetIdentity {
  readonly id: string;
  readonly semver: string;
  readonly hash: string;
  readonly evidenceSchema: string;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The exact object that gets hashed. Exported so a test can diff two of them. */
export function rulesetDescriptor(checks: readonly CheckDefinition[]): unknown {
  // Sorted by id so registry ordering can never change the hash.
  const sorted = [...checks].sort((a, b) => compareStrings(a.id, b.id));
  return {
    id: RULESET_ID,
    semver: RULESET_SEMVER,
    evidenceSchema: EVIDENCE_SCHEMA,
    pillarWeights: { ...PILLAR_WEIGHTS },
    severityWeights: { ...SEVERITY_WEIGHTS },
    thresholds: {
      blockedScoreCap: BLOCKED_SCORE_CAP,
      coverageInsufficient: COVERAGE_INSUFFICIENT,
      coverageProvisional: COVERAGE_PROVISIONAL,
    },
    limits: {
      requests: SCAN_BUDGET.requests,
      decodedBytes: SCAN_BUDGET.decodedBytes,
      partBytes: PART_BYTES_LIMIT,
      snapshotBytes: SNAPSHOT_BYTES_LIMIT,
      evidenceItemBytes: EVIDENCE_ITEM_BYTES_LIMIT,
      evidencePerCheckBytes: EVIDENCE_PER_CHECK_BYTES_LIMIT,
      excerptBytes: EXCERPT_BYTES_LIMIT,
    },
    checks: sorted.map((check) => ({
      id: check.id,
      version: check.version,
      pillar: check.pillar,
      severity: check.severity,
      weight: resolveWeight(check.severity, check.weight),
      requirements: [...check.requirements]
        .map((requirement) => ({
          capability: requirement.capability,
          whenUnavailable: requirement.whenUnavailable,
        }))
        .sort((a, b) => compareStrings(a.capability, b.capability)),
    })),
  };
}

/** SHA-256 of the canonical JSON descriptor, hex encoded. */
export function computeRulesetHash(checks: readonly CheckDefinition[]): string {
  return sha256Hex(canonicalJson(rulesetDescriptor(checks)));
}

export function rulesetIdentity(checks: readonly CheckDefinition[]): RulesetIdentity {
  return {
    id: RULESET_ID,
    semver: RULESET_SEMVER,
    hash: computeRulesetHash(checks),
    evidenceSchema: EVIDENCE_SCHEMA,
  };
}
