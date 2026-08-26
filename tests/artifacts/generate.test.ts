// tests/artifacts/generate.test.ts — the fix-kit generator.
//
// Fixtures only: every input here is a deterministic demo snapshot. No network,
// no clock, no randomness.

import { describe, expect, it } from "vitest";

import { CSP_HEADER_NAME, generateArtifacts, parseJsonLdBlocks } from "@/lib/artifacts";
import { buildDemoCheckResults } from "@/lib/demo/checks";
import { DEMO_SCANS, DEMO_SCAN_BY_SEED_KEY } from "@/lib/demo/scans";
import { buildDemoSnapshot, type DemoSiteSpec } from "@/lib/demo/snapshot";

import { parseXml } from "./xml";

const JOB = {
  jobId: "00000000-0000-5000-8000-000000000001",
  profile: "core" as const,
  createdAt: "2026-08-20T09:00:00.000Z",
  startedAt: "2026-08-20T09:00:01.000Z",
};

const BARE_SITE: DemoSiteSpec = {
  host: "fixture.example",
  title: "Fixture — a deterministic test site",
  description: null,
  ogImage: null,
  h1: "A deterministic test site",
  headings: [
    { level: 2, text: "How does this work?" },
    { level: 2, text: "What does it cost?" },
    { level: 2, text: "Pricing" },
  ],
  scripts: ["https://cdn.example-analytics.test/a.js"],
  stylesheets: [],
  jsonLdTypes: [],
  hasForm: true,
  pricingCopy: true,
  pages: [
    { path: "/pricing", title: "Pricing" },
    { path: "/docs/getting-started", title: "Getting started" },
  ],
  robots: null,
  sitemap: null,
  llms: null,
  trust404Status: 200,
};

const EXISTING_FILES_SITE: DemoSiteSpec = {
  ...BARE_SITE,
  robots: { status: 200, body: "User-agent: *\nDisallow: /admin\n" },
  sitemap: {
    status: 200,
    body: '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://fixture.example/</loc></url></urlset>',
  },
  llms: { status: 200, body: "# Fixture\n" },
};

const EVERYTHING_FAILS = {
  "seo.robots-txt": "FAIL",
  "seo.sitemap-present": "FAIL",
  "aeo.llms-txt": "FAIL",
  "aeo.json-ld-present": "FAIL",
  "seo.meta-description": "FAIL",
  "seo.canonical": "FAIL",
  "metadata.open-graph": "FAIL",
  "metadata.og-image": "FAIL",
  "metadata.twitter-card": "FAIL",
  "metadata.favicon": "FAIL",
  "security.hsts": "FAIL",
  "security.content-security-policy": "FAIL",
  "security.frame-ancestors": "FAIL",
  "security.content-type-options": "FAIL",
  "security.referrer-policy": "FAIL",
  "security.permissions-policy": "FAIL",
  "trust.not-found-status": "FAIL",
  "analytics.analytics-installed": "FAIL",
  "trust.privacy-policy-link": "FAIL",
  "trust.terms-link": "FAIL",
  "aeo.robots-ai-crawlers": "FAIL",
} as const;

function generateFor(site: DemoSiteSpec, outcomes: Record<string, string>, token?: string) {
  const snapshot = buildDemoSnapshot(site, JOB);
  const results = buildDemoCheckResults(outcomes as never);
  return generateArtifacts(snapshot, results, { verificationToken: token ?? null });
}

