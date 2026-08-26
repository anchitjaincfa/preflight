// tests/collectors/discovery.test.ts
import { describe, expect, it } from "vitest";

// A1's real `parseRobots` is used here on purpose: this suite is also the test
// of the A1 -> A2 seam. It is still deterministic — pure text in, data out.

import { collectRoot } from "@/lib/collectors/capture-root";
import { collectDiscovery, parseSitemap } from "@/lib/collectors/fetch-discovery";
import { collectPolicies, parseRobotsTxt } from "@/lib/collectors/fetch-policies";
import { isAllowed, parseRobots } from "@/lib/fetcher";
import { makeCtx, makeFakeFetcher } from "./fake-fetcher";
import type { Fixture } from "./fake-fetcher";

const ROOT_HTML = `<!doctype html><html lang="en"><head><title>Acme</title></head>
<body><main><h1>Acme</h1><p>${"Dependable widgets, shipped weekly, for teams. ".repeat(12)}</p>
<a href="/pricing">Pricing</a><a href="/about">About</a></main></body></html>`;

const ROBOTS_WITH_SITEMAP = [
  "User-agent: *",
  "Disallow: /admin",
  "Sitemap: https://example.test/custom-sitemap.xml",
  "",
].join("\n");

const SITEMAP_INDEX = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://example.test/sitemap-a.xml</loc></sitemap>
  <sitemap><loc>https://example.test/sitemap-b.xml</loc></sitemap>
</sitemapindex>`;

function urlset(paths: readonly string[]): string {
  const entries = paths
    .map((p) => `<url><loc>https://example.test${p}</loc></url>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</urlset>`;
}

async function priorParts(routes: Readonly<Record<string, Fixture>>) {
  const fetcher = makeFakeFetcher(routes);
  const rootPart = await collectRoot(
    makeCtx({
      stepKey: "capture_root",
      fetcher,
      budget: { requests: 6, decodedBytes: 2 * 1024 * 1024 },
    }),
  );
  const policiesPart = await collectPolicies(
    makeCtx({
      stepKey: "fetch_policies",
      fetcher,
      prior: [rootPart],
      budget: { requests: 2, decodedBytes: 256 * 1024 },
    }),
  );
  return { fetcher, prior: [rootPart, policiesPart] };
}

describe("parseSitemap", () => {
  it("reads a urlset", () => {
    const parsed = parseSitemap(urlset(["/a", "/b"]), "https://example.test/sitemap.xml", true);
    expect(parsed.kind).toBe("urlset");
    expect(parsed.locs).toEqual(["https://example.test/a", "https://example.test/b"]);
    expect(parsed.truncated).toBe(false);
  });

  it("reads a sitemap index without treating children as page urls", () => {
    const parsed = parseSitemap(SITEMAP_INDEX, "https://example.test/sitemap.xml", true);
    expect(parsed.kind).toBe("sitemapindex");
    expect(parsed.locs).toEqual([]);
    expect(parsed.children).toEqual([
      "https://example.test/sitemap-a.xml",
      "https://example.test/sitemap-b.xml",
    ]);
  });

  it("caps at 5000 urls and reports truncation", () => {
    const many = Array.from({ length: 5_050 }, (_, i) => `/p/${i}`);
    const parsed = parseSitemap(urlset(many), "https://example.test/sitemap.xml", true);
    expect(parsed.locs).toHaveLength(5_000);
    expect(parsed.truncated).toBe(true);
  });

  it("reads the plain-text sitemap variant", () => {
    const parsed = parseSitemap(
      "https://example.test/a\nhttps://example.test/b\n",
      "https://example.test/sitemap.txt",
      true,
    );
    expect(parsed.kind).toBe("text");
    expect(parsed.locs).toHaveLength(2);
  });
});

describe("parseRobotsTxt", () => {
  it("extracts sitemap directives and grouped rules", () => {
    const parsed = parseRobotsTxt(ROBOTS_WITH_SITEMAP, true) as unknown as {
      value: { sitemaps: string[]; groups: { disallow: string[] }[] };
    };
    expect(parsed.value.sitemaps).toEqual(["https://example.test/custom-sitemap.xml"]);
    expect(parsed.value.groups[0]?.disallow).toEqual(["/admin"]);
  });

  it("records what a user-agent precedence decision needs, without deciding it", () => {
    const robots = [
      "User-agent: *",
      "Disallow: /admin",
      "",
      "User-agent: GPTBot",
      "Disallow: /",
      "",
      "User-agent: PreflightBot",
      "Allow: /",
      "Crawl-delay: 2",
    ].join("\n");

    const parsed = parseRobotsTxt(robots, true) as unknown as {
      value: {
        groups: readonly {
          userAgents: readonly string[];
          allow: readonly string[];
          disallow: readonly string[];
          crawlDelay: number | null;
        }[];
      };
    };

    // Groups stay separate: a UA-specific rule is never folded into the
    // wildcard group, which is exactly what ROBOTS-002/003 need to reason about.
    const byAgent = new Map(
      parsed.value.groups.map((group) => [group.userAgents.join(","), group]),
    );
    expect(byAgent.get("*")?.disallow).toEqual(["/admin"]);
    expect(byAgent.get("gptbot")?.disallow).toEqual(["/"]);
    expect(byAgent.get("preflightbot")?.crawlDelay).toBe(2);

    // And A1's parser — the single implementation of "may we crawl this" —
    // resolves precedence over the same file the same way.
    expect(isAllowed(parseRobots(robots), "/", "GPTBot")).toBe(false);
    expect(isAllowed(parseRobots(robots), "/", "PreflightBot")).toBe(true);
    expect(isAllowed(parseRobots(robots), "/admin", "SomeOtherBot")).toBe(false);
  });

  it("keeps a 404 distinct from an empty file", () => {
    const missing = parseRobotsTxt("", false) as unknown as {
      value: { exists: boolean };
    };
    expect(missing.value.exists).toBe(false);
  });
});

