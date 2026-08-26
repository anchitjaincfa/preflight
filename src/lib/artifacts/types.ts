// src/lib/artifacts/types.ts
//
// The fix kit's value type. `ArtifactSummary` is frozen in @/contracts/api and
// is exactly what the report payload and the `artifacts` table carry; the only
// thing added here is `ordering`, which the table already has a column for.
//
// Nothing in this folder performs I/O, reads the clock, or touches randomness.
// Given the same snapshot and the same check results it returns byte-identical
// output, because the fix kit is evidence — and evidence that changes between
// two reads of the same scan is not evidence.

import type { ArtifactSummary } from "@/contracts/api";

/** One file (or one merge plan) in the fix kit. */
export interface GeneratedArtifact extends ArtifactSummary {
  /** Sort key inside the kit. Lower sorts first; ties break on filename. */
  readonly ordering: number;
}

/**
 * How a generated file relates to what the site already has.
 *
 * `create`  — the site has no such file; the artifact is the whole file.
 * `merge`   — the site already has one. We NEVER emit a replacement: the
 *             artifact becomes a merge plan describing exactly what to add,
 *             and `additive` stays true because following the plan only adds.
 */
export type Placement = "create" | "merge";

/** Optional, caller-supplied facts the snapshot cannot contain. Pure input. */
export interface ArtifactOptions {
  /**
   * The domain-verification token minted for this host. Without one there is
   * nothing truthful to put in `.well-known/preflight-verification`, so the
   * artifact is simply not generated — a placeholder token would be a lie.
   */
  readonly verificationToken?: string | null;
  /** Overrides the organisation name inferred from the page title. */
  readonly organizationName?: string | null;
}

/** The report-only header name. There is no code path that emits the other one. */
export const CSP_HEADER_NAME = "Content-Security-Policy-Report-Only" as const;

/** Repeated verbatim on every artifact that carries a CSP. */
export const CSP_REPORT_ONLY_NOTE =
  "This CSP ships as Content-Security-Policy-Report-Only. Report-only observes and " +
  "reports violations; it does not block anything, so it cannot protect you on its " +
  "own. That is deliberate: we sampled a handful of your pages and cannot see what " +
  "your site loads at runtime. Turning an untested policy into an enforcing " +
  "Content-Security-Policy commonly breaks analytics and tag managers, Google Fonts " +
  "and other font CDNs, Supabase and Stripe SDK calls, embedded video, and inline " +
  "hydration scripts (Next.js, Vite and Framer all inline bootstrap code). Run it in " +
  "report-only for at least a week, read the violation reports, widen the directives " +
  "until the reports are empty, and only then consider enforcing it.";
