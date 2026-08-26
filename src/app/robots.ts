// src/app/robots.ts — owned by A8. Next 16 metadata file convention.
//
// We sell "your robots.txt is quietly blocking the people you want to reach",
// so ours has to be right, and it has to be explicit about AI crawlers rather
// than leaving them to a default nobody read.
//
// Statically generated at build time. No database, no request access.

import type { MetadataRoute } from "next";
import { publicEnv } from "@/contracts/env";

/** Product surfaces that carry a credential in the path, or that are per-user
 *  and would be worthless in an index. Keeping them out is hygiene, not
 *  secrecy — none of them are protected by being unlisted. */
const DISALLOWED = [
  "/api/",
  "/console",
  "/login",
  "/order",
  "/portal/",
  "/r/",
  "/scan",
  "/compare",
];

export default function robots(): MetadataRoute.Robots {
  const base = publicEnv.appUrl;

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: DISALLOWED,
      },
      // Named explicitly so the intent is legible to a human reading the file:
      // we want to be readable by answer engines, and we would rather say so
      // than rely on the wildcard above.
      {
        userAgent: ["GPTBot", "OAI-SearchBot", "ChatGPT-User"],
        allow: "/",
        disallow: DISALLOWED,
      },
      {
        userAgent: ["ClaudeBot", "Claude-User", "Claude-SearchBot"],
        allow: "/",
        disallow: DISALLOWED,
      },
      {
        userAgent: ["PerplexityBot", "Perplexity-User"],
        allow: "/",
        disallow: DISALLOWED,
      },
      {
        userAgent: ["Google-Extended", "Applebot-Extended"],
        allow: "/",
        disallow: DISALLOWED,
      },
    ],
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
