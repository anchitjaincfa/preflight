// src/lib/scoring/index.ts — public entrypoint for the scoring engine.
// Nothing outside this folder may deep-import its files.
export { canonicalJson, roundTo, sha256Bytes, sha256Hex, utf8Bytes } from "./canonical";

export {
  computeRulesetHash,
  rulesetDescriptor,
  rulesetIdentity,
  type RulesetIdentity,
} from "./ruleset-hash";

export {
  ALL_PILLARS,
  ALL_SEVERITIES,
  ALL_STATES,
  LAUNCH_READY_SCORE,
  NEARLY_READY_SCORE,
  computeScore,
  coverageBand,
  meetsBadgeRequirements,
  type CoverageBand,
  type ScorableResult,
  type ScoreDetail,
  type ScoreInput,
} from "./score";

export {
  comparabilityRefusal,
  compareScans,
  type ComparableScan,
  type CompareRefusal,
  type CompareRefusalCode,
} from "./compare";
