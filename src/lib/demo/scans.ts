// src/lib/demo/scans.ts — the seeded scans.
//
// Fourteen scans covering every state the console and the report have to render:
// completed and high-coverage, running, failed, BLOCKED by a confirmed noindex,
// provisional coverage, insufficient evidence, both evaluation profiles, a
// comparable before/after pair, and a deliberately INCOMPARABLE pair whose
// ruleset hash differs so the compare screen can demonstrate refusing.
//
// Every scan is DERIVED: the check results come from the demo catalog, the score
// is re-derived from those results, and the artifacts, fix prompts and manual
// tasks are produced by the real generators from the real snapshot. Nothing here
// is a hand-typed output pretending to be a generated one.

import { createHash } from "node:crypto";

import type { ArtifactSummary, BuilderId, FixPromptSummary, ManualTask, StackFingerprint } from "@/contracts/api";
import { STEP_GRAPH, type StepKey, type StepStatus } from "@/contracts/jobs";
import { EVIDENCE_SCHEMA, RULESET_ID, RULESET_SEMVER } from "@/contracts/ruleset";
import type { CheckResult, CheckState, JsonValue, ScanSnapshot } from "@/contracts/scanner";
import { fingerprintStack, generateManualTasks } from "@/lib/checks/experience";
import { generateArtifacts } from "@/lib/artifacts";
import { buildFixPrompts, builderForStack } from "@/lib/prompts";

import { buildDemoCheckResults } from "./checks";
import {
  BADGE_SCAN_SEED_KEY,
  COMPARE_AFTER_SEED_KEY,
  COMPARE_BEFORE_SEED_KEY,
  COMPARE_INCOMPATIBLE_SEED_KEY,
  SAMPLE_REPORT_SEED_KEY,
} from "./constants";
import { toReportFinding } from "./findings";
import { demoFence, demoToken, demoUuid } from "./ids";
import { deriveDemoScore, type DemoScore } from "./score";
import {
  DEMO_LEGACY_RULESET_HASH,
  DEMO_RULESET_HASH,
  DEMO_SCANNER_BUILD_SHA,
  buildDemoSnapshot,
  type DemoSiteSpec,
} from "./snapshot";

export interface DemoStepRow {
  readonly key: StepKey;
  readonly seq: number;
  readonly title: string;
  readonly kind: "collect" | "evaluate" | "materialize";
  readonly deps: readonly StepKey[];
  readonly status: StepStatus;
  readonly durationMs: number | null;
  readonly errorClass: string | null;
  readonly error: string | null;
}

export interface DemoSnapshotPart {
  readonly stepKey: StepKey;
  readonly schemaVersion: string;
  readonly fence: string;
  readonly payload: JsonValue;
  readonly payloadBytes: number;
  readonly payloadSha256: Buffer;
}

export interface DemoScan {
  readonly seedKey: string;
  readonly jobId: string;
  readonly requestedUrl: string;
  readonly normalizedUrl: string;
  readonly host: string;
  readonly status: "queued" | "running" | "paused" | "succeeded" | "failed" | "cancelled";
  readonly source: "public" | "api" | "lead" | "monitor" | "demo";
  readonly profile: "core" | "extended-psi";
  readonly rulesetHash: string;
  readonly runToken: string;
  readonly shareToken: string;
  readonly stack: StackFingerprint;
  readonly builder: BuilderId;
  readonly score: DemoScore | null;
  readonly createdAt: Date;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
  readonly contactEmail: string | null;
  readonly errorClass: string | null;
  readonly error: string | null;
  readonly requestsUsed: number;
  readonly decodedBytesUsed: number;
  readonly snapshot: ScanSnapshot;
  readonly results: readonly CheckResult[];
  readonly steps: readonly DemoStepRow[];
  readonly parts: readonly DemoSnapshotPart[];
  readonly artifacts: readonly (ArtifactSummary & { readonly ordering: number })[];
  readonly fixPrompts: readonly FixPromptSummary[];
  readonly manualTasks: readonly ManualTask[];
  /** Present when this scan's host should also get a verified domain row. */
  readonly domainVerificationToken: string | null;
}

/* -------------------------------------------------------------------------- */
/* Step rows                                                                   */
/* -------------------------------------------------------------------------- */

function stepDuration(key: StepKey): number {
  let total = 0;
  for (const character of key) total = (total + character.charCodeAt(0) * 7) % 900;
  return 120 + total;
}

