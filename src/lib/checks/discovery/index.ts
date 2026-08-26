// src/lib/checks/discovery/index.ts
// Public entrypoint for the discovery check group (A4): indexability and on-page
// SEO, AI answer engines, social/metadata tags, analytics signatures, robots.txt,
// sitemap, llms.txt, the web app manifest and the sampled link checks.
//
// Everything exported here is a pure, deterministic function of ScanSnapshot:
// no I/O, no clock, no randomness, `durationMs: 0`. The check registry (owned by
// the integrator) is the only thing that should import this module; nothing
// outside this folder may deep-import its files.
//
// Catalog ID → contract check ID
// ------------------------------------------------------------------
//   SEO-001      seo.noindex                        blocker   BLOCKER
//   SEO-002      seo.title                          critical
//   SEO-003      seo.meta-description               warning
//   SEO-004      seo.canonical                      warning
//   SEO-005      seo.canonical-conflict             critical
//   SEO-006      seo.h1                             critical
//   SEO-007      seo.heading-structure              warning
//   SEO-008      seo.url-shape                      warning
//   SEO-009      seo.internal-links                 info (weight 0)
//   AEO-001      aeo.structured-data                warning
//   AEO-002      aeo.structured-data-validity       critical
//   AEO-003      aeo.entity-identity                warning
//   AEO-004      aeo.semantic-structure             warning
//   AEO-005      aeo.freshness-signals              info (weight 0)
//   SOC-001      metadata.open-graph-core           warning
//   SOC-002      metadata.open-graph-image          warning
//   SOC-003      metadata.twitter-card              warning
//   SOC-004      metadata.favicon                   warning
//   SOC-005      metadata.theme-color               info (weight 0)
//   SOCIAL-001   metadata.share-image-fetched       warning   SAMPLED
//   ANA-001      analytics.tag-present              warning
//   ANA-002      analytics.search-console-verification  info (weight 0)
//   ANA-003      analytics.ad-pixels                info (weight 0)
//   ROBOTS-001   seo.robots-txt                     info (weight 0)
//   ROBOTS-002   seo.robots-disallow-all            blocker   BLOCKER
//   ROBOTS-003   aeo.ai-crawler-rules               warning
//   SITEMAP-001  seo.sitemap-present                warning
//   SITEMAP-002  seo.sitemap-parse                  warning
//   SITEMAP-003  seo.sitemap-urls-sampled           critical  SAMPLED
//   LLMS-001     aeo.llms-txt                       info (weight 0)
//   LLMS-002     aeo.llms-txt-structure             info (weight 0)
//   MANIFEST-001 metadata.manifest                  warning
//   MANIFEST-002 metadata.manifest-fields           warning
//   LINK-001     seo.broken-links-sampled           critical  SAMPLED
//   LINK-002     seo.redirect-links-sampled         warning   SAMPLED
//   LINK-003     seo.duplicate-titles-sampled       warning   SAMPLED
//   LINK-004     seo.indexing-conflicts-sampled     critical  SAMPLED
//
// Every result also carries the catalog ID as a "Preflight catalog reference"
// evidence item, so the mapping survives into the report and the database.

import type { CheckDefinition } from "@/contracts/scanner";
import { aeoChecks } from "./aeo";
import { analyticsChecks } from "./analytics";
import { linkChecks } from "./links";
import { llmsChecks } from "./llms";
import { manifestChecks } from "./manifest";
import { robotsChecks } from "./robots";
import { seoChecks } from "./seo";
import { sitemapChecks } from "./sitemap";
import { socialChecks } from "./social";

export const discoveryChecks: readonly CheckDefinition[] = [
  ...seoChecks,
  ...aeoChecks,
  ...socialChecks,
  ...analyticsChecks,
  ...robotsChecks,
  ...sitemapChecks,
  ...llmsChecks,
  ...manifestChecks,
  ...linkChecks,
];
