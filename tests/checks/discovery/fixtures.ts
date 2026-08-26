// tests/checks/discovery/fixtures.ts
// Deterministic snapshot fixtures for the discovery check group.
// COMMANDMENT 19: fixtures only. No network, no real clock, no randomness —
// every timestamp and hash below is a fixed literal.

import type {
  Anchor,
  AssetObservation,
  Capability,
  CapabilityStatus,
  DomFacts,
  Excerpt,
  HeaderBag,
  HttpObservation,
  JsonValue,
  LinkFact,
  LinkProbeObservation,
  MetaFact,
  PageObservation,
  ResourceObservation,
  SamplingMetadata,
  ScanSnapshot,
} from "@/contracts/scanner";

const FIXED_TIME = "2026-08-26T10:00:00.000Z";
const FIXED_SHA = "0".repeat(64);

export const ORIGIN = "https://example.com";

export function excerpt(text: string): Excerpt {
  return { text, truncated: false, sourceSha256: FIXED_SHA };
}

/**
 * The collector writes the containing region into `locator` as a `head > ` /
 * `body > ` prefix, which is what lets a check say "present but outside <head>".
 */
export function anchor(jsonPointer: string, locator: string | null = null, markup?: string): Anchor {
  return {
    observationId: "obs-root",
    jsonPointer,
    locator,
    excerpt: markup === undefined ? null : excerpt(markup),
  };
}

export function meta(
  key: string,
  content: string | null,
  attribute: MetaFact["attribute"] = "name",
  region: "head" | "body" = "head",
): MetaFact {
  return {
    attribute,
    key,
    content,
    anchor: anchor("/root/dom/metas/0", `${region} > meta[${attribute}="${key}"]`),
  };
}

export function link(overrides: Partial<LinkFact> = {}): LinkFact {
  return {
    hrefRaw: "/",
    hrefResolved: `${ORIGIN}/`,
    text: "Home",
    rel: [],
    hreflang: null,
    target: null,
    kind: "internal",
    anchor: anchor("/root/dom/links/0", "body > a"),
    ...overrides,
  };
}

/** `<link>` elements share `dom.links` with `<a>` anchors: empty text, rel set. */
export function relLink(rel: readonly string[], href: string): LinkFact {
  return link({
    hrefRaw: href,
    hrefResolved: href.startsWith("http") ? href : `${ORIGIN}${href}`,
    text: "",
    rel: [...rel],
    kind: "internal",
    anchor: anchor("/root/dom/links/1", `head > link[rel="${rel.join(" ")}"]`),
  });
}

export function jsonLd(parsed: JsonValue | null, types: readonly string[], parseError: string | null = null) {
  return {
    rawSha256: FIXED_SHA,
    parsed,
    parseError,
    types: [...types],
    anchor: anchor("/root/dom/jsonLd/0", 'head > script[type="application/ld+json"]'),
  };
}

export function makeDom(overrides: Partial<DomFacts> = {}): DomFacts {
  return {
    parser: "parse5",
    documentKind: "contentful_html",
    classificationReasons: ["doc:text_content_chars=1200"],
    htmlLang: { value: "en", anchor: anchor("/root/dom/htmlLang", "html[lang]", '<html lang="en">') },
    titles: [{ value: "Acme — invoicing for freelancers", anchor: anchor("/root/dom/titles/0", "head > title") }],
    metas: [
      meta("viewport", "width=device-width, initial-scale=1"),
      meta("description", "Acme sends invoices and chases them, so freelancers get paid on time."),
      meta("og:title", "Acme — invoicing for freelancers", "property"),
      meta("og:description", "Send an invoice in thirty seconds.", "property"),
      meta("og:type", "website", "property"),
      meta("og:image", `${ORIGIN}/og.png`, "property"),
      meta("og:image:width", "1200", "property"),
      meta("og:image:height", "630", "property"),
      meta("og:url", `${ORIGIN}/`, "property"),
      meta("og:site_name", "Acme", "property"),
      meta("twitter:card", "summary_large_image"),
    ],
    headings: [
      { level: 1, text: "Invoicing for freelancers", anchor: anchor("/root/dom/headings/0", "body > h1") },
      { level: 2, text: "How it works", anchor: anchor("/root/dom/headings/1", "body > h2") },
    ],
    links: [
      link(),
      link({ hrefRaw: "/pricing", hrefResolved: `${ORIGIN}/pricing`, text: "Pricing" }),
      relLink(["canonical"], `${ORIGIN}/`),
      relLink(["icon"], "/favicon.ico"),
      relLink(["apple-touch-icon"], "/apple-touch-icon.png"),
    ],
    images: [],
    scripts: [
      {
        src: "https://plausible.io/js/script.js",
        type: null,
        async: false,
        defer: true,
        inlineSha256: null,
        anchor: anchor("/root/dom/scripts/0", "head > script:nth-of-type(1)"),
      },
    ],
    stylesheets: [],
    forms: [],
    landmarks: { main: 1, nav: 1, header: 1, footer: 1, section: 3, article: 0 },
    ids: [],
    duplicateIds: [],
    jsonLd: [
      jsonLd(
        { "@context": "https://schema.org", "@type": "Organization", name: "Acme", url: `${ORIGIN}/` },
        ["Organization"],
      ),
    ],
    text: { textContentChars: 1200, wordCount: 210, excerpt: excerpt("Invoicing for freelancers.") },
    capsApplied: { links: false, images: false, scripts: false, forms: false, jsonLd: false },
    ...overrides,
  };
}