function stepsFor(
  outcome: "complete" | "running" | "failed",
  failAt?: StepKey,
): readonly DemoStepRow[] {
  let reachedFailure = false;
  let runningPlaced = false;

  return STEP_GRAPH.map((spec): DemoStepRow => {
    const base = {
      key: spec.key,
      seq: spec.seq,
      title: spec.title,
      kind: spec.kind,
      deps: spec.deps,
    };

    if (outcome === "complete") {
      const skipped = spec.key === "optional_psi" || spec.key === "optional_llm";
      return {
        ...base,
        status: skipped ? "skipped" : "succeeded",
        durationMs: skipped ? null : stepDuration(spec.key),
        errorClass: null,
        error: null,
      };
    }

    if (outcome === "running") {
      if (spec.seq <= 40) {
        return { ...base, status: "succeeded", durationMs: stepDuration(spec.key), errorClass: null, error: null };
      }
      if (!runningPlaced) {
        runningPlaced = true;
        return { ...base, status: "running", durationMs: null, errorClass: null, error: null };
      }
      return { ...base, status: "pending", durationMs: null, errorClass: null, error: null };
    }

    if (spec.key === failAt) {
      reachedFailure = true;
      return {
        ...base,
        status: "failed",
        durationMs: 10_040,
        errorClass: "DNS",
        error: "The hostname did not resolve to any public address.",
      };
    }
    if (reachedFailure) {
      return { ...base, status: "pending", durationMs: null, errorClass: null, error: null };
    }
    return { ...base, status: "succeeded", durationMs: stepDuration(spec.key), errorClass: null, error: null };
  });
}

/* -------------------------------------------------------------------------- */
/* Snapshot parts                                                              */
/* -------------------------------------------------------------------------- */

function part(seedKey: string, stepKey: StepKey, payload: JsonValue): DemoSnapshotPart {
  const json = JSON.stringify(payload);
  const bytes = Buffer.byteLength(json, "utf8");
  return {
    stepKey,
    schemaVersion: "scan-snapshot/1",
    fence: demoFence(`${seedKey}:${stepKey}`),
    payload,
    payloadBytes: bytes,
    payloadSha256: createHash("sha256").update(json).digest(),
  };
}

function partsFor(seedKey: string, snapshot: ScanSnapshot): readonly DemoSnapshotPart[] {
  return [
    part(seedKey, "capture_root", {
      root: snapshot.root as unknown as JsonValue,
      network: snapshot.network as unknown as JsonValue,
      target: snapshot.target as unknown as JsonValue,
    }),
    part(seedKey, "fetch_policies", { robots: snapshot.resources.robots as unknown as JsonValue }),
    part(seedKey, "fetch_discovery", {
      sitemap: snapshot.resources.sitemap as unknown as JsonValue,
      llms: snapshot.resources.llms as unknown as JsonValue,
    }),
    part(seedKey, "sample_pages", {
      pages: snapshot.samples.pages as unknown as JsonValue,
      sampling: snapshot.sampling as unknown as JsonValue,
    }),
    part(seedKey, "probe_links_trust", { trust404: snapshot.samples.trust404 as unknown as JsonValue }),
  ];
}

/* -------------------------------------------------------------------------- */
/* Assembling one scan                                                         */
/* -------------------------------------------------------------------------- */

interface ScanInput {
  readonly seedKey: string;
  readonly site: DemoSiteSpec;
  readonly outcomes: Readonly<Record<string, CheckState>>;
  readonly profile?: "core" | "extended-psi";
  readonly source?: DemoScan["source"];
  readonly status?: DemoScan["status"];
  readonly createdAt: string;
  readonly finishedAt?: string | null;
  readonly rulesetHash?: string;
  readonly contactEmail?: string | null;
  readonly errorClass?: string | null;
  readonly error?: string | null;
  readonly failAt?: StepKey;
  readonly verificationToken?: string | null;
}

