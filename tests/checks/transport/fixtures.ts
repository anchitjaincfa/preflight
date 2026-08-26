// tests/checks/transport/fixtures.ts
// Deterministic snapshot fixtures for the transport check group.
// No network, no clock, no randomness: every timestamp and hash below is a fixed
// literal, so a test that passes today passes byte-for-byte in a year.

import type {
  Anchor,
  AssetObservation,
  Capability,
  CapabilityStatus,
  DnsObservation,
  DomFacts,
  Excerpt,
  HeaderBag,
  HttpObservation,
  LinkFact,
  MetaFact,
  PageObservation,
  SamplingMetadata,
  ScanSnapshot,
  TlsObservation,
} from "@/contracts/scanner";

export const FIXED_TIME = "2026-08-25T10:00:00.000Z";
export const FIXED_SHA = "0".repeat(64);

export function excerpt(text: string): Excerpt {
  return { text, truncated: false, sourceSha256: FIXED_SHA };
}

export function anchor(
  jsonPointer: string,
  locator: string | null = null,
  markup?: string,
): Anchor {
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
): MetaFact {
  return {
    attribute,
    key,
    content,
    anchor: anchor("/root/dom/metas/0", `meta[${attribute}="${key}"]`),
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

export function script(
  overrides: Partial<DomFacts["scripts"][number]> = {},
): DomFacts["scripts"][number] {
  return {
    src: "https://example.com/app.js",
    type: null,
    async: false,
    defer: true,
    inlineSha256: null,
    anchor: anchor("/root/dom/scripts/0", "script"),
    ...overrides,
  };
}

export function stylesheet(
  overrides: Partial<DomFacts["stylesheets"][number]> = {},
): DomFacts["stylesheets"][number] {
  return {
    href: "https://example.com/app.css",
    media: null,
    integrity: null,
    anchor: anchor("/root/dom/stylesheets/0", "link[rel=stylesheet]"),
    ...overrides,
  };
}

export function image(
  overrides: Partial<DomFacts["images"][number]> = {},
): DomFacts["images"][number] {
  return {
    src: "/hero.webp",
    alt: "A screenshot of the product dashboard",
    width: 1200,
    height: 600,
    loading: null,
    anchor: anchor("/root/dom/images/0", "img", '<img src="/hero.webp" width="1200" height="600">'),
    ...overrides,
  };
}

export function form(
  overrides: Partial<DomFacts["forms"][number]> = {},
): DomFacts["forms"][number] {
  return {
    action: "https://example.com/subscribe",
    method: "post",
    controls: [],
    anchor: anchor("/root/dom/forms/0", "form"),
    ...overrides,
  };
}

export function makeDom(overrides: Partial<DomFacts> = {}): DomFacts {
  return {
    parser: "parse5",
    documentKind: "contentful_html",
    classificationReasons: ["text_content_chars=1200", "doctype=html"],
    htmlLang: { value: "en", anchor: anchor("/root/dom/htmlLang", "html", '<html lang="en">') },
    titles: [
      { value: "Acme — invoicing for freelancers", anchor: anchor("/root/dom/titles/0", "title") },
    ],
    metas: [meta("viewport", "width=device-width, initial-scale=1")],
    headings: [
      { level: 1, text: "Invoicing for freelancers", anchor: anchor("/root/dom/headings/0", "h1") },
    ],
    links: [link()],
    images: [image()],
    scripts: [script()],
    stylesheets: [stylesheet()],
    forms: [],
    landmarks: { main: 1, nav: 1, header: 1, footer: 1 },
    ids: [],
    duplicateIds: [],
    jsonLd: [],
    text: {
      textContentChars: 1200,
      wordCount: 210,
      excerpt: excerpt("Invoicing for freelancers. © 2026 Acme Ltd."),
    },
    capsApplied: { links: false, images: false, scripts: false, forms: false, jsonLd: false },
    ...overrides,
  };
}

export const DEFAULT_HEADERS: HeaderBag = {
  "content-type": ["text/html; charset=utf-8"],
  "strict-transport-security": ["max-age=31536000; includeSubDomains"],
  "content-security-policy": ["default-src 'self'; frame-ancestors 'none'"],
  "x-content-type-options": ["nosniff"],
  "referrer-policy": ["strict-origin-when-cross-origin"],
};

export function makeHttp(overrides: Partial<HttpObservation> = {}): HttpObservation {
  return {
    id: "obs-root",
    requestedUrl: "https://example.com/",
    finalUrl: "https://example.com/",
    method: "GET",
    status: 200,
    headers: DEFAULT_HEADERS,
    remoteAddress: "203.0.113.10",
    contentType: "text/html; charset=utf-8",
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

export function makeDns(
  hostname: string,
  overrides: Partial<DnsObservation> = {},
): DnsObservation {
  return {
    id: `obs-dns-${hostname}`,
    hostname,
    answers: [
      { address: "203.0.113.10", family: 4, allowed: true, classification: "public" },
      { address: "2001:db8::1", family: 6, allowed: true, classification: "public" },
    ],
    allAnswersAllowed: true,
    durationMs: 18,
    observedAt: FIXED_TIME,
    ...overrides,
  };
}

export function makeTls(overrides: Partial<TlsObservation> = {}): TlsObservation {
  return {
    id: "obs-tls",
    hostname: "example.com",
    address: "203.0.113.10",
    authorized: true,
    authorizationError: null,
    protocol: "TLSv1.3",
    cipher: "TLS_AES_128_GCM_SHA256",
    alpn: "h2",
    subject: "CN=example.com",
    issuer: "CN=Example CA",
    validFrom: "2026-07-01T00:00:00.000Z",
    validTo: "2026-11-01T00:00:00.000Z",
    sanNames: ["example.com", "www.example.com"],
    fingerprint256: FIXED_SHA,
    ...overrides,
  };
}

export function makeAssetHttp(
  url: string,
  overrides: Partial<HttpObservation> = {},
): HttpObservation {
  return makeHttp({
    id: `obs-asset-${url}`,
    requestedUrl: url,
    finalUrl: url,
    method: "HEAD",
    headers: { "content-type": ["application/javascript"], "content-length": ["40960"] },
    contentType: "application/javascript",
    contentEncoding: null,
    wireBytes: 0,
    decodedBytes: 0,
    ...overrides,
  });
}

export function makeAsset(overrides: Partial<AssetObservation> = {}): AssetObservation {
  const url = overrides.url ?? "https://example.com/_next/static/chunks/main.4f3a9c21.js";
  return {
    id: `obs-asset-${url}`,
    sampleId: "sample-assets",
    url,
    kind: "script",
    http: makeAssetHttp(url, {
      headers: {
        "content-type": ["application/javascript"],
        "content-length": ["40960"],
        "cache-control": ["public, max-age=31536000, immutable"],
      },
    }),
    errorId: null,
    ...overrides,
  };
}

export function makeAssetSampling(
  overrides: Partial<SamplingMetadata> = {},
): SamplingMetadata {
  return {
    id: "sample-assets",
    unit: "asset",
    strategy: "FIRST_N_CANONICAL",
    seed: "seed-1",
    populationKnown: true,
    populationTotal: 18,
    eligible: 18,
    selected: 3,
    attempted: 3,
    completed: 3,
    failed: 0,
    limit: 12,
    truncated: true,
    selectionNote: "First 12 distinct asset URLs referenced by the root document.",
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

export const UNAVAILABLE: CapabilityStatus = {
  state: "UNAVAILABLE",
  sourceStep: null,
  reason: "FETCH_FAILED",
  errorId: "err-2",
};

export interface SnapshotOptions {
  readonly dom?: DomFacts | null;
  readonly root?: PageObservation | null;
  readonly capabilities?: Record<Capability, CapabilityStatus>;
  readonly headers?: HeaderBag;
  readonly http?: Partial<HttpObservation>;
  readonly hostname?: string;
  readonly finalUrl?: string | null;
  readonly dns?: readonly DnsObservation[];
  readonly tls?: readonly TlsObservation[];
  readonly assets?: readonly AssetObservation[];
  readonly sampling?: readonly SamplingMetadata[];
}

export function makeSnapshot(options: SnapshotOptions = {}): ScanSnapshot {
  const hostname = options.hostname ?? "example.com";
  const httpOverrides: Partial<HttpObservation> = {
    ...(options.headers === undefined ? {} : { headers: options.headers }),
    ...(options.http ?? {}),
  };
  const root =
    options.root !== undefined
      ? options.root
      : makePage({
          dom: options.dom === undefined ? makeDom() : options.dom,
          http: makeHttp(httpOverrides),
        });

  const finalUrl =
    options.finalUrl !== undefined ? options.finalUrl : (root?.http.finalUrl ?? `https://${hostname}/`);

  return {
    schemaVersion: "scan-snapshot/1",
    job: {
      id: "job-1",
      source: "public",
      profile: "core",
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
      finalUrl,
    },
    capabilities: options.capabilities ?? makeCapabilities(),
    budgets: { requestsLimit: 40, requestsUsed: 9, decodedBytesLimit: 8388608, decodedBytesUsed: 65536 },
    sampling: options.sampling ?? [makeAssetSampling()],
    network: {
      dns: options.dns ?? [makeDns(hostname), makeDns(`www.${hostname}`)],
      tls: options.tls ?? [makeTls({ hostname })],
    },
    root,
    resources: { robots: null, sitemap: null, llms: null, manifest: null, securityTxt: null },
    samples: {
      pages: [],
      assets: options.assets ?? [makeAsset()],
      links: [],
      trust404: null,
    },
    optional: { psi: null, llm: null },
    errors: [],
  };
}

/* ------------------------------------------------------------------ *
 * Test helpers
 * ------------------------------------------------------------------ */

/** Look one check up by its contract id and evaluate it. Throws if it is missing. */
export function runCheck(
  checks: readonly { readonly id: string; readonly evaluate: (snapshot: ScanSnapshot) => unknown }[],
  id: string,
  snapshot: ScanSnapshot,
) {
  const definition = checks.find((entry) => entry.id === id);
  if (definition === undefined) throw new Error(`No transport check registered with id ${id}`);
  return definition.evaluate(snapshot);
}

/** A capability map where exactly the named capabilities are unavailable. */
export function withUnavailable(
  ...capabilities: readonly Capability[]
): Record<Capability, CapabilityStatus> {
  const overrides: Partial<Record<Capability, CapabilityStatus>> = {};
  for (const capability of capabilities) overrides[capability] = UNAVAILABLE;
  return makeCapabilities(overrides);
}