export function makeHttp(overrides: Partial<HttpObservation> = {}): HttpObservation {
  const headers: HeaderBag = { "content-type": ["text/html; charset=utf-8"] };
  return {
    id: "obs-root",
    requestedUrl: `${ORIGIN}/`,
    finalUrl: `${ORIGIN}/`,
    method: "GET",
    status: 200,
    headers,
    remoteAddress: "203.0.113.10",
    contentType: "text/html",
    contentEncoding: "gzip",
    wireBytes: 4096,
    decodedBytes: 12288,
    bodySha256: FIXED_SHA,
    truncated: false,
    redirects: [],
    timingMs: { dns: 12, connect: 20, tls: 30, ttfb: 180, total: 240 },
    observedAt: FIXED_TIME,
    ...overrides,
  };
}

export function makePage(overrides: Partial<PageObservation> = {}): PageObservation {
  return {
    id: "obs-root",
    role: "root",
    sampleId: null,
    http: makeHttp(),
    dom: makeDom(),
    ...overrides,
  };
}

export function makeSamplePage(options: {
  readonly id: string;
  readonly url: string;
  readonly status?: number;
  readonly finalUrl?: string;
  readonly title?: string;
  readonly description?: string;
  readonly canonical?: string | null;
  readonly robotsMeta?: string | null;
  readonly headers?: HeaderBag;
  readonly dom?: DomFacts | null;
}): PageObservation {
  const metas: MetaFact[] = [];
  if (options.description !== undefined) metas.push(meta("description", options.description));
  if (options.robotsMeta !== undefined && options.robotsMeta !== null) {
    metas.push(meta("robots", options.robotsMeta));
  }
  const links: LinkFact[] = [];
  if (options.canonical !== undefined && options.canonical !== null) {
    links.push(relLink(["canonical"], options.canonical));
  }

  const dom =
    options.dom === null
      ? null
      : (options.dom ??
        makeDom({
          titles: [{ value: options.title ?? "Page", anchor: anchor("/samples/pages/0/dom/titles/0", "head > title") }],
          metas,
          links,
          jsonLd: [],
        }));

  return {
    id: options.id,
    role: "sample_page",
    sampleId: "smp-pages",
    http: makeHttp({
      id: options.id,
      requestedUrl: options.url,
      finalUrl: options.finalUrl ?? options.url,
      status: options.status ?? 200,
      ...(options.headers === undefined ? {} : { headers: options.headers }),
    }),
    dom,
  };
}

export function makeProbe(options: {
  readonly id: string;
  readonly targetUrl: string;
  readonly status?: number | null;
  readonly finalUrl?: string | null;
  readonly errorId?: string | null;
}): LinkProbeObservation {
  return {
    id: options.id,
    sampleId: "smp-links",
    sourceUrl: `${ORIGIN}/`,
    targetUrl: options.targetUrl,
    status: options.status === undefined ? 200 : options.status,
    finalUrl: options.finalUrl === undefined ? options.targetUrl : options.finalUrl,
    errorId: options.errorId ?? null,
  };
}

