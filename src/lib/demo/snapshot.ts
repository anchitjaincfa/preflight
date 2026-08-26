// src/lib/demo/snapshot.ts — deterministic ScanSnapshot fixtures for seeded scans.
//
// Every value here is a fixed literal: no Date.now(), no randomness, no network.
// These snapshots are what the demo artifacts and demo fix prompts are generated
// from, so the seeded fix kit is a real output of the real generator rather than
// a hand-written string that happens to look like one.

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
  ResourceObservation,
  JsonValue,
  ScanSnapshot,
} from "@/contracts/scanner";
import { EVIDENCE_SCHEMA, RULESET_ID, RULESET_SEMVER } from "@/contracts/ruleset";

export const DEMO_SCANNER_BUILD_SHA = "demo-seed-0000000";
/** The ruleset hash every current seeded scan shares. */
export const DEMO_RULESET_HASH = "sha256:8f2c1d5e7a3b90c4demo-preflight-core-1.0.0";
/** A deliberately different hash, so one seeded pair refuses to compare. */
export const DEMO_LEGACY_RULESET_HASH = "sha256:11aa22bb33cc44dd-preflight-core-0.9.0";

const SHA = "d3b07384d113edec49eaa6238ad5ff00d3b07384d113edec49eaa6238ad5ff00";

export interface DemoPageSpec {
  readonly path: string;
  readonly status?: number;
  readonly title?: string;
}

