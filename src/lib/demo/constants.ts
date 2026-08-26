// src/lib/demo/constants.ts — the seeded identifiers other agents link to.

import { demoToken, demoUuid } from "./ids";

/** Seed key of the scan behind the public sample report. */
export const SAMPLE_REPORT_SEED_KEY = "scan:sample-report" as const;

/**
 * The share token for the seeded sample report.
 *
 * A8's `/sample-report` page links to `/r/${SAMPLE_REPORT_SHARE_TOKEN}`.
 *
 * This is deliberately a constant rather than a minted secret: the sample report
 * is meant to be public, it describes a fictional site, and A8 needs the value at
 * build time. Only its HMAC digest is stored (`scan_jobs.share_token_hash`), the
 * same as any real share token — so the lookup path being exercised is the real
 * one, not a demo-only shortcut.
 */
export const SAMPLE_REPORT_SHARE_TOKEN: string = demoToken(SAMPLE_REPORT_SEED_KEY);

/** The job id of the sample report. `/r/<uuid>` also resolves it. */
export const SAMPLE_REPORT_JOB_ID: string = demoUuid(SAMPLE_REPORT_SEED_KEY);

/** Relative path to the seeded sample report. Safe to hard-code in a link. */
export const SAMPLE_REPORT_PATH = `/r/${SAMPLE_REPORT_SHARE_TOKEN}` as const;

/** Seed key of the scan that earned the badge, for the badge demo. */
export const BADGE_SCAN_SEED_KEY = "scan:badge-verified" as const;
export const BADGE_SCAN_JOB_ID: string = demoUuid(BADGE_SCAN_SEED_KEY);

/** The comparable pair the compare screen defaults to. */
export const COMPARE_BEFORE_SEED_KEY = "scan:history-before" as const;
export const COMPARE_AFTER_SEED_KEY = "scan:history-after" as const;
export const COMPARE_BEFORE_JOB_ID: string = demoUuid(COMPARE_BEFORE_SEED_KEY);
export const COMPARE_AFTER_JOB_ID: string = demoUuid(COMPARE_AFTER_SEED_KEY);

/** The deliberately INCOMPARABLE partner — a different ruleset hash. */
export const COMPARE_INCOMPATIBLE_SEED_KEY = "scan:history-old-ruleset" as const;
export const COMPARE_INCOMPATIBLE_JOB_ID: string = demoUuid(COMPARE_INCOMPATIBLE_SEED_KEY);

/** The order whose customer portal the demo links to. */
export const PORTAL_ORDER_SEED_KEY = "order:in-progress-launch" as const;
export const PORTAL_ORDER_ID: string = demoUuid(PORTAL_ORDER_SEED_KEY);
export const PORTAL_TOKEN: string = demoToken(PORTAL_ORDER_SEED_KEY);
export const PORTAL_PATH = `/portal/${PORTAL_TOKEN}` as const;

/** Every seeded row carries `demo = true`; this is the label the UI shows. */
export const DEMO_LABEL = "Seeded demo data — not a real scan" as const;