export function makeAsset(options: {
  readonly id?: string;
  readonly url: string;
  readonly status?: number;
  readonly contentType?: string | null;
  readonly errorId?: string | null;
}): AssetObservation {
  return {
    id: options.id ?? "obs-asset-1",
    sampleId: "smp-assets",
    url: options.url,
    kind: "image",
    http:
      options.errorId !== undefined && options.errorId !== null
        ? null
        : makeHttp({
            id: options.id ?? "obs-asset-1",
            requestedUrl: options.url,
            finalUrl: options.url,
            status: options.status ?? 200,
            contentType: options.contentType === undefined ? "image/png" : options.contentType,
            headers: { "content-type": [options.contentType ?? "image/png"], "content-length": ["48213"] },
          }),
    errorId: options.errorId ?? null,
  };
}

export function sampling(overrides: Partial<SamplingMetadata> & { readonly id: string; readonly unit: SamplingMetadata["unit"] }): SamplingMetadata {
  return {
    strategy: "ALL",
    seed: "job-1",
    populationKnown: true,
    populationTotal: 4,
    eligible: 4,
    selected: 4,
    attempted: 4,
    completed: 4,
    failed: 0,
    limit: 10,
    truncated: false,
    selectionNote: "all discovered items were selected",
    ...overrides,
  };
}

/* ------------------------------------------------------------------ *
 * Resources
 * ------------------------------------------------------------------ */

function resourceHttp(url: string, status: number, contentType: string | null): HttpObservation {
  return makeHttp({
    id: `obs-${url}`,
    requestedUrl: url,
    finalUrl: url,
    status,
    contentType,
    headers: contentType === null ? {} : { "content-type": [contentType] },
  });
}

export function makeResource(options: {
  readonly kind: ResourceObservation<JsonValue>["kind"];
  readonly url: string;
  readonly status?: number;
  readonly contentType?: string | null;
  readonly parsed?: JsonValue | null;
  readonly parseErrors?: readonly string[];
  readonly excerptText?: string;
}): ResourceObservation<JsonValue> {
  const status = options.status ?? 200;
  return {
    id: `obs-${options.kind}`,
    kind: options.kind,
    http: resourceHttp(options.url, status, options.contentType === undefined ? "text/plain" : options.contentType),
    exists: status >= 200 && status < 300,
    parsed: options.parsed ?? null,
    parseErrors: options.parseErrors ?? [],
    excerpt: options.excerptText === undefined ? null : excerpt(options.excerptText),
  };
}

/**
 * A robots.txt resource whose `parsed` value carries A1's own parse under
 * `providerParsed`, which is how the collector records it. We build that shape
 * from raw text here, in the same way the collector does, so the checks are
 * exercised through the same reader path they will use in production.
 */
export function robotsResource(text: string, status = 200): ResourceObservation<JsonValue> {
  const groups: { userAgents: string[]; allow: string[]; disallow: string[]; crawlDelay: number | null }[] = [];
  const providerGroups: { agents: string[]; rules: { type: string; path: string }[]; crawlDelay: number | null }[] = [];
  const sitemaps: string[] = [];
  let current: (typeof groups)[number] | null = null;
  let provider: (typeof providerGroups)[number] | null = null;
  let lastWasAgent = false;

  for (const rawLine of text.split("\n")) {
    const line = (rawLine.split("#", 1)[0] ?? "").trim();
    if (line === "") continue;
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === "user-agent") {
      if (current === null || !lastWasAgent) {
        current = { userAgents: [], allow: [], disallow: [], crawlDelay: null };
        provider = { agents: [], rules: [], crawlDelay: null };
        groups.push(current);
        providerGroups.push(provider);
      }
      current.userAgents.push(value.toLowerCase());
      provider?.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (field === "sitemap" && value !== "") {
      sitemaps.push(value);
      continue;
    }
    if (current === null || provider === null) continue;
    if (field === "allow") {
      current.allow.push(value);
      if (value !== "") provider.rules.push({ type: "allow", path: value });
    } else if (field === "disallow") {
      current.disallow.push(value);
      if (value !== "") provider.rules.push({ type: "disallow", path: value });
    } else if (field === "crawl-delay") {
      const parsedDelay = Number.parseFloat(value);
      if (Number.isFinite(parsedDelay)) {
        current.crawlDelay = parsedDelay;
        provider.crawlDelay = parsedDelay;
      }
    }
  }

  const parsed: JsonValue =
    status >= 200 && status < 300
      ? {
          exists: true,
          sitemaps: [...sitemaps].sort(),
          groups: groups as unknown as JsonValue,
          providerParsed: {
            groups: providerGroups as unknown as JsonValue,
            sitemaps: [...sitemaps],
            hasGroups: providerGroups.length > 0,
            unknownDirectives: [],
          },
        }
      : { exists: false, sitemaps: [], groups: [] };

  return makeResource({
    kind: "robots",
    url: `${ORIGIN}/robots.txt`,
    status,
    contentType: "text/plain",
    parsed,
    excerptText: text,
  });
}