export interface DemoSiteSpec {
  readonly host: string;
  readonly scheme?: "https" | "http";
  /** Extra response headers on the root document. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly title?: string | null;
  readonly description?: string | null;
  readonly ogImage?: string | null;
  readonly h1?: string | null;
  readonly headings?: readonly { readonly level: 1 | 2 | 3; readonly text: string }[];
  readonly scripts?: readonly string[];
  readonly stylesheets?: readonly string[];
  readonly jsonLdTypes?: readonly string[];
  readonly hasForm?: boolean;
  readonly hasBreadcrumb?: boolean;
  readonly pricingCopy?: boolean;
  readonly footerLinks?: readonly { readonly text: string; readonly href: string }[];
  readonly pages?: readonly DemoPageSpec[];
  readonly robots?: { readonly status: number; readonly body: string } | null;
  readonly sitemap?: { readonly status: number; readonly body: string } | null;
  readonly llms?: { readonly status: number; readonly body: string } | null;
  readonly trust404Status?: number | null;
  readonly documentKind?: DomFacts["documentKind"];
  readonly ttfbMs?: number;
  readonly psi?: ScanSnapshot["optional"]["psi"];
  readonly unavailable?: readonly Capability[];
}

export interface DemoJobSpec {
  readonly jobId: string;
  readonly profile: "core" | "extended-psi";
  readonly createdAt: string;
  readonly startedAt: string;
  readonly rulesetHash?: string;
}

function excerpt(text: string): Excerpt {
  return { text, truncated: false, sourceSha256: SHA };
}

function anchor(pointer: string, locator: string | null, markup?: string): Anchor {
  return {
    observationId: "obs-root",
    jsonPointer: pointer,
    locator,
    excerpt: markup === undefined ? null : excerpt(markup),
  };
}

function meta(key: string, content: string, attribute: MetaFact["attribute"] = "name"): MetaFact {
  return {
    attribute,
    key,
    content,
    anchor: anchor("/root/dom/metas/0", `meta[${attribute}="${key}"]`, `<meta ${attribute}="${key}" content="${content}">`),
  };
}

function headerBag(extra: Readonly<Record<string, string>>): HeaderBag {
  const bag: Record<string, readonly string[]> = {
    "content-type": ["text/html; charset=utf-8"],
  };
  for (const [key, value] of Object.entries(extra)) bag[key.toLowerCase()] = [value];
  return bag;
}

function http(
  id: string,
  url: string,
  status: number,
  extraHeaders: Readonly<Record<string, string>>,
  ttfbMs: number,
): HttpObservation {
  return {
    id,
    requestedUrl: url,
    finalUrl: url,
    method: "GET",
    status,
    headers: headerBag(extraHeaders),
    remoteAddress: "203.0.113.42",
    contentType: "text/html",
    contentEncoding: "br",
    wireBytes: 8_192,
    decodedBytes: 31_744,
    bodySha256: SHA,
    truncated: false,
    redirects: [],
    timingMs: { dns: 14, connect: 21, tls: 34, ttfb: ttfbMs, total: ttfbMs + 90 },
    observedAt: "2026-08-20T09:00:00.000Z",
  };
}

function buildDom(spec: DemoSiteSpec, origin: string): DomFacts {
  const links: LinkFact[] = [];
  let index = 0;

  for (const page of spec.pages ?? []) {
    links.push({
      hrefRaw: page.path,
      hrefResolved: `${origin}${page.path}`,
      text: page.title ?? page.path,
      rel: [],
      hreflang: null,
      target: null,
      kind: "internal",
      anchor: anchor(`/root/dom/links/${String(index)}`, `nav a[href="${page.path}"]`),
    });
    index += 1;
  }

  for (const footer of spec.footerLinks ?? []) {
    links.push({
      hrefRaw: footer.href,
      hrefResolved: footer.href.startsWith("http") ? footer.href : `${origin}${footer.href}`,
      text: footer.text,
      rel: [],
      hreflang: null,
      target: null,
      kind: footer.href.startsWith("http") ? "external" : "internal",
      anchor: anchor(`/root/dom/links/${String(index)}`, `footer a[href="${footer.href}"]`),
    });
    index += 1;
  }

  if (spec.hasBreadcrumb === true) {
    links.push({
      hrefRaw: "/",
      hrefResolved: `${origin}/`,
      text: "Home",
      rel: [],
      hreflang: null,
      target: null,
      kind: "internal",
      anchor: anchor(`/root/dom/links/${String(index)}`, "nav[aria-label=breadcrumb] a", '<a href="/" class="breadcrumb-item">Home</a>'),
    });
    index += 1;
  }

  const metas: MetaFact[] = [meta("viewport", "width=device-width, initial-scale=1")];
  if (typeof spec.description === "string") metas.push(meta("description", spec.description));
  if (typeof spec.ogImage === "string") metas.push(meta("og:image", spec.ogImage, "property"));

  const headings = (spec.headings ?? []).map((heading, position) => ({
    level: heading.level,
    text: heading.text,
    anchor: anchor(`/root/dom/headings/${String(position)}`, `h${String(heading.level)}`),
  }));
  if (typeof spec.h1 === "string") {
    headings.unshift({
      level: 1 as const,
      text: spec.h1,
      anchor: anchor("/root/dom/headings/0", "h1", `<h1>${spec.h1}</h1>`),
    });
  }

  const bodyText = [
    spec.h1 ?? "",
    ...(spec.headings ?? []).map((heading) => heading.text),
    spec.pricingCopy === true ? "Plans start at $29 per month. Start your free trial." : "",
    `© 2026 ${spec.host}.`,
  ]
    .filter((part) => part.length > 0)
    .join(" ");

  return {
    parser: "parse5",
    documentKind: spec.documentKind ?? "contentful_html",
    classificationReasons: [`text_content_chars=${String(bodyText.length)}`],
    htmlLang: { value: "en", anchor: anchor("/root/dom/htmlLang", "html", '<html lang="en">') },
    titles:
      typeof spec.title === "string"
        ? [{ value: spec.title, anchor: anchor("/root/dom/titles/0", "title", `<title>${spec.title}</title>`) }]
        : [],
    metas,
    headings,
    links,
    images: [
      {
        src: "/hero.png",
        alt: spec.h1 === null || spec.h1 === undefined ? null : `Screenshot of ${spec.host}`,
        width: 1200,
        height: 630,
        loading: "lazy",
        anchor: anchor("/root/dom/images/0", "img.hero", '<img src="/hero.png" class="hero">'),
      },
    ],
    scripts: (spec.scripts ?? []).map((src, position) => ({
      src,
      type: null,
      async: true,
      defer: false,
      inlineSha256: null,
      anchor: anchor(`/root/dom/scripts/${String(position)}`, `script[src="${src}"]`),
    })),
    stylesheets: (spec.stylesheets ?? []).map((href, position) => ({
      href,
      media: null,
      integrity: null,
      anchor: anchor(`/root/dom/stylesheets/${String(position)}`, `link[href="${href}"]`),
    })),
    forms:
      spec.hasForm === true
        ? [
            {
              action: "/subscribe",
              method: "post",
              controls: [
                {
                  tag: "input",
                  type: "email",
                  name: "email",
                  labelText: null,
                  accessibleName: null,
                  required: true,
                  anchor: anchor("/root/dom/forms/0/controls/0", "form input[name=email]", '<input name="email" type="email" required>'),
                },
              ],
              anchor: anchor("/root/dom/forms/0", "form"),
            },
          ]
        : [],
    landmarks: { main: 1, nav: 1, header: 1, footer: 1 },
    ids: [],
    duplicateIds: [],
    jsonLd: (spec.jsonLdTypes ?? []).map((type, position) => ({
      rawSha256: SHA,
      parsed: { "@context": "https://schema.org", "@type": type } as JsonValue,
      parseError: null,
      types: [type],
      anchor: anchor(`/root/dom/jsonLd/${String(position)}`, 'script[type="application/ld+json"]'),
    })),
    text: {
      textContentChars: bodyText.length,
      wordCount: bodyText.split(/\s+/u).length,
      excerpt: excerpt(bodyText.slice(0, 512)),
    },
    capsApplied: { links: false, images: false, scripts: false, forms: false, jsonLd: false },
  };
}

function resource(
  id: string,
  kind: ResourceObservation<JsonValue>["kind"],
  url: string,
  spec: { readonly status: number; readonly body: string } | null | undefined,
): ResourceObservation<JsonValue> | null {
  if (spec === null || spec === undefined) return null;
  return {
    id,
    kind,
    http: http(id, url, spec.status, { "content-type": "text/plain; charset=utf-8" }, 40),
    exists: spec.status >= 200 && spec.status < 300,
    parsed: null,
    parseErrors: [],
    excerpt: excerpt(spec.body),
  };
}

const ALL_CAPABILITIES: readonly Capability[] = [
  "target.normalized", "dns.public", "tls.observed", "http.root", "dom.raw",
  "html.meaningful", "dom.rendered", "robots", "sitemap", "llms", "manifest",
  "security_txt", "pages.sample", "assets.sample", "links.sample", "trust404",
  "psi", "llm",
];

function capabilities(spec: DemoSiteSpec, profile: "core" | "extended-psi"): Record<Capability, CapabilityStatus> {
  const unavailable = new Set<Capability>([
    "dom.rendered",
    "llm",
    ...(profile === "extended-psi" ? [] : (["psi"] as Capability[])),
    ...(spec.unavailable ?? []),
  ]);
  const entries = ALL_CAPABILITIES.map((capability): [Capability, CapabilityStatus] => {
    if (unavailable.has(capability)) {
      return [
        capability,
        {
          state: "UNAVAILABLE",
          sourceStep: null,
          reason: capability === "dom.rendered" ? "MANUAL_ONLY" : capability === "psi" || capability === "llm" ? "OPTIONAL_KEY_MISSING" : "FETCH_FAILED",
          errorId: null,
        },
      ];
    }
    return [capability, { state: "AVAILABLE", sourceStep: "capture_root", observationIds: ["obs-root"] }];
  });
  return Object.fromEntries(entries) as Record<Capability, CapabilityStatus>;
}

export function buildDemoSnapshot(site: DemoSiteSpec, job: DemoJobSpec): ScanSnapshot {
  const scheme = site.scheme ?? "https";
  const origin = `${scheme}://${site.host}`;
  const rootUrl = `${origin}/`;
  const dom = buildDom(site, origin);

  const root: PageObservation = {
    id: "obs-root",
    role: "root",
    sampleId: null,
    http: http("obs-root", rootUrl, 200, site.headers ?? {}, site.ttfbMs ?? 210),
    dom,
  };

  const samplePages: PageObservation[] = (site.pages ?? []).map((page, position) => ({
    id: `obs-page-${String(position)}`,
    role: "sample_page" as const,
    sampleId: "sample-pages",
    http: http(`obs-page-${String(position)}`, `${origin}${page.path}`, page.status ?? 200, site.headers ?? {}, 190),
    dom: null,
  }));

  const trust404: PageObservation | null =
    site.trust404Status === null || site.trust404Status === undefined
      ? null
      : {
          id: "obs-404",
          role: "trust404",
          sampleId: null,
          http: http("obs-404", `${origin}/preflight-probe-4f2a`, site.trust404Status, site.headers ?? {}, 120),
          dom: null,
        };

  return {
    schemaVersion: "scan-snapshot/1",
    job: {
      id: job.jobId,
      source: "demo",
      profile: job.profile,
      requestedUrl: rootUrl,
      normalizedUrl: rootUrl,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
    },
    ruleset: {
      id: RULESET_ID,
      semver: RULESET_SEMVER,
      hash: job.rulesetHash ?? DEMO_RULESET_HASH,
    },
    build: { scannerBuildSha: DEMO_SCANNER_BUILD_SHA, evidenceSchema: EVIDENCE_SCHEMA },
    target: {
      asciiHostname: site.host,
      unicodeHostname: site.host,
      origin,
      finalUrl: rootUrl,
    },
    capabilities: capabilities(site, job.profile),
    budgets: {
      requestsLimit: 40,
      requestsUsed: 9 + samplePages.length,
      decodedBytesLimit: 8_388_608,
      decodedBytesUsed: 412_672,
    },
    sampling: [
      {
        id: "sample-pages",
        unit: "page",
        strategy: "FIRST_N_CANONICAL",
        seed: "demo-seed",
        populationKnown: false,
        populationTotal: null,
        eligible: (site.pages ?? []).length,
        selected: (site.pages ?? []).length,
        attempted: (site.pages ?? []).length,
        completed: (site.pages ?? []).length,
        failed: 0,
        limit: 10,
        truncated: false,
        selectionNote: `The first ${String((site.pages ?? []).length)} internal link(s) found on the home page, in document order.`,
      },
    ],
    network: {
      dns: [
        {
          id: "obs-dns",
          hostname: site.host,
          answers: [{ address: "203.0.113.42", family: 4, allowed: true, classification: "public" }],
          allAnswersAllowed: true,
          durationMs: 14,
          observedAt: "2026-08-20T09:00:00.000Z",
        },
      ],
      tls: [
        {
          id: "obs-tls",
          hostname: site.host,
          address: "203.0.113.42",
          authorized: true,
          authorizationError: null,
          protocol: "TLSv1.3",
          cipher: "TLS_AES_128_GCM_SHA256",
          alpn: "h2",
          subject: `CN=${site.host}`,
          issuer: "CN=E5, O=Let's Encrypt, C=US",
          validFrom: "2026-07-01T00:00:00.000Z",
          validTo: "2026-09-29T00:00:00.000Z",
          sanNames: [site.host, `www.${site.host}`],
          fingerprint256: SHA,
        },
      ],
    },
    root,
    resources: {
      robots: resource("obs-robots", "robots", `${origin}/robots.txt`, site.robots),
      sitemap: resource("obs-sitemap", "sitemap", `${origin}/sitemap.xml`, site.sitemap),
      llms: resource("obs-llms", "llms", `${origin}/llms.txt`, site.llms),
      manifest: null,
      securityTxt: null,
    },
    samples: {
      pages: samplePages,
      assets: (site.scripts ?? []).map((url, position) => ({
        id: `obs-asset-${String(position)}`,
        sampleId: "sample-assets",
        url,
        kind: "script" as const,
        http: null,
        errorId: null,
      })),
      links: [],
      trust404,
    },
    optional: {
      psi: site.psi ?? null,
      llm: null,
    },
    errors: [],
  };
}
