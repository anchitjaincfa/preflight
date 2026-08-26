// src/lib/artifacts/check-ids.ts
//
// Which finding makes which file worth generating.
//
// Every id below is a real check id from the registry — the transport group
// (A3), the discovery group (A4) and the experience group (A5). None of them is
// invented here: `tests/artifacts/check-ids.test.ts` asserts that every id in
// this file exists in `allChecks`, because a trigger id that matches nothing is
// an artifact that silently never generates, which is worse than no artifact.
//
// Catalog references, so the mapping can be checked by hand:
//   ROBOTS-001 seo.robots-txt              ROBOTS-002 seo.robots-disallow-all
//   ROBOTS-003 aeo.ai-crawler-rules        SITEMAP-001 seo.sitemap-present
//   SITEMAP-002 seo.sitemap-parse          SITEMAP-003 seo.sitemap-urls-sampled
//   LLMS-001 aeo.llms-txt                  LLMS-002 aeo.llms-txt-structure
//   AEO-001 aeo.structured-data            AEO-002 aeo.structured-data-validity
//   AEO-003 aeo.entity-identity            SEO-002 seo.title
//   SEO-003 seo.meta-description           SEO-004 seo.canonical
//   SEO-005 seo.canonical-conflict         SOC-001 metadata.open-graph-core
//   SOC-002 metadata.open-graph-image      SOC-003 metadata.twitter-card
//   SOC-004 metadata.favicon               SOCIAL-001 metadata.share-image-fetched
//   SEC-001 security.hsts                  SEC-002 security.csp
//   SEC-003 security.framing               SEC-004 security.nosniff
//   SEC-005 security.referrer-policy       SEC-006 security.permissions-policy
//   ANA-001 analytics.tag-present          TRUST-404 trust.not-found-status
//   TRUST-001 trust.privacy-policy-link    TRUST-002 trust.terms-link

/** A trigger group: any one of these check ids failing arms the artifact. */
export type TriggerGroup = readonly string[];

export const TRIGGERS = {
  robotsMissing: ["seo.robots-txt"],
  robotsBlocksEveryone: ["seo.robots-disallow-all"],
  aiCrawlersBlocked: ["aeo.ai-crawler-rules"],
  sitemapMissing: ["seo.sitemap-present"],
  sitemapInvalid: ["seo.sitemap-parse", "seo.sitemap-urls-sampled"],
  llmsTxtMissing: ["aeo.llms-txt", "aeo.llms-txt-structure"],
  jsonLdMissing: ["aeo.structured-data"],
  jsonLdInvalid: ["aeo.structured-data-validity"],
  identityInconsistent: ["aeo.entity-identity"],
  titleMissing: ["seo.title"],
  descriptionMissing: ["seo.meta-description"],
  canonicalMissing: ["seo.canonical", "seo.canonical-conflict"],
  openGraphMissing: ["metadata.open-graph-core"],
  openGraphImageMissing: ["metadata.open-graph-image", "metadata.share-image-fetched"],
  twitterCardMissing: ["metadata.twitter-card"],
  faviconMissing: ["metadata.favicon"],
  hsts: ["security.hsts"],
  csp: ["security.csp"],
  frameAncestors: ["security.framing"],
  nosniff: ["security.nosniff"],
  referrerPolicy: ["security.referrer-policy"],
  permissionsPolicy: ["security.permissions-policy"],
  analyticsMissing: ["analytics.tag-present"],
  softNotFound: ["trust.not-found-status"],
  privacyPolicyMissing: ["trust.privacy-policy-link"],
  termsMissing: ["trust.terms-link"],
} as const satisfies Readonly<Record<string, TriggerGroup>>;

/** Every security-header trigger, in the order the header snippet lists them. */
export const SECURITY_HEADER_TRIGGERS = [
  "hsts",
  "csp",
  "frameAncestors",
  "nosniff",
  "referrerPolicy",
  "permissionsPolicy",
] as const satisfies readonly (keyof typeof TRIGGERS)[];

export type TriggerName = keyof typeof TRIGGERS;
export type SecurityHeaderTrigger = (typeof SECURITY_HEADER_TRIGGERS)[number];

/** Flat list of every id this module can trigger on. Used by the drift test. */
export const ALL_TRIGGER_CHECK_IDS: readonly string[] = [
  ...new Set(Object.values(TRIGGERS).flat()),
].sort();
