// src/lib/demo/leads.ts — one seeded lead batch of twenty varied prospects.
//
// Outreach is DRAFTED and never sent. There is no send path in this build and
// none of these addresses exists: every host is under .example, which RFC 2606
// reserves precisely so that nobody's real inbox is ever involved in a demo.

import type { HeadlineStatus } from "@/contracts/ruleset";
import type { JsonValue } from "@/contracts/scanner";

import { demoUuid } from "./ids";

export type DemoLeadStatus = "pending" | "invalid" | "scanning" | "scored" | "drafted" | "archived";

export interface DemoLead {
  readonly host: string;
  readonly url: string;
  readonly status: DemoLeadStatus;
  readonly score: number | null;
  readonly headlineStatus: HeadlineStatus | null;
  readonly topIssues: readonly JsonValue[];
  readonly outreach: JsonValue | null;
  /** Seed key of a seeded scan, when this lead was actually scanned. */
  readonly scanSeedKey: string | null;
}

export const DEMO_LEAD_BATCH = {
  seedKey: "leads:launch-week-2026-08",
  id: demoUuid("leads:launch-week-2026-08"),
  name: "Launch week — Aug 2026",
  source: "csv",
} as const;

function draft(host: string, headline: string, issue: string): JsonValue {
  return {
    channel: "email",
    state: "drafted",
    sentAt: null,
    subject: `${host}: ${headline}`,
    body: `Hi — I ran a launch readiness scan on ${host} and the first thing it found was ${issue}. I have put the evidence and the exact fix in a short report; it takes about two minutes to read. Want me to send it over?\n\nNo obligation, and I have not changed anything on your site.`,
    note: "DRAFT ONLY. This build has no send path and this address does not exist.",
  };
}

export const DEMO_LEADS: readonly DemoLead[] = [
  {
    host: "northlight-studio.example",
    url: "https://northlight-studio.example/",
    status: "drafted",
    score: 71,
    headlineStatus: "NEARLY_READY",
    topIssues: ["security.hsts", "trust.privacy-policy-link", "aeo.json-ld-present"],
    outreach: draft("northlight-studio.example", "no privacy policy on a site with a contact form", "no privacy-policy link on any page we sampled, on a site that collects email addresses"),
    scanSeedKey: "scan:webflow-studio",
  },
  {
    host: "juno-portfolio.example",
    url: "https://juno-portfolio.example/",
    status: "drafted",
    score: 79,
    headlineStatus: "NEARLY_READY",
    topIssues: ["metadata.og-image", "aeo.json-ld-present", "analytics.analytics-installed"],
    outreach: draft("juno-portfolio.example", "your links share without a preview image", "no og:image, so every link you post renders as a bare URL"),
    scanSeedKey: "scan:framer-portfolio",
  },
  {
    host: "stealthmode.example",
    url: "https://stealthmode.example/",
    status: "drafted",
    score: 49,
    headlineStatus: "BLOCKED",
    topIssues: ["seo.indexable", "seo.sitemap-present", "analytics.analytics-installed"],
    outreach: draft("stealthmode.example", "Google is being told not to index your site", "a confirmed noindex directive on the home page — usually left over from staging"),
    scanSeedKey: "scan:blocked-noindex",
  },
  { host: "brightledger.example", url: "https://brightledger.example/", status: "scored", score: 62, headlineStatus: "NOT_READY", topIssues: ["security.hsts", "metadata.open-graph"], outreach: null, scanSeedKey: null },
  { host: "cadenceapp.example", url: "https://cadenceapp.example/", status: "scored", score: 84, headlineStatus: "NEARLY_READY", topIssues: ["aeo.llms-txt", "metadata.twitter-card"], outreach: null, scanSeedKey: null },
  { host: "duskdesign.example", url: "https://duskdesign.example/", status: "scored", score: 55, headlineStatus: "NOT_READY", topIssues: ["a11y.image-alt", "trust.privacy-policy-link"], outreach: null, scanSeedKey: null },
  { host: "everleaf.example", url: "https://everleaf.example/", status: "scored", score: 91, headlineStatus: "LAUNCH_READY", topIssues: ["aeo.llms-txt"], outreach: null, scanSeedKey: null },
  { host: "fernwork.example", url: "https://fernwork.example/", status: "scored", score: 47, headlineStatus: "NOT_READY", topIssues: ["seo.title", "mobile.viewport-meta", "security.https"], outreach: null, scanSeedKey: null },
  { host: "glasshouse-hq.example", url: "https://glasshouse-hq.example/", status: "scored", score: 73, headlineStatus: "NEARLY_READY", topIssues: ["security.content-security-policy"], outreach: null, scanSeedKey: null },
  { host: "harborstack.example", url: "https://harborstack.example/", status: "scanning", score: null, headlineStatus: null, topIssues: [], outreach: null, scanSeedKey: null },
  { host: "inkwell-cms.example", url: "https://inkwell-cms.example/", status: "scanning", score: null, headlineStatus: null, topIssues: [], outreach: null, scanSeedKey: null },
  { host: "jetty-labs.example", url: "https://jetty-labs.example/", status: "pending", score: null, headlineStatus: null, topIssues: [], outreach: null, scanSeedKey: null },
  { host: "kilnmade.example", url: "https://kilnmade.example/", status: "pending", score: null, headlineStatus: null, topIssues: [], outreach: null, scanSeedKey: null },
  { host: "lanternpay.example", url: "https://lanternpay.example/", status: "pending", score: null, headlineStatus: null, topIssues: [], outreach: null, scanSeedKey: null },
  { host: "not a url", url: "not a url", status: "invalid", score: null, headlineStatus: null, topIssues: ["The CSV row was not a URL we could normalise, so it was never fetched."], outreach: null, scanSeedKey: null },
  { host: "localhost", url: "http://localhost:3000/", status: "invalid", score: null, headlineStatus: null, topIssues: ["Rejected before any request: the fetcher refuses private and loopback targets."], outreach: null, scanSeedKey: null },
  { host: "moorlandco.example", url: "https://moorlandco.example/", status: "archived", score: 88, headlineStatus: "NEARLY_READY", topIssues: ["metadata.favicon"], outreach: null, scanSeedKey: null },
  { host: "nimbusdocs.example", url: "https://nimbusdocs.example/", status: "archived", score: 34, headlineStatus: "INSUFFICIENT_EVIDENCE", topIssues: ["Bot protection returned a challenge page; almost nothing could be evaluated."], outreach: null, scanSeedKey: null },
  { host: "orchardfin.example", url: "https://orchardfin.example/", status: "drafted", score: 58, headlineStatus: "NOT_READY", topIssues: ["trust.terms-link", "security.referrer-policy"], outreach: draft("orchardfin.example", "no terms of service on a site that takes payments", "no terms-of-service link anywhere we looked, on a site with a checkout"), scanSeedKey: null },
  { host: "pinehill-studio.example", url: "https://pinehill-studio.example/", status: "drafted", score: 66, headlineStatus: "NOT_READY", topIssues: ["trust.not-found-status", "seo.sitemap-present"], outreach: draft("pinehill-studio.example", "every broken link on your site returns 200", "a soft 404 — unknown URLs answer 200, so Google cannot tell a real page from a dead one"), scanSeedKey: null },
];
