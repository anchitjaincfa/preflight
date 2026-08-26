// src/lib/artifacts/check-ids.ts
//
// Which finding makes which file worth generating.
//
// Check ids are `<pillar>.<slug>` (COMMANDMENT 7 — this file never invents a
// check, it only names ones the catalog defines). The transport and discovery
// check groups are written by sibling agents, so each entry below lists the
// candidate slugs the catalog row can reasonably carry. Matching is exact
// against this list: an id that is not here is not a trigger, and an artifact
// with no fired trigger is never generated.
//
// Catalog rows referenced: ROBOTS-001/002/003, SITEMAP-001/002/003, LLMS-001,
// AEO-001/002/003, SEO-002/003/004, SOC-001/002/003/004, SEC-001..006,
// ANA-001, TRUST-001/002, TRUST-404.

/** A trigger group: any one of these check ids failing arms the artifact. */
export type TriggerGroup = readonly string[];

export const TRIGGERS = {
  robotsMissing: [
    "seo.robots-txt",
    "seo.robots-txt-present",
    "seo.robots-file",
    "seo.robots-reachable",
  ],
  robotsBlocksEveryone: [
    "seo.robots-disallow-all",
    "seo.robots-blocks-crawlers",
    "seo.crawlable",
  ],
  aiCrawlersBlocked: [
    "aeo.robots-ai-crawlers",
    "aeo.ai-crawler-access",
    "aeo.ai-crawlers",
  ],
  sitemapMissing: [
    "seo.sitemap-present",
    "seo.sitemap-discoverable",
    "seo.sitemap-reachable",
    "seo.sitemap",
  ],
  sitemapInvalid: [
    "seo.sitemap-valid",
    "seo.sitemap-parse",
    "seo.sitemap-urls",
    "seo.sitemap-sampled-urls",
  ],
  llmsTxtMissing: ["aeo.llms-txt", "aeo.llms-txt-present", "aeo.llms-txt-structure"],
  jsonLdMissing: [
    "aeo.json-ld-present",
    "aeo.json-ld-presence",
    "aeo.structured-data-present",
  ],
  jsonLdInvalid: [
    "aeo.json-ld-valid",
    "aeo.json-ld-validity",
    "aeo.structured-data-valid",
  ],
  identityInconsistent: [
    "aeo.entity-identity",
    "aeo.identity-consistency",
    "aeo.organization-identity",
  ],
  titleMissing: ["seo.title", "seo.title-present", "seo.page-title"],
  descriptionMissing: ["seo.meta-description", "seo.description"],
  canonicalMissing: ["seo.canonical", "seo.canonical-present", "seo.canonical-url"],
  openGraphMissing: ["metadata.open-graph", "metadata.og-basic", "metadata.og-tags"],
  openGraphImageMissing: ["metadata.og-image", "metadata.social-image"],
  twitterCardMissing: ["metadata.twitter-card", "metadata.twitter-tags"],
  faviconMissing: ["metadata.favicon", "metadata.icons"],
  hsts: ["security.hsts", "security.strict-transport-security"],
  csp: ["security.content-security-policy", "security.csp"],
  frameAncestors: ["security.frame-ancestors", "security.clickjacking", "security.x-frame-options"],
  nosniff: ["security.content-type-options", "security.nosniff"],
  referrerPolicy: ["security.referrer-policy"],
  permissionsPolicy: ["security.permissions-policy"],
  analyticsMissing: [
    "analytics.analytics-installed",
    "analytics.analytics-present",
    "analytics.tag-detected",
    "analytics.measurement",
  ],
  softNotFound: ["trust.not-found-status", "trust.soft-404"],
  privacyPolicyMissing: ["trust.privacy-policy-link", "trust.privacy-policy"],
  termsMissing: ["trust.terms-link", "trust.terms-of-service"],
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
