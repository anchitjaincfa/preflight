// src/lib/prompts/families.ts — where, physically, does this fix live?
//
// A prompt is only useful if it names the place the change is made. That place
// depends on the KIND of fix, not on the check id, so findings are bucketed into
// a small set of families and each builder answers each family in its own terms.

import type { Pillar } from "@/contracts/scanner";

export type FixFamily =
  | "metadata-head"
  | "structured-data"
  | "robots"
  | "sitemap"
  | "llms"
  | "response-headers"
  | "not-found"
  | "analytics"
  | "legal-page"
  | "markup"
  | "links"
  | "performance"
  | "other";

// First match wins, so the specific rules come before the pillar-wide ones.
// Every id these patterns are written against is a real registry id.
const BY_PREFIX: readonly (readonly [RegExp, FixFamily])[] = [
  // SEO-001 is fixed by removing a meta robots tag or an X-Robots-Tag header.
  [/^seo\.noindex$/u, "metadata-head"],
  [/^seo\.(title|meta-description|canonical)/u, "metadata-head"],
  [/^metadata\.(open-graph|twitter-card|favicon|theme-color|share-image|manifest)/u, "metadata-head"],
  [/^metadata\./u, "metadata-head"],
  [/^seo\.robots/u, "robots"],
  [/^aeo\.ai-crawler/u, "robots"],
  [/^seo\.sitemap/u, "sitemap"],
  [/^aeo\.llms/u, "llms"],
  [/^aeo\.(structured-data|entity-identity|semantic-structure|freshness)/u, "structured-data"],
  // Security findings that are NOT fixed by a response header.
  [/^security\.(https-final-url|mixed-content)/u, "other"],
  [/^security\.(inline-credential|bundled-credential|client-config)/u, "other"],
  [/^security\.(cookie-flags|source-maps)/u, "other"],
  [/^security\./u, "response-headers"],
  [/^trust\.not-found-status/u, "not-found"],
  [/^trust\.(privacy|terms)/u, "legal-page"],
  [/^analytics\./u, "analytics"],
  [/^a11y\./u, "markup"],
  [/^mobile\./u, "markup"],
  [/^cro\./u, "markup"],
  [/^trust\./u, "markup"],
  [/^seo\.(broken-links|redirect-links|duplicate-titles|indexing-conflicts|internal-links|heading|h1|url-shape)/u, "links"],
  [/^performance\./u, "performance"],
  [/^infrastructure\./u, "other"],
];

export function fixFamily(checkId: string, pillar: Pillar): FixFamily {
  for (const [pattern, family] of BY_PREFIX) {
    if (pattern.test(checkId)) return family;
  }
  switch (pillar) {
    case "security":
      return "response-headers";
    case "a11y":
    case "mobile":
    case "cro":
      return "markup";
    case "performance":
      return "performance";
    case "metadata":
      return "metadata-head";
    default:
      return "other";
  }
}

/** Human label used in the prompt's own heading. */
export const FAMILY_LABEL: Readonly<Record<FixFamily, string>> = {
  "metadata-head": "page metadata",
  "structured-data": "structured data (JSON-LD)",
  robots: "robots.txt",
  sitemap: "the sitemap",
  llms: "llms.txt",
  "response-headers": "HTTP response headers",
  "not-found": "the 404 page",
  analytics: "analytics",
  "legal-page": "a legal page",
  markup: "page markup",
  links: "links and headings",
  performance: "page performance",
  other: "the site",
};
