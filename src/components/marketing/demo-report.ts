// src/components/marketing/demo-report.ts — the one integration point between
// the marketing site and the seeded demo report. Owned by A8.
//
// ---------------------------------------------------------------------------
// INTEGRATOR: this is the single constant to point at the seeded job.
//
// The seed (`scripts/seed.ts`, agent A10) creates one demo scan and mints a
// share token for it. Paste that share token into DEMO_REPORT_SHARE_TOKEN
// below — nothing else on the marketing site needs to change.
//
// Leave it as the empty string and /sample-report degrades gracefully: it still
// renders, still explains what a report contains, and simply says the demo
// report has not been seeded yet instead of linking to a 404.
// ---------------------------------------------------------------------------

/**
 * Share token of the seeded demo scan, or "" when the seed has not run.
 *
 * A share token is the read-only credential for a report — one of the three
 * things `GET /api/scan/[id]/report` accepts. This one belongs to a
 * deliberately public demo job, so it is safe to ship in the client bundle.
 * Never put a run token here: a run token can pump a job.
 */
export const DEMO_REPORT_SHARE_TOKEN = "j4rDVLgdRdx2dlZLCj06PN0epJ2G4y-VD2d7L4ebqV0";

/**
 * Report routes live under /r/<shareToken> and are owned by the report agent
 * (A7). This mirrors the `reportUrl` in `CreateScanResponse`.
 */
export function shareReportHref(shareToken: string): string {
  return `/r/${shareToken}`;
}

/** True once the integrator has filled the constant in. */
export const HAS_DEMO_REPORT: boolean = DEMO_REPORT_SHARE_TOKEN.length > 0;

/** The link to the seeded report, or null when it has not been seeded. */
export const DEMO_REPORT_HREF: string | null = HAS_DEMO_REPORT
  ? shareReportHref(DEMO_REPORT_SHARE_TOKEN)
  : null;