export function sitemapResource(urls: readonly string[], overrides: Partial<{ status: number; kind: string; truncated: boolean; parseErrors: readonly string[] }> = {}) {
  return makeResource({
    kind: "sitemap",
    url: `${ORIGIN}/sitemap.xml`,
    status: overrides.status ?? 200,
    contentType: "application/xml",
    parseErrors: overrides.parseErrors ?? [],
    parsed: {
      exists: true,
      kind: overrides.kind ?? "urlset",
      source: `${ORIGIN}/sitemap.xml`,
      attempted: [`${ORIGIN}/sitemap.xml`],
      urlCount: urls.length,
      urls: [...urls],
      childSitemapCount: 0,
      childSitemaps: [],
      childSitemapsFetched: [],
      truncated: overrides.truncated ?? false,
      cap: 5000,
    },
  });
}

export function llmsResource(options: { readonly status?: number; readonly headings?: readonly string[]; readonly linkCount?: number } = {}) {
  const status = options.status ?? 200;
  return makeResource({
    kind: "llms",
    url: `${ORIGIN}/llms.txt`,
    status,
    contentType: "text/plain",
    parsed:
      status >= 200 && status < 300
        ? {
            exists: true,
            bytes: 420,
            headings: [...(options.headings ?? ["Acme", "Docs"])],
            headingCount: (options.headings ?? ["Acme", "Docs"]).length,
            linkCount: options.linkCount ?? 6,
            bulletCount: 6,
          }
        : { exists: false },
  });
}

export function manifestResource(manifest: JsonValue | null, status = 200) {
  return makeResource({
    kind: "manifest",
    url: `${ORIGIN}/manifest.webmanifest`,
    status,
    contentType: "application/manifest+json",
    parsed: status >= 200 && status < 300 ? { exists: true, manifest } : { exists: false },
    parseErrors: manifest === null && status < 300 ? ["manifest json parse failed: SyntaxError"] : [],
  });
}

/* ------------------------------------------------------------------ *
 * Capabilities
 * ------------------------------------------------------------------ */

export const ALL_CAPABILITIES: readonly Capability[] = [
  "target.normalized", "dns.public", "tls.observed", "http.root", "dom.raw",
  "html.meaningful", "dom.rendered", "robots", "sitemap", "llms", "manifest",
  "security_txt", "pages.sample", "assets.sample", "links.sample", "trust404",
  "psi", "llm",
];

const DEFAULT_UNAVAILABLE: readonly Capability[] = ["dom.rendered", "psi", "llm"];

export function makeCapabilities(
  overrides: Partial<Record<Capability, CapabilityStatus>> = {},
): Record<Capability, CapabilityStatus> {
  const entries = ALL_CAPABILITIES.map((capability): [Capability, CapabilityStatus] => {
    const override = overrides[capability];
    if (override !== undefined) return [capability, override];
    if (DEFAULT_UNAVAILABLE.includes(capability)) {
      return [
        capability,
        {
          state: "UNAVAILABLE",
          sourceStep: null,
          reason: capability === "dom.rendered" ? "MANUAL_ONLY" : "OPTIONAL_KEY_MISSING",
          errorId: null,
        },
      ];
    }
    return [capability, { state: "AVAILABLE", sourceStep: "fetch_root", observationIds: ["obs-root"] }];
  });
  return Object.fromEntries(entries) as Record<Capability, CapabilityStatus>;
}

export function allCapabilitiesUnavailable(): Record<Capability, CapabilityStatus> {
  const entries = ALL_CAPABILITIES.map((capability): [Capability, CapabilityStatus] => [
    capability,
    { state: "UNAVAILABLE", sourceStep: null, reason: "FETCH_FAILED", errorId: "err-1" },
  ]);
  return Object.fromEntries(entries) as Record<Capability, CapabilityStatus>;
}

export function allCapabilitiesNotApplicable(): Record<Capability, CapabilityStatus> {
  const entries = ALL_CAPABILITIES.map((capability): [Capability, CapabilityStatus] => [
    capability,
    { state: "NOT_APPLICABLE", reason: "this site has nothing of that kind" },
  ]);
  return Object.fromEntries(entries) as Record<Capability, CapabilityStatus>;
}

