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

const BY_PREFIX: readonly (readonly [RegExp, FixFamily])[] = [
  [/^seo\.(title|meta-description|description|canonical|page-title)/u, "metadata-head"],
  [/^metadata\./u, "metadata-head"],
  [/^seo\.robots/u, "robots"],
  [/^aeo\.(robots-ai-crawlers|ai-crawler|ai-crawlers)/u, "robots"],
  [/^seo\.crawlable/u, "robots"],
  [/^seo\.sitemap/u, "sitemap"],
  [/^aeo\.llms/u, "llms"],
  [/^aeo\.(json-ld|structured-data|entity-identity|identity|organization)/u, "structured-data"],
  [/^security\./u, "response-headers"],
  [/^trust\.(not-found|soft-404)/u, "not-found"],
  [/^trust\.(privacy|terms)/u, "legal-page"],
  [/^analytics\./u, "analytics"],
  [/^a11y\./u, "markup"],
  [/^mobile\./u, "markup"],
  [/^cro\./u, "markup"],
  [/^seo\.(internal-links|link|heading)/u, "links"],
  [/^performance\./u, "performance"],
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