function assemble(input: ScanInput): DemoScan {
  const jobId = demoUuid(input.seedKey);
  const profile = input.profile ?? "core";
  const status = input.status ?? "succeeded";
  const createdAt = new Date(input.createdAt);
  const startedAt = new Date(createdAt.getTime() + 1_200);
  const finishedAt =
    input.finishedAt === undefined
      ? status === "succeeded" || status === "failed"
        ? new Date(createdAt.getTime() + 26_400)
        : null
      : input.finishedAt === null
        ? null
        : new Date(input.finishedAt);

  const snapshot = buildDemoSnapshot(input.site, {
    jobId,
    profile,
    createdAt: createdAt.toISOString(),
    startedAt: startedAt.toISOString(),
    rulesetHash: input.rulesetHash ?? DEMO_RULESET_HASH,
  });

  const complete = status === "succeeded";
  const results = complete ? buildDemoCheckResults(input.outcomes) : [];
  const score = complete ? deriveDemoScore(results) : null;
  const stack = fingerprintStack(snapshot);
  const builder = builderForStack(stack);

  const artifacts = complete
    ? generateArtifacts(snapshot, results, {
        verificationToken: input.verificationToken ?? null,
        organizationName: null,
      })
    : [];

  const fixPrompts = complete
    ? buildFixPrompts(results.map(toReportFinding), builder)
    : [];

  const manualTasks = complete ? generateManualTasks(snapshot) : [];

  const outcome = status === "succeeded" ? "complete" : status === "running" ? "running" : "failed";

  return {
    seedKey: input.seedKey,
    jobId,
    requestedUrl: snapshot.job.requestedUrl,
    normalizedUrl: snapshot.job.normalizedUrl,
    host: input.site.host,
    status,
    source: input.source ?? "demo",
    profile,
    rulesetHash: input.rulesetHash ?? DEMO_RULESET_HASH,
    runToken: demoToken(`run:${input.seedKey}`),
    shareToken: input.seedKey === SAMPLE_REPORT_SEED_KEY ? demoToken(input.seedKey) : demoToken(`share:${input.seedKey}`),
    stack,
    builder,
    score,
    createdAt,
    startedAt: status === "queued" ? null : startedAt,
    finishedAt,
    contactEmail: input.contactEmail ?? null,
    errorClass: input.errorClass ?? null,
    error: input.error ?? null,
    requestsUsed: snapshot.budgets.requestsUsed,
    decodedBytesUsed: snapshot.budgets.decodedBytesUsed,
    snapshot,
    results,
    steps: stepsFor(outcome, input.failAt),
    parts: complete ? partsFor(input.seedKey, snapshot) : [],
    artifacts,
    fixPrompts,
    manualTasks,
    domainVerificationToken: input.verificationToken ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* Site fixtures                                                               */
/* -------------------------------------------------------------------------- */

const VERCEL_HEADERS = { "x-vercel-id": "cdg1::demo", server: "Vercel" } as const;

const LOVABLE_SITE: DemoSiteSpec = {
  host: "getluma.example",
  headers: { ...VERCEL_HEADERS },
  title: "Luma — invoicing that chases the money for you",
  description: null,
  ogImage: null,
  h1: "Invoicing that chases the money for you",
  headings: [
    { level: 2, text: "How does Luma chase an unpaid invoice?" },
    { level: 2, text: "What happens when a client pays late?" },
    { level: 2, text: "Pricing" },
  ],
  scripts: ["https://cdn.gpteng.co/gptengineer.js", "https://cdn.gpteng.co/lovable-tagger.js"],
  stylesheets: ["/assets/index-a91c.css"],
  jsonLdTypes: [],
  hasForm: true,
  hasBreadcrumb: false,
  pricingCopy: true,
  footerLinks: [{ text: "Support", href: "/support" }],
  pages: [
    { path: "/pricing", title: "Pricing" },
    { path: "/features", title: "Features" },
    { path: "/about", title: "About" },
    { path: "/support", title: "Support" },
  ],
  robots: null,
  sitemap: null,
  llms: null,
  trust404Status: 200,
  ttfbMs: 1_480,
};

const BADGE_SITE: DemoSiteSpec = {
  host: "shipfast.example",
  headers: {
    ...VERCEL_HEADERS,
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "content-security-policy": "default-src 'self'",
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=(), microphone=()",
  },
  title: "ShipFast — launch checklists for small teams",
  description: "Launch checklists for small teams, with the boring parts already filled in.",
  ogImage: "https://shipfast.example/og.png",
  h1: "Launch checklists for small teams",
  headings: [{ level: 2, text: "Pricing" }],
  scripts: ["https://plausible.io/js/script.js"],
  stylesheets: ["/assets/index-b220.css"],
  jsonLdTypes: ["Organization", "WebSite"],
  hasForm: false,
  pricingCopy: true,
  footerLinks: [
    { text: "Privacy", href: "/privacy" },
    { text: "Terms", href: "/terms" },
  ],
  pages: [
    { path: "/pricing", title: "Pricing" },
    { path: "/privacy", title: "Privacy" },
    { path: "/terms", title: "Terms" },
    { path: "/blog", title: "Blog" },
  ],
  robots: { status: 200, body: "User-agent: *\nAllow: /\n\nSitemap: https://shipfast.example/sitemap.xml\n" },
  sitemap: { status: 200, body: '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://shipfast.example/</loc></url></urlset>' },
  llms: { status: 200, body: "# ShipFast\n\n> Launch checklists for small teams.\n" },
  trust404Status: 404,
  ttfbMs: 180,
};

const BLOCKED_SITE: DemoSiteSpec = {
  host: "stealthmode.example",
  headers: { ...VERCEL_HEADERS },
  title: "Stealth — coming soon",
  description: "Something is coming.",
  ogImage: null,
  h1: "Coming soon",
  scripts: [],
  stylesheets: [],
  jsonLdTypes: [],
  hasForm: true,
  pages: [{ path: "/waitlist", title: "Waitlist" }],
  robots: { status: 200, body: "User-agent: *\nDisallow: /\n" },
  sitemap: null,
  llms: null,
  trust404Status: 404,
  ttfbMs: 240,
};

const SPA_SITE: DemoSiteSpec = {
  host: "dashboard-spa.example",
  headers: { ...VERCEL_HEADERS },
  documentKind: "spa_shell",
  title: "App",
  description: null,
  ogImage: null,
  h1: null,
  scripts: ["/assets/index-4f21.js"],
  stylesheets: [],
  jsonLdTypes: [],
  hasForm: false,
  pages: [],
  robots: null,
  sitemap: null,
  llms: null,
  trust404Status: 200,
  ttfbMs: 320,
  unavailable: ["html.meaningful", "pages.sample", "links.sample"],
};

const WEBFLOW_SITE: DemoSiteSpec = {
  host: "northlight-studio.example",
  headers: { server: "Webflow" },
  title: "Northlight Studio",
  description: null,
  ogImage: null,
  h1: "Brand and product design for climate startups",
  headings: [{ level: 2, text: "Work" }],
  scripts: [
    "https://cdn.prod.website-files.com/6210/js/webflow.js",
    "https://cdn.prod.website-files.com/6210/js/jquery.js",
  ],
  stylesheets: ["https://cdn.prod.website-files.com/6210/css/northlight.css"],
  jsonLdTypes: [],
  hasForm: true,
  pages: [
    { path: "/work", title: "Work" },
    { path: "/studio", title: "Studio" },
    { path: "/contact", title: "Contact" },
  ],
  robots: { status: 200, body: "User-agent: *\nAllow: /\n" },
  sitemap: { status: 200, body: '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://northlight-studio.example/</loc></url></urlset>' },
  llms: null,
  trust404Status: 404,
  ttfbMs: 410,
};

const FRAMER_SITE: DemoSiteSpec = {
  host: "juno-portfolio.example",
  headers: { server: "Framer" },
  title: "Juno — product design portfolio",
  description: "Selected product design work, 2019 to today.",
  ogImage: null,
  h1: "Selected work",
  scripts: [
    "https://framerusercontent.com/sites/8Kd/script_main.js",
    "https://events.framer.com/script?v=2",
  ],
  stylesheets: [],
  jsonLdTypes: [],
  hasForm: false,
  pages: [
    { path: "/work/atlas", title: "Atlas" },
    { path: "/about", title: "About" },
  ],
  hasBreadcrumb: true,
  robots: { status: 200, body: "User-agent: *\nAllow: /\n" },
  sitemap: { status: 200, body: '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://juno-portfolio.example/</loc></url></urlset>' },
  llms: null,
  trust404Status: 404,
  ttfbMs: 260,
};

const GROWTH_SITE: DemoSiteSpec = {
  host: "orbitcrm.example",
  headers: { ...VERCEL_HEADERS },
  title: "Orbit CRM — the CRM that fits on one screen",
  description: "A CRM small teams actually keep up to date, because it fits on one screen.",
  ogImage: "https://orbitcrm.example/og.png",
  h1: "The CRM that fits on one screen",
  headings: [{ level: 2, text: "Pricing" }],
  scripts: ["https://plausible.io/js/script.js"],
  stylesheets: ["/assets/index-77aa.css"],
  jsonLdTypes: ["Organization"],
  hasForm: true,
  pricingCopy: true,
  footerLinks: [{ text: "Privacy", href: "/privacy" }],
  pages: [
    { path: "/pricing", title: "Pricing" },
    { path: "/privacy", title: "Privacy" },
    { path: "/changelog", title: "Changelog" },
  ],
  robots: { status: 200, body: "User-agent: *\nAllow: /\n" },
  sitemap: { status: 200, body: '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://orbitcrm.example/</loc></url></urlset>' },
  llms: null,
  trust404Status: 404,
  ttfbMs: 300,
};

const PSI_SITE: DemoSiteSpec = {
  ...GROWTH_SITE,
  host: "heavyhero.example",
  title: "HeavyHero — video-first landing pages",
  psi: {
    strategy: "mobile",
    lighthouseVersion: "12.2.1",
    performanceScore: 41,
    metrics: {
      "largest-contentful-paint": 4_300,
      "cumulative-layout-shift": 0.19,
      "total-blocking-time": 640,
      "server-response-time": 520,
    },
    fetchedAt: "2026-08-19T11:02:00.000Z",
  },
};

const BOT_PROTECTED_SITE: DemoSiteSpec = {
  host: "walled.example",
  headers: { server: "cloudflare", "cf-ray": "8a0f-DEMO" },
  documentKind: "non_html",
  title: null,
  description: null,
  ogImage: null,
  h1: null,
  scripts: [],
  stylesheets: [],
  pages: [],
  robots: null,
  sitemap: null,
  llms: null,
  trust404Status: null,
  ttfbMs: 640,
  unavailable: [
    "dom.raw",
    "html.meaningful",
    "robots",
    "sitemap",
    "llms",
    "manifest",
    "security_txt",
    "pages.sample",
    "assets.sample",
    "links.sample",
    "trust404",
  ],
};

const UNREACHABLE_SITE: DemoSiteSpec = {
  host: "not-resolving.example",
  headers: {},
  title: null,
  description: null,
  ogImage: null,
  h1: null,
  scripts: [],
  stylesheets: [],
  pages: [],
  robots: null,
  sitemap: null,
  llms: null,
  trust404Status: null,
  unavailable: ["dns.public", "tls.observed", "http.root", "dom.raw", "html.meaningful"],
};

/* -------------------------------------------------------------------------- */
/* Outcome sets                                                                */
/* -------------------------------------------------------------------------- */

const LOVABLE_OUTCOMES: Readonly<Record<string, CheckState>> = {
  "seo.meta-description": "FAIL",
  "seo.canonical": "FAIL",
  "seo.robots-txt": "FAIL",
  "seo.sitemap-present": "FAIL",
  "seo.internal-links": "FAIL",
  "security.hsts": "FAIL",
  "security.content-security-policy": "FAIL",
  "security.frame-ancestors": "FAIL",
  "security.content-type-options": "FAIL",
  "security.referrer-policy": "FAIL",
  "security.permissions-policy": "FAIL",
  "metadata.open-graph": "FAIL",
  "metadata.og-image": "FAIL",
  "metadata.twitter-card": "FAIL",
  "metadata.favicon": "FAIL",
  "aeo.json-ld-present": "FAIL",
  "aeo.entity-identity": "FAIL",
  "aeo.llms-txt": "FAIL",
  "analytics.analytics-installed": "FAIL",
  "a11y.image-alt": "FAIL",
  "a11y.form-labels": "FAIL",
  "a11y.keyboard-navigation": "UNKNOWN",
  "trust.privacy-policy-link": "FAIL",
  "trust.terms-link": "FAIL",
  "trust.not-found-status": "FAIL",
  "performance.ttfb": "FAIL",
  "performance.psi-lab-lcp": "UNKNOWN",
};

const BADGE_OUTCOMES: Readonly<Record<string, CheckState>> = {
  "a11y.keyboard-navigation": "UNKNOWN",
  "a11y.form-labels": "NOT_APPLICABLE",
  "performance.psi-lab-lcp": "UNKNOWN",
  "metadata.twitter-card": "FAIL",
};

const BLOCKED_OUTCOMES: Readonly<Record<string, CheckState>> = {
  "seo.indexable": "FAIL",
  "seo.crawlable": "FAIL",
  "seo.sitemap-present": "FAIL",
  "aeo.robots-ai-crawlers": "FAIL",
  "aeo.json-ld-present": "FAIL",
  "aeo.llms-txt": "FAIL",
  "metadata.og-image": "FAIL",
  "metadata.twitter-card": "FAIL",
  "a11y.form-labels": "FAIL",
  "a11y.keyboard-navigation": "UNKNOWN",
  "trust.privacy-policy-link": "FAIL",
  "trust.terms-link": "NOT_APPLICABLE",
  "analytics.analytics-installed": "FAIL",
  "performance.psi-lab-lcp": "UNKNOWN",
};

const SPA_OUTCOMES: Readonly<Record<string, CheckState>> = {
  // robots.txt 404s, and no robots.txt means "crawl everything" — so this one
  // is genuinely known even though almost nothing else about the page is.
  "seo.title": "UNKNOWN",
  "seo.meta-description": "UNKNOWN",
  "seo.canonical": "UNKNOWN",
  "seo.internal-links": "UNKNOWN",
  "seo.robots-txt": "FAIL",
  "seo.sitemap-present": "FAIL",
  "aeo.json-ld-present": "UNKNOWN",
  "aeo.entity-identity": "UNKNOWN",
  "aeo.llms-txt": "UNKNOWN",
  "metadata.open-graph": "UNKNOWN",
  "metadata.og-image": "UNKNOWN",
  "metadata.twitter-card": "UNKNOWN",
  "metadata.favicon": "UNKNOWN",
  "a11y.image-alt": "UNKNOWN",
  "a11y.form-labels": "UNKNOWN",
  "a11y.keyboard-navigation": "UNKNOWN",
  "cro.primary-cta": "UNKNOWN",
  "trust.privacy-policy-link": "UNKNOWN",
  "trust.terms-link": "UNKNOWN",
  "trust.not-found-status": "FAIL",
  "analytics.analytics-installed": "UNKNOWN",
  "performance.psi-lab-lcp": "UNKNOWN",
  "aeo.robots-ai-crawlers": "UNKNOWN",
};

const PROVISIONAL_OUTCOMES: Readonly<Record<string, CheckState>> = {
  "seo.meta-description": "FAIL",
  "seo.canonical": "UNKNOWN",
  "seo.internal-links": "UNKNOWN",
  "metadata.og-image": "FAIL",
  "metadata.twitter-card": "UNKNOWN",
  "metadata.favicon": "UNKNOWN",
  "aeo.json-ld-present": "FAIL",
  "aeo.entity-identity": "UNKNOWN",
  "aeo.llms-txt": "FAIL",
  "a11y.image-alt": "UNKNOWN",
  "a11y.form-labels": "UNKNOWN",
  "a11y.keyboard-navigation": "UNKNOWN",
  "cro.primary-cta": "UNKNOWN",
  "trust.privacy-policy-link": "UNKNOWN",
  "trust.terms-link": "UNKNOWN",
  "analytics.analytics-installed": "UNKNOWN",
  "performance.psi-lab-lcp": "UNKNOWN",
  "security.permissions-policy": "FAIL",
  "security.referrer-policy": "FAIL",
};

const HISTORY_BEFORE_OUTCOMES: Readonly<Record<string, CheckState>> = {
  "seo.meta-description": "FAIL",
  "seo.sitemap-present": "FAIL",
  "metadata.og-image": "FAIL",
  "metadata.twitter-card": "FAIL",
  "metadata.favicon": "FAIL",
  "aeo.json-ld-present": "FAIL",
  "aeo.entity-identity": "FAIL",
  "aeo.llms-txt": "FAIL",
  "security.hsts": "FAIL",
  "security.content-security-policy": "FAIL",
  "security.frame-ancestors": "FAIL",
  "security.content-type-options": "FAIL",
  "security.referrer-policy": "FAIL",
  "security.permissions-policy": "FAIL",
  "a11y.image-alt": "FAIL",
  "a11y.form-labels": "FAIL",
  "a11y.keyboard-navigation": "UNKNOWN",
  "trust.privacy-policy-link": "FAIL",
  "trust.terms-link": "FAIL",
  "trust.not-found-status": "FAIL",
  "performance.psi-lab-lcp": "UNKNOWN",
};

const HISTORY_AFTER_OUTCOMES: Readonly<Record<string, CheckState>> = {
  "aeo.llms-txt": "FAIL",
  "metadata.twitter-card": "FAIL",
  "a11y.keyboard-navigation": "UNKNOWN",
  "trust.terms-link": "FAIL",
  "performance.psi-lab-lcp": "UNKNOWN",
};

const PSI_OUTCOMES: Readonly<Record<string, CheckState>> = {
  "performance.psi-lab-lcp": "FAIL",
  "performance.ttfb": "FAIL",
  "metadata.twitter-card": "FAIL",
  "aeo.llms-txt": "FAIL",
  "a11y.keyboard-navigation": "UNKNOWN",
};

const WEBFLOW_OUTCOMES: Readonly<Record<string, CheckState>> = {
  "security.hsts": "FAIL",
  "security.content-security-policy": "FAIL",
  "security.frame-ancestors": "FAIL",
  "security.content-type-options": "FAIL",
  "security.referrer-policy": "FAIL",
  "security.permissions-policy": "FAIL",
  "seo.meta-description": "FAIL",
  "metadata.og-image": "FAIL",
  "metadata.twitter-card": "FAIL",
  "aeo.json-ld-present": "FAIL",
  "aeo.llms-txt": "FAIL",
  "a11y.form-labels": "FAIL",
  "a11y.keyboard-navigation": "UNKNOWN",
  "trust.privacy-policy-link": "FAIL",
  "trust.terms-link": "NOT_APPLICABLE",
  "analytics.analytics-installed": "FAIL",
  "performance.psi-lab-lcp": "UNKNOWN",
};

const FRAMER_OUTCOMES: Readonly<Record<string, CheckState>> = {
  "security.hsts": "FAIL",
  "security.content-security-policy": "FAIL",
  "security.content-type-options": "FAIL",
  "security.permissions-policy": "FAIL",
  "metadata.og-image": "FAIL",
  "metadata.twitter-card": "FAIL",
  "aeo.json-ld-present": "FAIL",
  "aeo.entity-identity": "FAIL",
  "aeo.llms-txt": "FAIL",
  "a11y.form-labels": "NOT_APPLICABLE",
  "a11y.keyboard-navigation": "UNKNOWN",
  "trust.privacy-policy-link": "FAIL",
  "trust.terms-link": "NOT_APPLICABLE",
  "analytics.analytics-installed": "FAIL",
  "performance.psi-lab-lcp": "UNKNOWN",
};

/**
 * A bot-protected origin: the connection and the certificate are real, but the
 * body came back as a challenge page, so almost nothing could be evaluated.
 * Coverage collapses; the score does not move, because UNKNOWN never scores.
 */
const INSUFFICIENT_OUTCOMES: Readonly<Record<string, CheckState>> = {
  "seo.title": "UNKNOWN",
  "seo.meta-description": "UNKNOWN",
  "seo.canonical": "UNKNOWN",
  "seo.indexable": "UNKNOWN",
  "seo.crawlable": "UNKNOWN",
  "seo.robots-txt": "UNKNOWN",
  "seo.sitemap-present": "UNKNOWN",
  "seo.internal-links": "UNKNOWN",
  "security.hsts": "UNKNOWN",
  "security.content-security-policy": "UNKNOWN",
  "security.frame-ancestors": "UNKNOWN",
  "security.content-type-options": "UNKNOWN",
  "security.referrer-policy": "UNKNOWN",
  "security.permissions-policy": "UNKNOWN",
  "metadata.open-graph": "UNKNOWN",
  "metadata.og-image": "UNKNOWN",
  "metadata.twitter-card": "UNKNOWN",
  "metadata.favicon": "UNKNOWN",
  "aeo.json-ld-present": "UNKNOWN",
  "aeo.entity-identity": "UNKNOWN",
  "aeo.llms-txt": "UNKNOWN",
  "aeo.robots-ai-crawlers": "UNKNOWN",
  "analytics.analytics-installed": "UNKNOWN",
  "a11y.image-alt": "UNKNOWN",
  "a11y.form-labels": "UNKNOWN",
  "a11y.keyboard-navigation": "UNKNOWN",
  "mobile.viewport-meta": "UNKNOWN",
  "cro.primary-cta": "UNKNOWN",
  "trust.privacy-policy-link": "UNKNOWN",
  "trust.terms-link": "UNKNOWN",
  "trust.not-found-status": "UNKNOWN",
  "performance.ttfb": "UNKNOWN",
  "performance.psi-lab-lcp": "UNKNOWN",
  "stack.builder-fingerprint": "UNKNOWN",
};

/* -------------------------------------------------------------------------- */
/* The scans                                                                   */
/* -------------------------------------------------------------------------- */

export const DEMO_SCANS: readonly DemoScan[] = [
  assemble({
    seedKey: SAMPLE_REPORT_SEED_KEY,
    site: LOVABLE_SITE,
    outcomes: LOVABLE_OUTCOMES,
    createdAt: "2026-08-20T09:00:00.000Z",
    contactEmail: "founder@getluma.example",
  }),
  assemble({
    seedKey: BADGE_SCAN_SEED_KEY,
    site: BADGE_SITE,
    outcomes: BADGE_OUTCOMES,
    createdAt: "2026-08-21T14:10:00.000Z",
    verificationToken: demoToken(`verify:${BADGE_SCAN_SEED_KEY}`),
    contactEmail: "ops@shipfast.example",
  }),
  assemble({
    seedKey: "scan:blocked-noindex",
    site: BLOCKED_SITE,
    outcomes: BLOCKED_OUTCOMES,
    createdAt: "2026-08-22T08:30:00.000Z",
  }),
  assemble({
    seedKey: "scan:low-coverage-spa",
    site: SPA_SITE,
    outcomes: SPA_OUTCOMES,
    createdAt: "2026-08-22T10:05:00.000Z",
  }),
  assemble({
    seedKey: "scan:provisional-coverage",
    site: { ...GROWTH_SITE, host: "halfbuilt.example", title: "Halfbuilt" },
    outcomes: PROVISIONAL_OUTCOMES,
    createdAt: "2026-08-22T16:45:00.000Z",
  }),
  assemble({
    seedKey: COMPARE_BEFORE_SEED_KEY,
    site: GROWTH_SITE,
    outcomes: HISTORY_BEFORE_OUTCOMES,
    createdAt: "2026-08-04T09:15:00.000Z",
    source: "monitor",
  }),
  assemble({
    seedKey: COMPARE_AFTER_SEED_KEY,
    site: GROWTH_SITE,
    outcomes: HISTORY_AFTER_OUTCOMES,
    createdAt: "2026-08-23T09:15:00.000Z",
    source: "monitor",
  }),
  assemble({
    seedKey: COMPARE_INCOMPATIBLE_SEED_KEY,
    site: GROWTH_SITE,
    outcomes: HISTORY_BEFORE_OUTCOMES,
    createdAt: "2026-06-01T09:15:00.000Z",
    rulesetHash: DEMO_LEGACY_RULESET_HASH,
    source: "monitor",
  }),
  assemble({
    seedKey: "scan:extended-psi",
    site: PSI_SITE,
    outcomes: PSI_OUTCOMES,
    profile: "extended-psi",
    createdAt: "2026-08-23T12:00:00.000Z",
  }),
  assemble({
    seedKey: "scan:webflow-studio",
    site: WEBFLOW_SITE,
    outcomes: WEBFLOW_OUTCOMES,
    createdAt: "2026-08-23T15:20:00.000Z",
    source: "lead",
  }),
  assemble({
    seedKey: "scan:framer-portfolio",
    site: FRAMER_SITE,
    outcomes: FRAMER_OUTCOMES,
    createdAt: "2026-08-24T08:40:00.000Z",
    source: "lead",
  }),
  assemble({
    seedKey: "scan:api-source",
    site: { ...BADGE_SITE, host: "api-customer.example", title: "API customer" },
    outcomes: BADGE_OUTCOMES,
    createdAt: "2026-08-24T09:55:00.000Z",
    source: "api",
  }),
  assemble({
    seedKey: "scan:insufficient-evidence",
    site: BOT_PROTECTED_SITE,
    outcomes: INSUFFICIENT_OUTCOMES,
    createdAt: "2026-08-24T18:05:00.000Z",
    source: "public",
  }),
  assemble({
    seedKey: "scan:running-now",
    site: { ...GROWTH_SITE, host: "inflight.example", title: "Inflight" },
    outcomes: {},
    status: "running",
    createdAt: "2026-08-25T10:30:00.000Z",
    finishedAt: null,
    source: "public",
  }),
  assemble({
    seedKey: "scan:failed-dns",
    site: UNREACHABLE_SITE,
    outcomes: {},
    status: "failed",
    createdAt: "2026-08-25T09:12:00.000Z",
    failAt: "capture_root",
    errorClass: "DNS",
    error: "The hostname did not resolve to any public address.",
    source: "public",
  }),
];

export const DEMO_SCAN_BY_SEED_KEY: ReadonlyMap<string, DemoScan> = new Map(
  DEMO_SCANS.map((scan) => [scan.seedKey, scan]),
);

export const DEMO_RULESET = {
  id: RULESET_ID,
  semver: RULESET_SEMVER,
  evidenceSchema: EVIDENCE_SCHEMA,
  scannerBuildSha: DEMO_SCANNER_BUILD_SHA,
} as const;