/* ------------------------------------------------------------------ *
 * Snapshot
 * ------------------------------------------------------------------ */

export interface SnapshotOptions {
  readonly dom?: DomFacts | null;
  readonly root?: PageObservation | null;
  readonly capabilities?: Record<Capability, CapabilityStatus>;
  readonly headers?: HeaderBag;
  readonly hostname?: string;
  readonly finalUrl?: string | null;
  readonly robots?: ResourceObservation<JsonValue> | null;
  readonly sitemap?: ResourceObservation<JsonValue> | null;
  readonly llms?: ResourceObservation<JsonValue> | null;
  readonly manifest?: ResourceObservation<JsonValue> | null;
  readonly pages?: readonly PageObservation[];
  readonly links?: readonly LinkProbeObservation[];
  readonly assets?: readonly AssetObservation[];
  readonly sampling?: readonly SamplingMetadata[];
}

export function makeSnapshot(options: SnapshotOptions = {}): ScanSnapshot {
  const hostname = options.hostname ?? "example.com";
  const origin = `https://${hostname}`;
  const root =
    options.root !== undefined
      ? options.root
      : makePage({
          dom: options.dom === undefined ? makeDom() : options.dom,
          http: makeHttp(options.headers === undefined ? {} : { headers: options.headers }),
        });

  return {
    schemaVersion: "scan-snapshot/1",
    job: {
      id: "job-1",
      source: "public",
      profile: "core",
      requestedUrl: origin,
      normalizedUrl: `${origin}/`,
      createdAt: FIXED_TIME,
      startedAt: FIXED_TIME,
    },
    ruleset: { id: "preflight-core", semver: "1.0.0", hash: "ruleset-hash" },
    build: { scannerBuildSha: "build-sha", evidenceSchema: "scan-snapshot/1" },
    target: {
      asciiHostname: hostname,
      unicodeHostname: hostname,
      origin,
      finalUrl: options.finalUrl === undefined ? `${origin}/` : options.finalUrl,
    },
    capabilities: options.capabilities ?? makeCapabilities(),
    budgets: { requestsLimit: 40, requestsUsed: 12, decodedBytesLimit: 8388608, decodedBytesUsed: 40960 },
    sampling: options.sampling ?? [],
    network: { dns: [], tls: [] },
    root,
    resources: {
      robots: options.robots ?? null,
      sitemap: options.sitemap ?? null,
      llms: options.llms ?? null,
      manifest: options.manifest ?? null,
      securityTxt: null,
    },
    samples: {
      pages: options.pages ?? [],
      assets: options.assets ?? [],
      links: options.links ?? [],
      trust404: null,
    },
    optional: { psi: null, llm: null },
    errors: [],
  };
}

/** A snapshot with every sub-fetch present — the "fully collected" case. */
export function makeFullSnapshot(overrides: SnapshotOptions = {}): ScanSnapshot {
  return makeSnapshot({
    robots: robotsResource("User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n"),
    sitemap: sitemapResource([`${ORIGIN}/`, `${ORIGIN}/pricing`]),
    llms: llmsResource(),
    manifest: null,
    pages: [
      makeSamplePage({ id: "obs-p1", url: `${ORIGIN}/pricing`, title: "Pricing — Acme", description: "What Acme costs." }),
      makeSamplePage({ id: "obs-p2", url: `${ORIGIN}/about`, title: "About — Acme", description: "Who we are." }),
    ],
    links: [
      makeProbe({ id: "obs-l1", targetUrl: `${ORIGIN}/pricing` }),
      makeProbe({ id: "obs-l2", targetUrl: `${ORIGIN}/about` }),
    ],
    assets: [makeAsset({ url: `${ORIGIN}/og.png` })],
    sampling: [
      sampling({ id: "smp-pages", unit: "page", populationTotal: 2, eligible: 2, selected: 2, attempted: 2, completed: 2 }),
      sampling({ id: "smp-links", unit: "link", populationTotal: 2, eligible: 2, selected: 2, attempted: 2, completed: 2 }),
      sampling({ id: "smp-assets", unit: "asset", populationTotal: 1, eligible: 1, selected: 1, attempted: 1, completed: 1, limit: 12 }),
    ],
    ...overrides,
  });
}
