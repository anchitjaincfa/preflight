// src/lib/artifacts/index.ts
//
// The fix kit generator. Public entrypoint for this folder — nothing outside it
// should reach past this file.
//
//   generateArtifacts(snapshot, checkResults, options?) -> readonly Artifact[]
//
// Pure and deterministic: no I/O, no database, no clock, no randomness. The same
// snapshot and the same results produce byte-identical output every time, and an
// artifact only ever appears because a specific check FAILED.
//
// Three invariants hold across every generator in this folder:
//   * Additive only. Where the site already serves the file, we emit a merge plan
//     that describes what to add and names the conflict — never a replacement.
//   * Every generated CSP is Content-Security-Policy-Report-Only.
//   * Nothing here is ever applied. These are files to download and decide about.

import type { CheckResult, ScanSnapshot } from "@/contracts/scanner";

import { analyticsArtifacts } from "./analytics";
import { buildContext } from "./context";
import { headerArtifacts } from "./headers";
import { jsonLdArtifacts } from "./jsonld";
import { legalArtifacts } from "./legal";
import { llmsArtifacts } from "./llms";
import { metaArtifacts } from "./meta";
import { notFoundArtifacts } from "./notfound";
import { robotsArtifacts } from "./robots";
import { sitemapArtifacts } from "./sitemap";
import { verificationArtifacts } from "./verification";
import type { ArtifactOptions, GeneratedArtifact } from "./types";

export type { ArtifactOptions, GeneratedArtifact, Placement } from "./types";
export { CSP_HEADER_NAME, CSP_REPORT_ONLY_NOTE } from "./types";
export {
  archiveName,
  buildArtifactManifest,
  fixKitReadme,
  type ArtifactManifest,
  type ManifestEntry,
} from "./zip";
export { parseJsonLdBlocks } from "./jsonld";
export { TRIGGERS } from "./check-ids";

/**
 * Build the fix kit for one scan.
 *
 * @param snapshot the assembled ScanSnapshot for the job
 * @param checkResults every check result for the job, in any order
 * @param options facts a snapshot cannot contain (a minted verification token)
 */
export function generateArtifacts(
  snapshot: Readonly<ScanSnapshot>,
  checkResults: readonly CheckResult[],
  options: ArtifactOptions = {},
): readonly GeneratedArtifact[] {
  const context = buildContext(snapshot, checkResults, options);

  const generated: readonly GeneratedArtifact[] = [
    ...robotsArtifacts(context),
    ...sitemapArtifacts(context),
    ...llmsArtifacts(context),
    ...jsonLdArtifacts(context),
    ...metaArtifacts(context),
    ...headerArtifacts(context),
    ...notFoundArtifacts(context),
    ...analyticsArtifacts(context),
    ...legalArtifacts(context),
    ...verificationArtifacts(context),
  ];

  // `artifacts_job_filename` is unique, so a duplicate filename would fail the
  // insert rather than silently overwrite. Sort is total: ordering, then
  // filename, so the kit is byte-stable across runs.
  return [...generated].sort((a, b) =>
    a.ordering === b.ordering ? a.filename.localeCompare(b.filename) : a.ordering - b.ordering,
  );
}
