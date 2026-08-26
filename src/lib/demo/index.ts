// src/lib/demo/index.ts
//
// Public entrypoint for the seeded demo data.
//
// Everything here is labelled: every row the seed writes carries `demo = true`
// and a stable `seed_key`, and the report UI renders a demo banner from that
// flag. The point of seeding is that the operator console and the sample report
// are never empty on a fresh deployment — not that a visitor should ever be
// unsure whether what they are looking at is real.

export {
  SAMPLE_REPORT_SHARE_TOKEN,
  SAMPLE_REPORT_JOB_ID,
  SAMPLE_REPORT_PATH,
  SAMPLE_REPORT_SEED_KEY,
  BADGE_SCAN_SEED_KEY,
  BADGE_SCAN_JOB_ID,
  COMPARE_BEFORE_SEED_KEY,
  COMPARE_AFTER_SEED_KEY,
  COMPARE_BEFORE_JOB_ID,
  COMPARE_AFTER_JOB_ID,
  COMPARE_INCOMPATIBLE_SEED_KEY,
  COMPARE_INCOMPATIBLE_JOB_ID,
  PORTAL_ORDER_SEED_KEY,
  PORTAL_ORDER_ID,
  PORTAL_TOKEN,
  PORTAL_PATH,
  DEMO_LABEL,
} from "./constants";

export { demoUuid, demoToken, demoFence } from "./ids";

export {
  DEMO_SCANS,
  DEMO_SCAN_BY_SEED_KEY,
  DEMO_RULESET,
  type DemoScan,
  type DemoStepRow,
  type DemoSnapshotPart,
} from "./scans";

export {
  DEMO_RULESET_HASH,
  DEMO_LEGACY_RULESET_HASH,
  DEMO_SCANNER_BUILD_SHA,
  buildDemoSnapshot,
  type DemoSiteSpec,
} from "./snapshot";

export {
  DEMO_CHECKS,
  DEMO_CHECK_BY_ID,
  buildDemoCheckResult,
  buildDemoCheckResults,
  type DemoCheckTemplate,
} from "./checks";

export { deriveDemoScore, pillarScoreMap, type DemoScore } from "./score";
export { toReportFinding } from "./findings";

export {
  DEMO_ORDERS,
  demoRevenueCents,
  type DemoOrder,
  type DemoOrderEvent,
  type DemoDeliverable,
} from "./commerce";

export { DEMO_LEAD_BATCH, DEMO_LEADS, type DemoLead } from "./leads";
export { DEMO_MONITORS, type DemoMonitor, type DemoMonitorRun } from "./monitors";
export {
  DEMO_BRAND,
  DEMO_WHITELABEL,
  DEMO_API_KEYS,
  DEMO_VERIFIED_HOST,
  type DemoApiKey,
} from "./ops";