describe("generateArtifacts", () => {
  const artifacts = generateFor(BARE_SITE, EVERYTHING_FAILS);
  const byKind = (kind: string) => artifacts.filter((artifact) => artifact.kind === kind);
  const byFilename = (filename: string) => artifacts.find((artifact) => artifact.filename === filename);

  it("generates nothing at all when every check passed", () => {
    expect(generateFor(BARE_SITE, {})).toEqual([]);
  });

  it("generates no robots.txt when only unrelated checks failed", () => {
    const only404 = generateFor(BARE_SITE, { "trust.not-found-status": "FAIL" });
    expect(only404.map((artifact) => artifact.kind)).toEqual(["not-found-page"]);
  });

  it("generates no sitemap when the sitemap check passed", () => {
    const withSitemapPassing = generateFor(BARE_SITE, {
      ...EVERYTHING_FAILS,
      "seo.sitemap-present": "PASS",
    });
    expect(withSitemapPassing.some((artifact) => artifact.kind === "sitemap")).toBe(false);
  });

  it("never generates an artifact for an UNKNOWN finding", () => {
    const unknowns = Object.fromEntries(
      Object.keys(EVERYTHING_FAILS).map((checkId) => [checkId, "UNKNOWN"]),
    );
    expect(generateFor(BARE_SITE, unknowns)).toEqual([]);
  });

  it("is deterministic: identical input produces byte-identical output", () => {
    const first = generateFor(BARE_SITE, EVERYTHING_FAILS);
    const second = generateFor(BARE_SITE, EVERYTHING_FAILS);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it("gives every artifact a real precheck, apply, verify and rollback", () => {
    for (const artifact of artifacts) {
      for (const field of ["precheck", "apply", "verify", "rollback"] as const) {
        expect(artifact[field].length, `${artifact.filename}.${field}`).toBeGreaterThan(40);
        expect(artifact[field].toLowerCase()).not.toContain("todo");
      }
      // VERIFY must describe something observable, not "make sure it works".
      expect(artifact.verify).toMatch(/curl|open|fetch|inspect|console|validator|search console|paste|run |confirm/iu);
    }
  });

  it("gives every artifact a unique filename", () => {
    const names = artifacts.map((artifact) => artifact.filename);
    expect(new Set(names).size).toBe(names.length);
  });

  it("produces XML that parses", () => {
    const sitemap = byFilename("sitemap.xml");
    expect(sitemap).toBeDefined();
    expect(parseXml(sitemap?.content ?? "")).toBe("urlset");
  });

  it("escapes XML entities rather than emitting a bare ampersand", () => {
    const site: DemoSiteSpec = {
      ...BARE_SITE,
      pages: [{ path: "/search?q=a&b=1", title: "Search" }],
    };
    const sitemap = generateFor(site, EVERYTHING_FAILS).find(
      (artifact) => artifact.filename === "sitemap.xml",
    );
    expect(sitemap?.content).toContain("&amp;");
    expect(parseXml(sitemap?.content ?? "")).toBe("urlset");
  });

  it("produces JSON-LD that parses, with the @type it claims", () => {
    const blocks = byKind("json-ld");
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    const types: string[] = [];
    for (const block of blocks) {
      const parsed = parseJsonLdBlocks(block.content);
      expect(parsed.length).toBe(1);
      const payload = parsed[0] as Record<string, unknown>;
      expect(payload["@context"]).toBe("https://schema.org");
      types.push(String(payload["@type"]));
    }
    expect(types).toContain("Organization");
    expect(types).toContain("WebSite");
  });

  it("only generates a Product block when the page shows pricing language", () => {
    const withPricing = generateFor(BARE_SITE, EVERYTHING_FAILS);
    expect(withPricing.some((artifact) => artifact.filename.includes("product"))).toBe(true);

    const withoutPricing = generateFor(
      { ...BARE_SITE, pricingCopy: false, headings: [{ level: 2, text: "About" }], pages: [] },
      EVERYTHING_FAILS,
    );
    expect(withoutPricing.some((artifact) => artifact.filename.includes("product"))).toBe(false);
  });

  it("only generates an FAQ block when the page has question headings", () => {
    expect(byFilename("structured-data/faq.jsonld.html")).toBeDefined();
    const noQuestions = generateFor(
      { ...BARE_SITE, headings: [{ level: 2, text: "Pricing" }] },
      EVERYTHING_FAILS,
    );
    expect(noQuestions.some((artifact) => artifact.filename.includes("faq"))).toBe(false);
  });

  it("produces a vercel.json snippet that is valid JSON with a headers array", () => {
    const vercel = byFilename("headers/vercel.json");
    expect(vercel).toBeDefined();
    const parsed = JSON.parse(vercel?.content ?? "") as { headers: { headers: { key: string }[] }[] };
    expect(Array.isArray(parsed.headers)).toBe(true);
    expect(parsed.headers[0]?.headers.length).toBeGreaterThan(0);
  });

  it("produces a netlify.toml snippet whose keys are all quoted values", () => {
    const netlify = byFilename("headers/netlify.toml");
    expect(netlify).toBeDefined();
    const lines = (netlify?.content ?? "").split("\n").filter((line) => line.includes(" = "));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.trim()).toMatch(/^[A-Za-z-]+ = ".*"$/u);
    }
  });

  it("only ever emits a report-only CSP", () => {
    for (const scan of DEMO_SCANS) {
      for (const artifact of scan.artifacts) {
        const hasCsp = /content-security-policy/iu.test(artifact.content);
        if (!hasCsp) continue;
        expect(artifact.content).toContain(CSP_HEADER_NAME);
        // The enforcing header name must never appear on its own.
        const withoutReportOnly = artifact.content.split(CSP_HEADER_NAME).join("");
        expect(withoutReportOnly).not.toMatch(/content-security-policy(?!-report-only)/iu);
      }
    }
  });

  it("says in the notes that report-only observes but does not protect", () => {
    const vercel = byFilename("headers/vercel.json");
    const notes = (vercel?.notes ?? "").toLowerCase();
    expect(notes).toContain("report-only");
    expect(notes).toMatch(/does not block|protect/u);
    for (const thing of ["analytics", "font", "supabase", "stripe", "inline"]) {
      expect(notes, `notes should warn about ${thing}`).toContain(thing);
    }
  });

  it("emits merge plans instead of replacements when the files already exist", () => {
    const merged = generateFor(EXISTING_FILES_SITE, EVERYTHING_FAILS);
    const names = merged.map((artifact) => artifact.filename);

    expect(names).not.toContain("robots.txt");
    expect(names).not.toContain("sitemap.xml");
    expect(names).not.toContain("llms.txt");
    expect(names).toContain("merge-plans/robots.txt.md");
    expect(names).toContain("merge-plans/sitemap.xml.md");
    expect(names).toContain("merge-plans/llms.txt.md");

    for (const plan of merged.filter((artifact) => artifact.filename.startsWith("merge-plans/"))) {
      expect(plan.notes ?? "").toContain("CONFLICT");
    }
  });

  it("warns that a vercel.json may already exist, because a scan cannot see one", () => {
    const vercel = byFilename("headers/vercel.json");
    expect(vercel?.precheck).toContain("vercel.json");
    expect(vercel?.notes ?? "").toContain("CONFLICT WARNING");
  });

  it("never claims an artifact has been applied", () => {
    for (const scan of DEMO_SCANS) {
      for (const artifact of scan.artifacts) {
        const blob = `${artifact.notes ?? ""} ${artifact.apply} ${artifact.verify}`.toLowerCase();
        expect(blob).not.toMatch(/we have applied|we applied|已|has been applied to your site/u);
      }
    }
  });

  it("generates the verification file only when a token was actually minted", () => {
    const without = generateFor(BARE_SITE, EVERYTHING_FAILS);
    expect(without.some((artifact) => artifact.kind === "domain-verification")).toBe(false);

    const withToken = generateFor(BARE_SITE, EVERYTHING_FAILS, "tok_demo_verify_1234");
    const file = withToken.find((artifact) => artifact.kind === "domain-verification");
    expect(file?.filename).toBe(".well-known/preflight-verification");
    expect(file?.content).toBe("tok_demo_verify_1234\n");
  });

  it("does not ask a blocked site to prove domain control", () => {
    const blocked = generateFor(
      BARE_SITE,
      { ...EVERYTHING_FAILS, "seo.indexable": "FAIL" },
      "tok_demo_verify_1234",
    );
    expect(blocked.some((artifact) => artifact.kind === "domain-verification")).toBe(false);
  });

  it("does not write a sitemap when it observed no URLs to put in one", () => {
    const empty = generateFor({ ...BARE_SITE, pages: [] }, EVERYTHING_FAILS);
    const sitemap = empty.find((artifact) => artifact.kind === "sitemap");
    expect(sitemap?.content).toContain("<loc>https://fixture.example/</loc>");
  });

  it("marks every artifact additive except a plan that removes a line", () => {
    for (const artifact of artifacts) {
      expect(artifact.additive, artifact.filename).toBe(true);
    }
    const blocking = generateFor(
      { ...EXISTING_FILES_SITE, robots: { status: 200, body: "User-agent: *\nDisallow: /\n" } },
      { ...EVERYTHING_FAILS, "seo.crawlable": "FAIL" },
    );
    const plan = blocking.find((artifact) => artifact.filename === "merge-plans/robots.txt.md");
    expect(plan?.additive).toBe(false);
    expect(plan?.content).toContain("-Disallow: /");
  });

  it("names the checks that caused each artifact", () => {
    for (const artifact of artifacts) {
      expect(artifact.notes ?? "").not.toBe("");
    }
    expect(byFilename("robots.txt")?.notes ?? "").toContain("seo.robots-txt");
  });

  it("produces the seeded sample report's kit from the real generator", () => {
    const sample = DEMO_SCAN_BY_SEED_KEY.get("scan:sample-report");
    expect(sample).toBeDefined();
    const regenerated = generateArtifacts(sample?.snapshot ?? ({} as never), sample?.results ?? []);
    expect(JSON.stringify(regenerated)).toBe(JSON.stringify(sample?.artifacts));
  });
});