describe("collectDiscovery", () => {
  it("prefers the sitemap declared in robots.txt over /sitemap.xml", async () => {
    const routes: Record<string, Fixture> = {
      "https://example.test/": { body: ROOT_HTML },
      "https://example.test/robots.txt": {
        body: ROBOTS_WITH_SITEMAP,
        contentType: "text/plain",
      },
      "https://example.test/custom-sitemap.xml": {
        body: urlset(["/pricing", "/about", "/blog"]),
        contentType: "application/xml",
      },
      "https://example.test/sitemap.xml": {
        body: urlset(["/should-not-be-used"]),
        contentType: "application/xml",
      },
      "https://example.test/llms.txt": { status: 404, body: "nope", contentType: "text/plain" },
    };
    const { fetcher, prior } = await priorParts(routes);
    const part = await collectDiscovery(
      makeCtx({
        stepKey: "fetch_discovery",
        fetcher,
        prior,
        budget: { requests: 5, decodedBytes: 1024 * 1024 },
      }),
    );

    const requested = fetcher.calls.map((c) => c.url);
    expect(requested).toContain("https://example.test/custom-sitemap.xml");
    expect(requested).not.toContain("https://example.test/sitemap.xml");

    const sitemap = part.resources.find((r) => r.slot === "sitemap");
    const parsed = sitemap?.observation.parsed as unknown as {
      urls: string[];
      source: string;
    };
    expect(parsed.source).toBe("https://example.test/custom-sitemap.xml");
    expect(parsed.urls).toHaveLength(3);

    // Sitemap order is the site's own ranking, so it leads the inventory.
    expect(part.inventory?.internalUrls[0]).toMatchObject({
      url: "https://example.test/pricing",
      source: "sitemap",
      rank: 0,
    });
  });

  it("follows a sitemap index and merges its children", async () => {
    const routes: Record<string, Fixture> = {
      "https://example.test/": { body: ROOT_HTML },
      "https://example.test/robots.txt": { status: 404, body: "", contentType: "text/plain" },
      "https://example.test/sitemap.xml": {
        body: SITEMAP_INDEX,
        contentType: "application/xml",
      },
      "https://example.test/sitemap-a.xml": {
        body: urlset(["/a1", "/a2"]),
        contentType: "application/xml",
      },
      "https://example.test/sitemap-b.xml": {
        body: urlset(["/b1"]),
        contentType: "application/xml",
      },
      "https://example.test/llms.txt": { status: 404, body: "", contentType: "text/plain" },
    };
    const { fetcher, prior } = await priorParts(routes);
    const part = await collectDiscovery(
      makeCtx({
        stepKey: "fetch_discovery",
        fetcher,
        prior,
        budget: { requests: 5, decodedBytes: 1024 * 1024 },
      }),
    );

    const parsed = part.resources.find((r) => r.slot === "sitemap")?.observation
      .parsed as unknown as {
      kind: string;
      urls: string[];
      childSitemapsFetched: string[];
    };
    expect(parsed.kind).toBe("sitemapindex");
    expect(parsed.childSitemapsFetched).toHaveLength(2);
    expect(parsed.urls).toEqual([
      "https://example.test/a1",
      "https://example.test/a2",
      "https://example.test/b1",
    ]);
  });

  it("records a 404 llms.txt as observed-and-absent, not as a failure", async () => {
    const routes: Record<string, Fixture> = {
      "https://example.test/": { body: ROOT_HTML },
      "https://example.test/robots.txt": { status: 404, body: "", contentType: "text/plain" },
      "https://example.test/sitemap.xml": { status: 404, body: "", contentType: "text/plain" },
      "https://example.test/llms.txt": { status: 404, body: "", contentType: "text/plain" },
    };
    const { fetcher, prior } = await priorParts(routes);
    const part = await collectDiscovery(
      makeCtx({
        stepKey: "fetch_discovery",
        fetcher,
        prior,
        budget: { requests: 5, decodedBytes: 1024 * 1024 },
      }),
    );
    const llms = part.resources.find((r) => r.slot === "llms");
    expect(llms?.observation.exists).toBe(false);
    expect(
      part.capabilities.find((c) => c.capability === "llms")?.status.state,
    ).toBe("AVAILABLE");
  });

  it("marks manifest NOT_APPLICABLE when the document declares none", async () => {
    const routes: Record<string, Fixture> = {
      "https://example.test/": { body: ROOT_HTML },
      "https://example.test/robots.txt": { status: 404, body: "", contentType: "text/plain" },
      "https://example.test/sitemap.xml": { status: 404, body: "", contentType: "text/plain" },
      "https://example.test/llms.txt": { status: 404, body: "", contentType: "text/plain" },
    };
    const { fetcher, prior } = await priorParts(routes);
    const part = await collectDiscovery(
      makeCtx({
        stepKey: "fetch_discovery",
        fetcher,
        prior,
        budget: { requests: 5, decodedBytes: 1024 * 1024 },
      }),
    );
    expect(
      part.capabilities.find((c) => c.capability === "manifest")?.status.state,
    ).toBe("NOT_APPLICABLE");
    expect(fetcher.calls.map((c) => c.url)).not.toContain(
      "https://example.test/manifest.json",
    );
  });
});
