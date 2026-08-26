// tests/checks/experience/fixtures.ts
// Deterministic snapshot fixtures. No network, no clock, no randomness:
// every timestamp and hash below is a fixed literal.

import type {
  Anchor,
  Capability,
  CapabilityStatus,
  DomFacts,
  Excerpt,
  HeaderBag,
  HttpObservation,
  LinkFact,
  MetaFact,
  PageObservation,
  ScanSnapshot,
} from "@/contracts/scanner";

const FIXED_TIME = "2026-08-25T10:00:00.000Z";
const FIXED_SHA = "0".repeat(64);

export function excerpt(text: string): Excerpt {
  return { text, truncated: false, sourceSha256: FIXED_SHA };
}

export function anchor(jsonPointer: string, locator: string | null = null, markup?: string): Anchor {
  return {
    observationId: "obs-root",
    jsonPointer,
    locator,
    excerpt: markup === undefined ? null : excerpt(markup),
  };
}

export function link(overrides: Partial<LinkFact> = {}): LinkFact {
  return {
    hrefRaw: "/",
    hrefResolved: "https://example.com/",
    text: "Home",
    rel: [],
    hreflang: null,
    target: null,
    kind: "internal",
    anchor: anchor("/root/dom/links/0", "a"),
    ...overrides,
  };
}

export function meta(key: string, content: string | null, attribute: MetaFact["attribute"] = "name"): MetaFact {
  return { attribute, key, content, anchor: anchor("/root/dom/metas/0", `meta[${attribute}="${key}"]`) };
}

export function image(overrides: Partial<DomFacts["images"][number]> = {}): DomFacts["images"][number] {
  return {
    src: "/hero.png",
    alt: "A screenshot of the product dashboard",
    width: 1200,
    height: 600,
    loading: null,
    anchor: anchor("/root/dom/images/0", "img"),
    ...overrides,
  };
}

export function control(
  overrides: Partial<DomFacts["forms"][number]["controls"][number]> = {},
): DomFacts["forms"][number]["controls"][number] {
  return {
    tag: "input",
    type: "email",
    name: "email",
    labelText: "Your email",
    accessibleName: "Your email",
    required: true,
    anchor: anchor("/root/dom/forms/0/controls/0", "input[name=email]"),
    ...overrides,
  };
}

export function form(overrides: Partial<DomFacts["forms"][number]> = {}): DomFacts["forms"][number] {
  return {
    action: "/subscribe",
    method: "post",
    controls: [control()],
    anchor: anchor("/root/dom/forms/0", "form"),
    ...overrides,
  };
}

export function makeDom(overrides: Partial<DomFacts> = {}): DomFacts {
  return {
    parser: "parse5",
    documentKind: "contentful_html",
    classificationReasons: ["text_content_chars=1200"],
    htmlLang: { value: "en", anchor: anchor("/root/dom/htmlLang", "html", '<html lang="en">') },
    titles: [{ value: "Acme — invoicing for freelancers", anchor: anchor("/root/dom/titles/0", "title") }],
    metas: [meta("viewport", "width=device-width, initial-scale=1")],
    headings: [{ level: 1, text: "Invoicing for freelancers", anchor: anchor("/root/dom/headings/0", "h1") }],
    links: [link()],
    images: [image()],
    scripts: [],
    stylesheets: [],
    forms: [],
    landmarks: { main: 1, nav: 1, header: 1, footer: 1 },
    ids: [],
    duplicateIds: [],
    jsonLd: [],
    text: { textContentChars: 1200, wordCount: 210, excerpt: excerpt("Invoicing for freelancers. © 2026 Acme Ltd.") },
    capsApplied: { links: false, images: false, scripts: false, forms: false, jsonLd: false },
    ...overrides,
  };
}

export function makeHttp(overrides: Partial<HttpObservation> = {}): HttpObservation {
  const headers: HeaderBag = { "content-type": ["text/html; charset=utf-8"] };
  return {
    id: "obs-root",
    requestedUrl: "https://example.com/",
    finalUrl: "https://example.com/",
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

const ALL_CAPABILITIES: readonly Capability[] = [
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
        { state: "UNAVAILABLE", sourceStep: null, reason: capability === "dom.rendered" ? "MANUAL_ONLY" : "OPTIONAL_KEY_MISSING", errorId: null },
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

export interface SnapshotOptions {
  readonly dom?: DomFacts | null;
  readonly root?: PageObservation | null;
  readonly capabilities?: Record<Capability, CapabilityStatus>;
  readonly psi?: ScanSnapshot["optional"]["psi"];
  readonly llm?: ScanSnapshot["optional"]["llm"];
  readonly trust404?: PageObservation | null;
  readonly headers?: HeaderBag;
  readonly hostname?: string;
  readonly llms?: ScanSnapshot["resources"]["llms"];
}

export function makeSnapshot(options: SnapshotOptions = {}): ScanSnapshot {
  const hostname = options.hostname ?? "example.com";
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
      profile: options.psi === undefined || options.psi === null ? "core" : "extended-psi",
      requestedUrl: `https://${hostname}`,
      normalizedUrl: `https://${hostname}/`,
      createdAt: FIXED_TIME,
      startedAt: FIXED_TIME,
    },
    ruleset: { id: "preflight-core", semver: "1.0.0", hash: "ruleset-hash" },
    build: { scannerBuildSha: "build-sha", evidenceSchema: "scan-snapshot/1" },
    target: {
      asciiHostname: hostname,
      unicodeHostname: hostname,
      origin: `https://${hostname}`,
      finalUrl: `https://${hostname}/`,
    },
    capabilities: options.capabilities ?? makeCapabilities(),
    budgets: { requestsLimit: 40, requestsUsed: 6, decodedBytesLimit: 8388608, decodedBytesUsed: 12288 },
    sampling: [],
    network: { dns: [], tls: [] },
    root,
    resources: {
      robots: null,
      sitemap: null,
      llms: options.llms ?? null,
      manifest: null,
      securityTxt: null,
    },
    samples: { pages: [], assets: [], links: [], trust404: options.trust404 ?? null },
    optional: { psi: options.psi ?? null, llm: options.llm ?? null },
    errors: [],
  };
}

export function makeTrust404(status: number): PageObservation {
  return {
    id: "obs-404",
    role: "trust404",
    sampleId: null,
    http: makeHttp({
      id: "obs-404",
      requestedUrl: "https://example.com/preflight-404-probe-8f2a",
      finalUrl: "https://example.com/preflight-404-probe-8f2a",
      status,
    }),
    dom: null,
  };
}

export function makePsi(metrics: Record<string, number | null>, performanceScore: number | null = 0.72) {
  return {
    strategy: "mobile" as const,
    lighthouseVersion: "12.2.1",
    performanceScore,
    metrics,
    fetchedAt: FIXED_TIME,
  };
}

export function makeLlm(labels: readonly string[]) {
  return {
    provider: "anthropic",
    model: "test-model-1",
    promptHash: "prompt-hash",
    outputHash: "output-hash",
    labels,
  };
}
