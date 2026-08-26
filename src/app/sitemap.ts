// src/app/sitemap.ts — owned by A8. Next 16 metadata file convention.
//
// Only the public marketing routes belong here. A sitemap that lists routes
// behind a token, or routes that 404 for an anonymous visitor, is exactly the
// SITEMAP-003 failure we report on other people's sites.
//
// Statically generated at build time. No database access.

import type { MetadataRoute } from "next";
import { publicEnv } from "@/contracts/env";

interface Entry {
  readonly path: string;
  readonly priority: number;
  readonly changeFrequency: "daily" | "weekly" | "monthly";
}

const ROUTES: readonly Entry[] = [
  { path: "/", priority: 1, changeFrequency: "weekly" },
  { path: "/how-it-works", priority: 0.9, changeFrequency: "monthly" },
  { path: "/pricing", priority: 0.9, changeFrequency: "monthly" },
  { path: "/sample-report", priority: 0.8, changeFrequency: "monthly" },
  { path: "/faq", priority: 0.7, changeFrequency: "monthly" },
  { path: "/docs/api", priority: 0.6, changeFrequency: "monthly" },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const base = publicEnv.appUrl;
  // Build time, not request time — this file is prerendered.
  const lastModified = new Date();

  return ROUTES.map((route) => ({
    url: `${base}${route.path}`,
    lastModified,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));
}
