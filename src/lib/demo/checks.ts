// src/lib/demo/checks.ts — the seeded check catalog.
//
// Thirty-odd checks with real copy, each able to resolve to PASS, FAIL, UNKNOWN
// or NOT_APPLICABLE, so a seeded report exercises every CheckState and every
// EvidenceMode the contract defines — including DEMO_DATA, which exists exactly
// so that seeded evidence can never be mistaken for something we measured.
//
// Deterministic: no clock, no randomness. `durationMs` is a fixed literal per
// check, derived from its position in the catalog.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  Anchor,
  CheckResult,
  CheckState,
  EvidenceItem,
  EvidenceMode,
  FixPlan,
  Gate,
  JsonValue,
  Pillar,
  SamplingMetadata,
  Severity,
} from "@/contracts/scanner";

function anchorAt(pointer: string, locator: string | null, markup?: string): Anchor {
  return {
    observationId: "obs-root",
    jsonPointer: pointer,
    locator,
    excerpt:
      markup === undefined
        ? null
        : {
            text: markup,
            truncated: false,
            sourceSha256: "d3b07384d113edec49eaa6238ad5ff00d3b07384d113edec49eaa6238ad5ff00",
          },
  };
}

function ev(
  kind: EvidenceItem["kind"],
  label: string,
  observed: JsonValue,
  expected: JsonValue,
  pointer: string,
  locator: string | null = null,
  markup?: string,
): EvidenceItem {
  return { kind, label, observed, expected, source: anchorAt(pointer, locator, markup) };
}

const PAGE_SAMPLING: SamplingMetadata = {
  id: "sample-pages",
  unit: "page",
  strategy: "FIRST_N_CANONICAL",
  seed: "demo-seed",
  populationKnown: false,
  populationTotal: null,
  eligible: 4,
  selected: 4,
  attempted: 4,
  completed: 4,
  failed: 0,
  limit: 10,
  truncated: false,
  selectionNote: "The first 4 internal links found on the home page, in document order.",
};

const PREREQ_GATE: Gate = {
  reason: "PREREQUISITE",
  unmet: [
    {
      capability: "html.meaningful",
      state: "UNAVAILABLE",
      reason: "The HTML we were served had no meaningful content — the page builds itself in the browser.",
    },
  ],
};

const OPTIONAL_GATE: Gate = {
  reason: "PREREQUISITE",
  unmet: [
    {
      capability: "psi",
      state: "UNAVAILABLE",
      reason: "No PageSpeed Insights key is configured, so no lab measurement was taken.",
    },
  ],
};

const MANUAL_GATE: Gate = {
  reason: "PREREQUISITE",
  unmet: [
    {
      capability: "dom.rendered",
      state: "UNAVAILABLE",
      reason: "This needs a real browser. It is on your manual checklist instead of being guessed at here.",
    },
  ],
};

interface StateCopy {
  readonly summary: string;
  readonly evidence: readonly EvidenceItem[];
}

export interface DemoCheckTemplate {
  readonly id: `${Pillar}.${string}`;
  readonly pillar: Pillar;
  readonly severity: Severity;
  readonly title: string;
  readonly whyItMatters: string;
  readonly evidenceMode: EvidenceMode;
  readonly weight?: number;
  readonly sampled?: boolean;
  readonly confirmation?: "CONFIRMED" | "INFERRED";
  readonly gate?: Gate;
  readonly pass: StateCopy;
  readonly fail?: StateCopy & { readonly fix: FixPlan };
  readonly unknown?: StateCopy;
  readonly notApplicable?: { readonly reason: string };
}

function fix(
  summary: string,
  effort: FixPlan["effort"],
  precheck: readonly string[],
  apply: readonly string[],
  verify: readonly string[],
  rollback: readonly string[],
  artifactKinds: readonly string[] = [],
): FixPlan {
  return { summary, effort, precheck, apply, verify, rollback, artifactKinds };
}

/* -------------------------------------------------------------------------- */
/* The catalog                                                                 */
/* -------------------------------------------------------------------------- */

export const DEMO_CHECKS: readonly DemoCheckTemplate[] = [
  {
    id: "infrastructure.tls-certificate",
    pillar: "infrastructure",
    severity: "blocker",
    title: "The certificate is trusted and matches this hostname",
    whyItMatters:
      "A certificate error is a full-screen browser warning. Nothing else on this report matters while visitors are being told your site is unsafe.",
    evidenceMode: "AUTOMATED",
    confirmation: "CONFIRMED",
    pass: {
      summary: "The TLS handshake succeeded, the certificate chain is trusted and the hostname matches.",
      evidence: [
        ev("tls", "Certificate subject", "CN=the scanned host", "a certificate valid for this hostname", "/network/tls/0/subject"),
        ev("tls", "Negotiated protocol", "TLSv1.3", "TLS 1.2 or newer", "/network/tls/0/protocol"),
        ev("tls", "Expires", "2026-09-29T00:00:00.000Z", "more than 14 days away", "/network/tls/0/validTo"),
      ],
    },
  },
  {
    id: "seo.noindex",
    pillar: "seo",
    severity: "blocker",
    title: "Search engines are allowed to index this page",
    whyItMatters:
      "A noindex directive removes the page from Google entirely. It is the single most common reason a launched site gets no traffic at all, and it is usually left over from a staging build.",
    evidenceMode: "AUTOMATED",
    confirmation: "CONFIRMED",
    pass: {
      summary: "No noindex directive was found in the meta robots tag or the X-Robots-Tag header.",
      evidence: [
        ev("element", "meta robots", "absent", "absent, or a value without noindex", "/root/dom/metas", 'meta[name="robots"]'),
        ev("header", "X-Robots-Tag", "absent", "absent, or a value without noindex", "/root/http/headers/x-robots-tag", "x-robots-tag"),
      ],
    },
    fail: {
      summary:
        "This page tells search engines not to index it. We read the directive directly off the page we fetched, so this is confirmed, not inferred.",
      evidence: [
        ev(
          "element",
          "meta robots",
          "noindex, nofollow",
          "index, follow (or no robots meta at all)",
          "/root/dom/metas/3",
          'meta[name="robots"]',
          '<meta name="robots" content="noindex, nofollow">',
        ),
      ],
      fix: fix(
        "Remove the noindex directive so search engines can index the page.",
        "XS",
        ["Confirm the page is meant to be public — a staging or admin page should keep its noindex."],
        [
          "Find where the robots meta tag is emitted and remove `noindex` from it, or delete the tag entirely.",
          "Check for an X-Robots-Tag header set at the host or CDN, which overrides the tag and is easy to miss.",
        ],
        [
          "View source on the live page and confirm no `noindex` appears anywhere.",
          "Run the page through Search Console → URL Inspection and confirm it reports 'URL is available to Google'.",
        ],
        ["Put the directive back if the page turns out to be one you did not want indexed."],
      ),
    },
  },
  {
    id: "seo.robots-disallow-all",
    pillar: "seo",
    severity: "blocker",
    title: "robots.txt does not block ordinary search crawlers",
    whyItMatters:
      "A Disallow: / that applies to Googlebot removes the whole site from search. It is almost always left behind by a staging deploy, and it makes every other item on this report irrelevant until it is gone.",
    evidenceMode: "AUTOMATED",
    confirmation: "CONFIRMED",
    pass: {
      summary: "The effective robots.txt rules allow ordinary search crawlers to fetch the site.",
      evidence: [ev("text", "Effective rule for Googlebot", "Allow: /", "not a blanket Disallow: /", "/resources/robots/excerpt", "/robots.txt")],
    },
    fail: {
      summary:
        "robots.txt disallows everything for the user-agent group that applies to ordinary search crawlers. We parsed the group precedence, so this is confirmed.",
      evidence: [
        ev("text", "Effective rule for Googlebot", "Disallow: /", "not a blanket Disallow: /", "/resources/robots/excerpt", "/robots.txt", "User-agent: *\nDisallow: /"),
      ],
      fix: fix(
        "Remove the blanket Disallow from robots.txt.",
        "XS",
        ["Confirm the site is meant to be public. If this is a staging deployment, keeping the block is the correct answer."],
        ["Change the Disallow: / line in the wildcard group to Allow: /, leaving every other group untouched."],
        ["Fetch /robots.txt and read the wildcard group back, then use Search Console's robots.txt report and confirm it says the home page is allowed."],
        ["Restore the previous robots.txt from the copy you saved."],
        ["robots-merge-plan"],
      ),
    },
  },
  {
    id: "seo.title",
    pillar: "seo",
    severity: "critical",
    title: "The page has a title",
    whyItMatters:
      "The title is the blue line in every search result and the label on every browser tab. Without one, search engines make something up from your page copy.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "A single non-empty <title> was found, at a sensible length.",
      evidence: [ev("element", "Title", "present, 44 characters", "a non-empty title of 15-60 characters", "/root/dom/titles/0", "title")],
    },
    fail: {
      summary: "The page has no <title> element, so search engines and browser tabs have nothing to show.",
      evidence: [ev("element", "Title", "no <title> element in the document head", "one non-empty <title>", "/root/dom/titles", "head > title")],
      fix: fix(
        "Add a <title> to the page head.",
        "XS",
        ["View source and confirm there is genuinely no <title> — a framework may add one after hydration, which search crawlers may or may not see."],
        ["Add a title of 15-60 characters that names what you do and who for."],
        ["View source on the live page and confirm the <title> is there in the served HTML, not only in the rendered DOM."],
        ["Remove the tag you added."],
        ["meta-head"],
      ),
    },
  },
  {
    id: "seo.meta-description",
    pillar: "seo",
    severity: "warning",
    title: "The page has a meta description",
    whyItMatters:
      "It is the grey text under your search result. Google may write its own, but when it uses yours it is because yours was better.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "A meta description was found at a usable length.",
      evidence: [ev("element", "meta description", "present, 128 characters", "120-155 characters", "/root/dom/metas/1", 'meta[name="description"]')],
    },
    fail: {
      summary: "No meta description was found on the page we fetched.",
      evidence: [ev("element", "meta description", "absent", "one meta description of 120-155 characters", "/root/dom/metas", 'meta[name="description"]')],
      fix: fix(
        "Add a meta description.",
        "XS",
        ["Check whether your framework sets one per-page; adding a second would create a duplicate."],
        ["Add one sentence of 120-155 characters describing the page."],
        ["View source on the live page and confirm exactly one meta description element."],
        ["Remove the tag."],
        ["meta-head"],
      ),
    },
  },
  {
    id: "seo.canonical",
    pillar: "seo",
    severity: "warning",
    title: "A canonical URL is declared",
    whyItMatters:
      "Without one, the same page reached with a tracking parameter looks like a different page, and your ranking signals split between them.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "A single self-referencing canonical link was found.",
      evidence: [ev("element", "rel=canonical", "present and same-origin", "one same-origin canonical", "/root/dom/links", 'link[rel="canonical"]')],
    },
    fail: {
      summary: "No canonical link was declared on this page.",
      evidence: [ev("element", "rel=canonical", "absent", "one self-referencing canonical", "/root/dom/links", 'link[rel="canonical"]')],
      fix: fix(
        "Declare a self-referencing canonical URL.",
        "XS",
        ["Decide the one true URL for this page: with or without www, with or without a trailing slash."],
        ["Add <link rel=\"canonical\"> pointing at that URL."],
        ["Reach the page with ?utm_source=test appended and confirm the canonical in the source still points at the clean URL."],
        ["Remove the link element."],
        ["meta-head"],
      ),
    },
  },
  {
    id: "seo.robots-txt",
    pillar: "seo",
    severity: "info",
    title: "robots.txt is served and parseable",
    whyItMatters:
      "Missing robots.txt means 'crawl everything', which is a perfectly good default. It becomes worth having once you have a sitemap to point at.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "robots.txt was fetched and parsed with no errors.",
      evidence: [ev("url", "robots.txt", "HTTP 200, text/plain", "HTTP 200 with a parseable body", "/resources/robots/http/status", "/robots.txt")],
    },
    fail: {
      summary: "No robots.txt is served. That is not a fault on its own, but it means there is nowhere to declare your sitemap.",
      evidence: [ev("url", "robots.txt", "HTTP 404", "HTTP 200 with a parseable body", "/resources/robots/http/status", "/robots.txt")],
      fix: fix(
        "Publish a robots.txt that allows crawling and declares your sitemap.",
        "XS",
        ["Confirm it really 404s rather than returning your app's HTML with a 200."],
        ["Add robots.txt at the web root with a Sitemap: line."],
        ["Fetch /robots.txt and confirm plain text and a 200 status."],
        ["Delete the file; the default is crawl-everything."],
        ["robots"],
      ),
    },
  },
  {
    id: "seo.sitemap-present",
    pillar: "seo",
    severity: "warning",
    title: "A sitemap is published and reachable",
    whyItMatters:
      "A sitemap is how a crawler finds pages nothing links to yet. On a new site with no backlinks, it is most of how you get discovered at all.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "A sitemap was found and returned valid XML.",
      evidence: [ev("url", "sitemap.xml", "HTTP 200, application/xml", "HTTP 200 with parseable XML", "/resources/sitemap/http/status", "/sitemap.xml")],
    },
    fail: {
      summary: "No sitemap was found at /sitemap.xml and none was declared in robots.txt.",
      evidence: [
        ev("url", "sitemap.xml", "HTTP 404", "HTTP 200 with parseable XML", "/resources/sitemap/http/status", "/sitemap.xml"),
        ev("text", "Sitemap directive in robots.txt", "none", "at least one Sitemap: line", "/resources/robots/excerpt"),
      ],
      fix: fix(
        "Publish a sitemap and declare it in robots.txt.",
        "S",
        ["Check whether your framework already generates one at a different path."],
        ["Publish sitemap.xml listing every indexable URL, then add a Sitemap: line to robots.txt."],
        ["Submit it in Search Console → Sitemaps and wait for status 'Success' with a plausible URL count."],
        ["Delete the file, remove the robots line, and remove the Search Console submission."],
        ["sitemap", "robots"],
      ),
    },
  },
  {
    id: "seo.broken-links-sampled",
    pillar: "seo",
    severity: "critical",
    title: "Sampled internal links resolve",
    whyItMatters:
      "A broken internal link wastes crawl budget and dead-ends a visitor. We can only speak for the ones we followed.",
    evidenceMode: "SAMPLED",
    sampled: true,
    pass: {
      summary: "No failures among the internal links we sampled.",
      evidence: [ev("url", "Sampled internal links", "4 of 4 returned 2xx", "every sampled link returns 2xx or an intentional 3xx", "/samples/links")],
    },
    fail: {
      summary: "One of the internal links we sampled returned a 404. This is a sample, not a sitewide audit.",
      evidence: [
        ev("url", "Broken link", "/pricing-old returned HTTP 404", "HTTP 200", "/samples/links/2", 'a[href="/pricing-old"]', '<a href="/pricing-old">Pricing</a>'),
      ],
      fix: fix(
        "Fix or remove the broken internal link.",
        "XS",
        ["Open the link yourself and confirm it is still broken."],
        ["Point the link at the live URL, or remove it."],
        ["Reload the page it is on and click the link — it should land on a real page."],
        ["Restore the previous href."],
      ),
    },
  },
  {
    id: "seo.duplicate-titles-sampled",
    pillar: "seo",
    severity: "warning",
    title: "Sampled pages have distinct titles",
    whyItMatters:
      "Two pages with the same title compete with each other in search results. This is a sample of your pages, not an audit of all of them.",
    evidenceMode: "SAMPLED",
    sampled: true,
    pass: {
      summary: "Every page we sampled had a title of its own.",
      evidence: [ev("element", "Distinct titles", "4 of 4 sampled pages", "a distinct title per page", "/samples/pages", "title")],
    },
    fail: {
      summary:
        "Two of the pages we sampled share a title. That is two of four pages, not a statement about your whole site.",
      evidence: [
        ev("element", "Duplicate title", "\"Acme\" on /features and /about", "a distinct title per page", "/samples/pages/1/dom/titles/0", "title"),
      ],
      fix: fix(
        "Give each page a title that names that page.",
        "S",
        ["List the pages sharing a title. If your framework sets one title in a shared layout, that is the cause."],
        ["Set a per-page title, keeping the brand suffix consistent."],
        ["Fetch each affected URL and read its <title> back; they should all differ."],
        ["Restore the shared title."],
      ),
    },
  },
  {
    id: "security.https-final-url",
    pillar: "security",
    severity: "critical",
    title: "The final URL is served over HTTPS",
    whyItMatters: "Browsers mark plain HTTP as 'Not secure' in the address bar, and every modern browser API is unavailable on it.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "The page we ended up on was served over HTTPS.",
      evidence: [ev("url", "Final URL scheme", "https", "https", "/target/finalUrl")],
    },
    fail: {
      summary: "The page we ended up on was served over plain HTTP.",
      evidence: [ev("url", "Final URL scheme", "http", "https", "/target/finalUrl")],
      fix: fix(
        "Serve the site over HTTPS and redirect HTTP to it.",
        "S",
        ["Confirm a certificate exists for the domain."],
        ["Enable HTTPS at your host and add a permanent redirect from http:// to https://."],
        ["Run `curl -sI http://<host>/` and confirm a 301 to the https:// URL."],
        ["Remove the redirect."],
      ),
    },
  },
  {
    id: "security.hsts",
    pillar: "security",
    severity: "warning",
    title: "Strict-Transport-Security is set",
    whyItMatters:
      "It tells the browser to refuse plain HTTP for this host in future. It closes the gap on the very first request, which the redirect cannot.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "An HSTS header was returned with a max-age of at least a year.",
      evidence: [ev("header", "Strict-Transport-Security", "max-age=31536000; includeSubDomains", "max-age of 31536000 or more", "/root/http/headers/strict-transport-security", "strict-transport-security")],
    },
    fail: {
      summary: "No Strict-Transport-Security header was returned.",
      evidence: [ev("header", "Strict-Transport-Security", "absent", "max-age of 31536000 or more", "/root/http/headers", "strict-transport-security")],
      fix: fix(
        "Add a Strict-Transport-Security response header.",
        "XS",
        ["Confirm every subdomain you own is already HTTPS-only before using includeSubDomains."],
        ["Set Strict-Transport-Security: max-age=31536000; includeSubDomains at the host."],
        ["Run `curl -sI https://<host>/ | grep -i strict-transport` and read the value back."],
        ["Redeploy with max-age=0 for a day, then remove the header — browsers remember the old value otherwise."],
        ["security-headers-vercel", "security-headers-netlify"],
      ),
    },
  },
  {
    id: "security.csp",
    pillar: "security",
    severity: "warning",
    title: "A Content-Security-Policy is present",
    whyItMatters:
      "A CSP limits what a page is allowed to load. Its absence is not an exploitable vulnerability — it is a missing seatbelt, not a crash.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "A Content-Security-Policy header was returned. We did not evaluate whether it is effective.",
      evidence: [ev("header", "Content-Security-Policy", "present", "a policy header, enforcing or report-only", "/root/http/headers/content-security-policy", "content-security-policy")],
    },
    fail: {
      summary: "No Content-Security-Policy header was returned, in either enforcing or report-only form.",
      evidence: [ev("header", "Content-Security-Policy", "absent", "a policy header, enforcing or report-only", "/root/http/headers", "content-security-policy")],
      fix: fix(
        "Start with a report-only policy and watch it before enforcing anything.",
        "M",
        ["List every third-party origin your pages load from — analytics, fonts, video, payments."],
        ["Add Content-Security-Policy-Report-Only with those origins allowed. Do not add an enforcing policy yet."],
        ["Browse the site with DevTools open and read every '[Report Only]' console warning. An empty console after a week of traffic is what tells you it is safe to enforce."],
        ["Remove the header. Report-only blocks nothing, so removing it changes no behaviour."],
        ["security-headers-vercel", "security-headers-netlify"],
      ),
    },
  },
  {
    id: "security.framing",
    pillar: "security",
    severity: "warning",
    title: "The page cannot be framed by another site",
    whyItMatters: "Without this, someone can embed your page invisibly over their own and harvest the clicks.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "Framing is restricted by X-Frame-Options or a CSP frame-ancestors directive.",
      evidence: [ev("header", "X-Frame-Options", "DENY", "DENY or SAMEORIGIN, or CSP frame-ancestors", "/root/http/headers/x-frame-options", "x-frame-options")],
    },
    fail: {
      summary: "Neither X-Frame-Options nor a CSP frame-ancestors directive was returned.",
      evidence: [ev("header", "X-Frame-Options", "absent", "DENY or SAMEORIGIN, or CSP frame-ancestors", "/root/http/headers", "x-frame-options")],
      fix: fix(
        "Restrict who may frame your pages.",
        "XS",
        ["Check whether you deliberately embed your own pages anywhere — DENY would break that."],
        ["Add X-Frame-Options: DENY, or SAMEORIGIN if you embed your own pages."],
        ["Build a test page with an <iframe> pointing at your site and confirm it refuses to render."],
        ["Remove the header."],
        ["security-headers-vercel", "security-headers-netlify"],
      ),
    },
  },
  {
    id: "security.nosniff",
    pillar: "security",
    severity: "warning",
    title: "X-Content-Type-Options: nosniff is set",
    whyItMatters: "It stops the browser second-guessing a file's type, which is how an uploaded image becomes an executed script.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "The nosniff header was returned.",
      evidence: [ev("header", "X-Content-Type-Options", "nosniff", "nosniff", "/root/http/headers/x-content-type-options", "x-content-type-options")],
    },
    fail: {
      summary: "The X-Content-Type-Options header was not returned.",
      evidence: [ev("header", "X-Content-Type-Options", "absent", "nosniff", "/root/http/headers", "x-content-type-options")],
      fix: fix(
        "Add X-Content-Type-Options: nosniff.",
        "XS",
        ["Confirm every file you serve has a correct Content-Type; nosniff turns a wrong one into a visible failure."],
        ["Add the header at the host."],
        ["Run `curl -sI https://<host>/ | grep -i content-type-options`."],
        ["Remove the header."],
        ["security-headers-vercel", "security-headers-netlify"],
      ),
    },
  },
  {
    id: "security.referrer-policy",
    pillar: "security",
    severity: "warning",
    title: "A Referrer-Policy is set",
    whyItMatters: "Without one, the full URL of the page a visitor came from — query string and all — is handed to every third party you load.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "A Referrer-Policy header was returned.",
      evidence: [ev("header", "Referrer-Policy", "strict-origin-when-cross-origin", "a policy no looser than strict-origin-when-cross-origin", "/root/http/headers/referrer-policy", "referrer-policy")],
    },
    fail: {
      summary: "No Referrer-Policy header was returned.",
      evidence: [ev("header", "Referrer-Policy", "absent", "strict-origin-when-cross-origin", "/root/http/headers", "referrer-policy")],
      fix: fix(
        "Add a Referrer-Policy header.",
        "XS",
        ["Check your analytics relies on referrer data — no-referrer would blank it. strict-origin-when-cross-origin does not."],
        ["Add Referrer-Policy: strict-origin-when-cross-origin."],
        ["Run `curl -sI https://<host>/ | grep -i referrer-policy`."],
        ["Remove the header."],
        ["security-headers-vercel", "security-headers-netlify"],
      ),
    },
  },
  {
    id: "security.permissions-policy",
    pillar: "security",
    severity: "info",
    title: "A Permissions-Policy is set",
    whyItMatters: "It switches off browser features the site does not use, so an injected script cannot reach for the camera.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "A Permissions-Policy header was returned.",
      evidence: [ev("header", "Permissions-Policy", "present", "a policy disabling unused features", "/root/http/headers/permissions-policy", "permissions-policy")],
    },
    fail: {
      summary: "No Permissions-Policy header was returned.",
      evidence: [ev("header", "Permissions-Policy", "absent", "a policy disabling unused features", "/root/http/headers", "permissions-policy")],
      fix: fix(
        "Add a Permissions-Policy disabling features you do not use.",
        "XS",
        ["List the browser features you do use: payments, geolocation, camera, microphone."],
        ["Add Permissions-Policy with empty allowlists for everything else."],
        ["Run `curl -sI https://<host>/ | grep -i permissions-policy`, then use each feature you kept and confirm it still works."],
        ["Remove the header."],
        ["security-headers-vercel", "security-headers-netlify"],
      ),
    },
  },
  {
    id: "metadata.open-graph-core",
    pillar: "metadata",
    severity: "warning",
    title: "Open Graph tags are present",
    whyItMatters: "These are what LinkedIn, Slack and WhatsApp read when someone shares your link. Without them the preview is a bare URL.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "og:title, og:description and og:type were all found.",
      evidence: [ev("element", "Open Graph tags", "og:title, og:description, og:type", "all three present", "/root/dom/metas", 'meta[property^="og:"]')],
    },
    fail: {
      summary: "The page has no og:title, og:description or og:type.",
      evidence: [ev("element", "Open Graph tags", "none found", "og:title, og:description and og:type", "/root/dom/metas", 'meta[property^="og:"]')],
      fix: fix(
        "Add the core Open Graph tags.",
        "XS",
        ["Check whether your framework generates them per page already."],
        ["Add og:title, og:description, og:type, og:url and og:site_name to the page head."],
        ["Paste the URL into the LinkedIn Post Inspector and confirm a full card renders."],
        ["Remove the tags, then refresh the Post Inspector so the cached card is dropped."],
        ["meta-head"],
      ),
    },
  },
  {
    id: "metadata.open-graph-image",
    pillar: "metadata",
    severity: "warning",
    title: "A share image is declared",
    whyItMatters: "A link with an image gets meaningfully more clicks than a link without one. This is the cheapest conversion work on the list.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "An og:image was declared and its URL is well-formed.",
      evidence: [ev("element", "og:image", "declared", "a reachable absolute image URL", "/root/dom/metas/2", 'meta[property="og:image"]')],
    },
    fail: {
      summary: "No og:image was declared, so shared links render without a picture.",
      evidence: [ev("element", "og:image", "absent", "a reachable absolute image URL, ideally 1200x630", "/root/dom/metas", 'meta[property="og:image"]')],
      fix: fix(
        "Add a 1200x630 share image and declare it.",
        "S",
        ["Create the image first — declaring one that 404s is worse than declaring none."],
        ["Add og:image with an absolute URL, plus og:image:width, og:image:height and og:image:alt."],
        ["Paste the URL into the LinkedIn Post Inspector and confirm the image appears and is not cropped through your logo."],
        ["Remove the tags and refresh the Post Inspector."],
        ["meta-head"],
      ),
    },
  },
  {
    id: "metadata.twitter-card",
    pillar: "metadata",
    severity: "warning",
    title: "Twitter/X card tags are present",
    whyItMatters: "X falls back to Open Graph, but the card type decides whether your image renders large or as a thumbnail.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "twitter:card was found.",
      evidence: [ev("element", "twitter:card", "summary_large_image", "summary or summary_large_image", "/root/dom/metas", 'meta[name="twitter:card"]')],
    },
    fail: {
      summary: "No twitter:card tag was found.",
      evidence: [ev("element", "twitter:card", "absent", "summary_large_image", "/root/dom/metas", 'meta[name="twitter:card"]')],
      fix: fix(
        "Add twitter:card and its companions.",
        "XS",
        ["Confirm your og:image exists first — the card falls back to it."],
        ["Add twitter:card, twitter:title, twitter:description and twitter:image."],
        ["Paste the link into a draft post on X, without sending, and look at the preview."],
        ["Remove the tags."],
        ["meta-head"],
      ),
    },
  },
  {
    id: "metadata.favicon",
    pillar: "metadata",
    severity: "warning",
    title: "A favicon is declared",
    whyItMatters: "It is the icon in the tab, in the bookmark bar and next to your name in Google's mobile results.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "An icon link was declared.",
      evidence: [ev("element", "rel=icon", "declared", "at least one icon link", "/root/dom/links", 'link[rel="icon"]')],
    },
    fail: {
      summary: "No favicon or apple-touch-icon link was declared.",
      evidence: [ev("element", "rel=icon", "absent", "at least one icon link", "/root/dom/links", 'link[rel="icon"]')],
      fix: fix(
        "Declare a favicon and an Apple touch icon.",
        "XS",
        ["Confirm the icon files exist at the paths you are about to declare."],
        ["Add link rel=icon and link rel=apple-touch-icon to the head."],
        ["Open the site in a fresh browser profile and look at the tab. Favicons cache hard — a normal reload will not show the change."],
        ["Remove the links."],
        ["meta-head"],
      ),
    },
  },
  {
    id: "aeo.structured-data",
    pillar: "aeo",
    severity: "warning",
    title: "The page publishes structured data",
    whyItMatters:
      "Structured data is how an answer engine knows you are a company rather than a page of words. It is not required, and inaccurate schema is worse than none.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "JSON-LD was found and parsed.",
      evidence: [ev("element", "JSON-LD blocks", "1 block, types: Organization", "at least one parseable block", "/root/dom/jsonLd/0", 'script[type="application/ld+json"]')],
    },
    fail: {
      summary: "No JSON-LD was found on the page.",
      evidence: [ev("element", "JSON-LD blocks", "none", "at least one parseable block describing this page", "/root/dom/jsonLd", 'script[type="application/ld+json"]')],
      fix: fix(
        "Add Organization and WebSite schema to the site root.",
        "S",
        ["View source and confirm there is genuinely no JSON-LD, including any your CMS injects."],
        ["Add an Organization block and a WebSite block linked by @id."],
        ["Run the page through validator.schema.org and confirm both items appear with zero errors."],
        ["Delete the script elements."],
        ["json-ld"],
      ),
    },
  },
  {
    id: "aeo.entity-identity",
    pillar: "aeo",
    severity: "warning",
    title: "The site states who it is consistently",
    whyItMatters: "When your name, URL and social profiles agree across the page, an answer engine can cite you by name instead of by URL.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "The organisation name in the title, the schema and the copyright line agree.",
      evidence: [ev("text", "Organisation name", "consistent across title, schema and footer", "a single consistent name", "/root/dom/text/excerpt")],
    },
    fail: {
      summary: "We could not find a consistent organisation identity: no schema, and the title and footer disagree.",
      evidence: [
        ev("text", "Name in title", "one form", "a single consistent name", "/root/dom/titles/0", "title"),
        ev("text", "Name in footer", "a different form", "the same name", "/root/dom/text/excerpt", "footer"),
      ],
      fix: fix(
        "State one name, in one form, everywhere.",
        "S",
        ["Decide the exact legal or trading name you want to be known by."],
        ["Use that exact string in the title, the Organization schema, the footer and your social profiles."],
        ["Search your own brand name and confirm the knowledge panel or AI answer uses the form you chose."],
        ["No rollback needed — this is copy, not configuration."],
        ["json-ld"],
      ),
    },
  },
  {
    id: "aeo.llms-txt",
    pillar: "aeo",
    severity: "info",
    title: "/llms.txt is published",
    whyItMatters:
      "An emerging convention: a plain-language map of the site for AI crawlers. No search engine requires it and its absence costs you nothing in this score.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "/llms.txt was fetched and has the expected shape.",
      evidence: [ev("url", "llms.txt", "HTTP 200, text/plain", "HTTP 200 with a heading and a summary", "/resources/llms/http/status", "/llms.txt")],
    },
    fail: {
      summary: "No /llms.txt is published.",
      evidence: [ev("url", "llms.txt", "HTTP 404", "HTTP 200 with a heading and a summary", "/resources/llms/http/status", "/llms.txt")],
      fix: fix(
        "Publish an llms.txt at the web root.",
        "S",
        ["Confirm it 404s rather than returning your app shell with a 200."],
        ["Write a short Markdown file naming what you do and linking your key pages."],
        ["Fetch /llms.txt and confirm plain text; then ask an assistant to read the URL and describe your company."],
        ["Delete the file. Nothing depends on it."],
        ["llms"],
      ),
    },
  },
  {
    id: "aeo.ai-crawler-rules",
    pillar: "aeo",
    severity: "warning",
    title: "AI crawlers are allowed to read the site",
    whyItMatters:
      "Blocking them is a legitimate choice. We report the state so it is a decision rather than an accident, usually inherited from a template.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "GPTBot, ClaudeBot and PerplexityBot are all allowed by the effective robots rules.",
      evidence: [ev("text", "Effective rule for GPTBot", "allowed", "allowed, unless blocking is intentional", "/resources/robots/excerpt", "/robots.txt")],
    },
    fail: {
      summary: "At least one AI crawler is disallowed by the effective robots rules. If that was deliberate, ignore this.",
      evidence: [
        ev("text", "Effective rule for GPTBot", "Disallow: /", "Allow: / unless blocking is intentional", "/resources/robots/excerpt", "/robots.txt", "User-agent: GPTBot\nDisallow: /"),
      ],
      fix: fix(
        "Decide whether you want to be citable in AI answers, then make robots.txt say so.",
        "XS",
        ["Decide the policy. This is a business decision, not a technical one."],
        ["Add explicit Allow groups for the crawlers you want, above any wildcard Disallow."],
        ["Re-fetch /robots.txt and read the group for GPTBot back."],
        ["Restore the previous robots.txt."],
        ["robots"],
      ),
    },
  },
  {
    id: "analytics.tag-present",
    pillar: "analytics",
    severity: "warning",
    title: "An analytics tag is present in the served HTML",
    whyItMatters: "Without measurement you cannot tell a good week from a lucky one. A tag injected by a tag manager is invisible to us.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "A known analytics signature was found in the served HTML.",
      evidence: [ev("element", "Analytics signature", "plausible.io/js/script.js", "a known analytics script", "/root/dom/scripts/0", "script[src]")],
    },
    fail: {
      summary: "No analytics signature was found in the HTML we were served. A tag injected later by JavaScript would not be visible to us.",
      evidence: [ev("element", "Analytics signature", "none of the known signatures matched", "a known analytics script", "/root/dom/scripts", "script[src]")],
      fix: fix(
        "Install one analytics tool — exactly one.",
        "S",
        ["Check in DevTools → Network whether something is already firing before you add a second."],
        ["Add one tag to the root layout so it loads on every page."],
        ["Visit the site in a private window with your provider's real-time view open and confirm your own visit appears."],
        ["Remove the script from the layout."],
        ["analytics"],
      ),
    },
  },
  {
    id: "analytics.ad-pixels",
    pillar: "analytics",
    severity: "info",
    title: "Advertising and remarketing pixels",
    whyItMatters:
      "An inventory, not a judgement. A pixel being present does not prove it fires, and it certainly does not prove it waits for consent. Weight zero: this never moves your score.",
    evidenceMode: "DEMO_DATA",
    pass: {
      summary:
        "SEEDED DEMO RESULT. Nothing was measured to produce this row: it exists so the report has a live example of the DEMO_DATA evidence mode, which is what seeded evidence must always be labelled as. On a real scan this check reads the served HTML and reports AUTOMATED.",
      evidence: [
        ev("provider", "Seeded value", "demo data, not an observation", "a real observation on a real scan", "/optional/llm"),
      ],
    },
  },
  {
    id: "a11y.image-alt",
    pillar: "a11y",
    severity: "critical",
    title: "Images carry alt text",
    whyItMatters:
      "A screen reader reads the file name when alt is missing. We cannot judge whether an empty alt is correct — a decorative image should have one.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "Every image in the served HTML has an alt attribute.",
      evidence: [ev("element", "Images missing alt", 0, 0, "/root/dom/images", "img")],
    },
    fail: {
      summary: "One image in the served HTML has no alt attribute at all.",
      evidence: [
        ev("element", "Images missing alt", 1, 0, "/root/dom/images/0", "img.hero", '<img src="/hero.png" class="hero">'),
      ],
      fix: fix(
        "Give every image an alt attribute.",
        "XS",
        ["Decide for each image whether it carries meaning or is decorative."],
        ["Add descriptive alt text to meaningful images; alt=\"\" to purely decorative ones."],
        ["Re-run the scan, or use a browser extension that highlights images without alt."],
        ["Remove the attributes you added."],
      ),
    },
  },
  {
    id: "a11y.form-labels",
    pillar: "a11y",
    severity: "critical",
    title: "Form controls have labels",
    whyItMatters:
      "An unlabelled input is read aloud as 'edit text, blank'. It also loses you conversions from everyone using autofill.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "Every form control in the served HTML is associated with a label.",
      evidence: [ev("element", "Unlabelled controls", 0, 0, "/root/dom/forms", "form input")],
    },
    fail: {
      summary: "A form control has no label, no aria-label and no aria-labelledby.",
      evidence: [
        ev("element", "Unlabelled control", "input[name=email]", "a label, aria-label or aria-labelledby", "/root/dom/forms/0/controls/0", "form input[name=email]", '<input name="email" type="email" required>'),
      ],
      fix: fix(
        "Associate a visible label with every control.",
        "XS",
        ["Confirm the control really has no label — a placeholder is not a label."],
        ["Add a <label for> matching the input's id, or an aria-label if the design has no visible label."],
        ["Tab to the field with a screen reader running and confirm it announces the label."],
        ["Remove the label you added."],
      ),
    },
    notApplicable: { reason: "This page has no form controls, so there is nothing to label." },
  },
  {
    id: "trust.business-identity",
    pillar: "trust",
    severity: "warning",
    title: "The site says who is behind it",
    whyItMatters:
      "We can see whether a company name, an address or a contact route is printed on the page. Whether any of it is TRUE is not something a fetch can establish, so the answer comes from a human reading the page.",
    evidenceMode: "MANUAL_REVIEW",
    gate: MANUAL_GATE,
    pass: {
      summary:
        "An operator read the page and confirmed the business identity is stated and matches the company register entry.",
      evidence: [
        ev("text", "Reviewed by", "operator, manual review", "a human confirmation", "/root/dom/text/excerpt", "footer"),
      ],
    },
    unknown: {
      summary:
        "This one is answered by a person, not by the scan. It is on your manual checklist: we can find the words on the page, but we cannot verify that the company they name is real or that the address is current.",
      evidence: [ev("collection_error", "Human review", "not performed", "a human confirmation", "/capabilities/dom.rendered")],
    },
  },
  {
    id: "mobile.viewport-meta",
    pillar: "mobile",
    severity: "critical",
    title: "A viewport meta tag is present",
    whyItMatters:
      "Without it a phone renders the page at desktop width and shrinks it, so your text is unreadable before anyone has scrolled.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "A viewport meta tag was found allowing sensible scaling.",
      evidence: [ev("element", "viewport", "width=device-width, initial-scale=1", "width=device-width with scaling allowed", "/root/dom/metas/0", 'meta[name="viewport"]')],
    },
    fail: {
      summary: "No viewport meta tag was found.",
      evidence: [ev("element", "viewport", "absent", "width=device-width, initial-scale=1", "/root/dom/metas", 'meta[name="viewport"]')],
      fix: fix(
        "Add the viewport meta tag.",
        "XS",
        ["Confirm it is genuinely absent from the served HTML."],
        ["Add <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"> to the head."],
        ["Open the site on a real phone and confirm text is readable without pinching."],
        ["Remove the tag."],
        ["meta-head"],
      ),
    },
  },
  {
    id: "cro.primary-cta",
    pillar: "cro",
    severity: "warning",
    title: "There is an obvious primary action",
    whyItMatters:
      "We can see whether a call-to-action exists in the markup. Whether it is above the fold on a phone is a manual check.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "At least one call-to-action-shaped link or button was found.",
      evidence: [ev("element", "CTA candidates", 2, "at least one", "/root/dom/links", "a.button")],
    },
    fail: {
      summary: "We found no link or button whose text reads like a primary action.",
      evidence: [ev("element", "CTA candidates", 0, "at least one", "/root/dom/links", "a, button")],
      fix: fix(
        "Give the page one obvious next step.",
        "S",
        ["Decide what the single most valuable action is. One, not three."],
        ["Add a prominent link or button whose label names the action: 'Start free trial', not 'Learn more'."],
        ["Show the page to someone who has not seen it and ask what they are meant to do. Five seconds, no prompting."],
        ["Remove the element."],
      ),
    },
  },
  {
    id: "trust.privacy-policy-link",
    pillar: "trust",
    severity: "warning",
    title: "A privacy policy is linked",
    whyItMatters:
      "This site has forms or tracking, which makes a policy applicable. We can see the link; we cannot judge whether the policy is legally sufficient.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "A privacy policy link was found on the page.",
      evidence: [ev("url", "Privacy link", "/privacy", "a link to a privacy policy", "/root/dom/links/3", 'footer a[href="/privacy"]')],
    },
    fail: {
      summary: "We found no privacy-policy link on this page, and this site has a form or tracking on it.",
      evidence: [ev("url", "Privacy link", "no link matching /privacy on the page", "a link to a privacy policy", "/root/dom/links", "footer a")],
      fix: fix(
        "Publish a privacy policy and link it from every page.",
        "M",
        ["Check whether one already exists but is simply not linked — the fix would then be the link."],
        ["Publish the policy and add the link to the shared footer."],
        ["Load the home page and the page with the form, and confirm the footer link resolves to 200."],
        ["Unpublish the page and remove the link."],
        ["privacy-policy-template"],
      ),
    },
  },
  {
    id: "trust.terms-link",
    pillar: "trust",
    severity: "warning",
    title: "Terms of service are linked",
    whyItMatters: "Whether terms are needed depends on your business. This check reads commercial signals in your markup and can be wrong in both directions.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "A terms link was found on the page.",
      evidence: [ev("url", "Terms link", "/terms", "a link to terms of service", "/root/dom/links/4", 'footer a[href="/terms"]')],
    },
    fail: {
      summary: "We found commercial language on this page but no terms link on it.",
      evidence: [ev("url", "Terms link", "no link matching /terms on the page", "a link to terms of service", "/root/dom/links", "footer a")],
      fix: fix(
        "Publish terms of service and link them.",
        "M",
        ["Decide whether you actually need them: an informational site often does not; anything taking payment does."],
        ["Publish the terms and link them from the footer and from your checkout."],
        ["Confirm the footer link resolves to 200 and is visible on the page where money is taken."],
        ["Unpublish and remove the links."],
        ["terms-template"],
      ),
    },
    notApplicable: { reason: "We found no commercial or transactional signals on this site, so terms are not applicable." },
  },
  {
    id: "trust.not-found-status",
    pillar: "trust",
    severity: "warning",
    title: "A missing page returns a real 404",
    whyItMatters:
      "When every URL returns 200, every broken link looks like a real page. Google calls this a soft 404 and it quietly drains your crawl budget.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "A URL that does not exist returned a 404 status.",
      evidence: [ev("url", "Probe status", 404, "404 or 410", "/samples/trust404/http/status", "/preflight-probe-4f2a")],
    },
    fail: {
      summary: "A URL that does not exist returned HTTP 200 instead of a 404. This is a soft 404.",
      evidence: [ev("url", "Probe status", 200, "404 or 410", "/samples/trust404/http/status", "/preflight-probe-4f2a")],
      fix: fix(
        "Return a real 404 status for URLs that do not exist.",
        "S",
        ["Find out where the 200 comes from: a catch-all route, an SPA rewrite, or a CMS fallback."],
        ["Narrow the rewrite, or add a proper not-found handler that sets the status."],
        ["Run `curl -o /dev/null -s -w \"%{http_code}\" https://<host>/does-not-exist` and read 404."],
        ["Restore the previous rewrite."],
        ["not-found-page"],
      ),
    },
  },
  {
    id: "performance.scanner-ttfb",
    pillar: "performance",
    severity: "warning",
    title: "Time to first byte from our scanner",
    whyItMatters:
      "One request from one region at one moment. It is a smoke signal, not a measurement of what your users experience.",
    evidenceMode: "AUTOMATED",
    pass: {
      summary: "The first byte arrived comfortably inside our threshold.",
      evidence: [ev("metric", "TTFB", 210, "under 800 ms", "/root/http/timingMs/ttfb")],
    },
    fail: {
      summary: "The first byte took longer than our 800 ms threshold, measured once, from one region.",
      evidence: [ev("metric", "TTFB", 1480, "under 800 ms", "/root/http/timingMs/ttfb")],
      fix: fix(
        "Find out why the server takes over a second to start answering.",
        "M",
        ["Measure again from two regions before changing anything — one sample proves very little."],
        ["Look for an uncached database query on the home page, a cold serverless start, or an origin with no CDN in front of it."],
        ["Re-measure from the same region and confirm the median TTFB is under 800 ms across several requests."],
        ["Revert the change; TTFB work is usually a config change with a one-line rollback."],
      ),
    },
  },
  {
    id: "performance.psi-lab-lcp",
    pillar: "performance",
    severity: "critical",
    title: "Largest Contentful Paint (PageSpeed lab)",
    whyItMatters:
      "A lab metric from Google's own test environment. It is not your users' experience, but it is reproducible and it is what Lighthouse scores you on.",
    evidenceMode: "OPTIONAL",
    gate: OPTIONAL_GATE,
    pass: {
      summary: "Lab LCP was inside the good threshold.",
      evidence: [ev("metric", "Lab LCP", 2100, "under 2500 ms", "/optional/psi/metrics/largest-contentful-paint")],
    },
    fail: {
      summary: "Lab LCP was above the 2.5 second threshold in Google's test environment.",
      evidence: [ev("metric", "Lab LCP", 4300, "under 2500 ms", "/optional/psi/metrics/largest-contentful-paint")],
      fix: fix(
        "Make the largest element on screen arrive sooner.",
        "M",
        ["Open the PageSpeed report and read which element it identified as the LCP element. It is usually the hero image."],
        ["Preload that image, serve it in a modern format at the size it is displayed, and remove loading=\"lazy\" from it."],
        ["Re-run PageSpeed Insights and confirm lab LCP is under 2.5 s and the LCP element is the one you optimised."],
        ["Revert the image change."],
      ),
    },
    unknown: {
      summary: "No PageSpeed key is configured for this deployment, so no lab measurement was taken. This lowers coverage, never your score.",
      evidence: [ev("collection_error", "PageSpeed Insights", "not run", "a lab measurement", "/capabilities/psi")],
    },
  },
  {
    id: "stack.builder-fingerprint",
    pillar: "stack",
    severity: "info",
    title: "Which tool built this site",
    whyItMatters:
      "Diagnostic only, weight zero, never scored. It decides which dialect your fix prompts are written in, and it is a heuristic — we say so when we are unsure.",
    evidenceMode: "AUTOMATED",
    weight: 0,
    pass: {
      summary: "We identified the builder from its own asset signatures.",
      evidence: [ev("element", "Builder signature", "matched", "a recognised builder, or an honest 'unknown'", "/root/dom/scripts/0", "script[src]")],
    },
  },
];

export const DEMO_CHECK_BY_ID: ReadonlyMap<string, DemoCheckTemplate> = new Map(
  DEMO_CHECKS.map((template) => [template.id, template]),
);

/* -------------------------------------------------------------------------- */
/* Materialising one result                                                    */
/* -------------------------------------------------------------------------- */

function durationFor(template: DemoCheckTemplate): number {
  // Fixed, derived from the id, so the same catalog always reports the same
  // timings — a demo report that fidgets between reads is not evidence.
  let total = 0;
  for (const character of template.id) total = (total + character.charCodeAt(0)) % 37;
  return 2 + total;
}

export function buildDemoCheckResult(
  template: DemoCheckTemplate,
  state: CheckState,
): CheckResult {
  const base = {
    schemaVersion: "check-result/1" as const,
    checkId: template.id,
    checkVersion: 1,
    pillar: template.pillar,
    severity: template.severity,
    weight: resolveWeight(template.severity, template.weight),
    title: template.title,
    whyItMatters: template.whyItMatters,
    durationMs: durationFor(template),
  };

  const scope =
    template.sampled === true
      ? ({ evidenceMode: "SAMPLED", sampling: PAGE_SAMPLING } as const)
      : ({
          evidenceMode: template.evidenceMode as Exclude<EvidenceMode, "SAMPLED">,
          sampling: null,
        } as const);

  switch (state) {
    case "PASS":
      return {
        ...base,
        ...scope,
        summary: template.pass.summary,
        evidence: template.pass.evidence,
        state: "PASS",
        confirmation: null,
        gate: null,
        notApplicableReason: null,
        fix: null,
      };
    case "FAIL": {
      const failure = template.fail;
      if (failure === undefined) {
        throw new Error(`Demo check ${template.id} has no FAIL copy — fix the catalog, do not invent one.`);
      }
      return {
        ...base,
        ...scope,
        summary: failure.summary,
        evidence: failure.evidence,
        state: "FAIL",
        confirmation: template.confirmation ?? "INFERRED",
        gate: null,
        notApplicableReason: null,
        fix: failure.fix,
      };
    }
    case "UNKNOWN": {
      const unknown = template.unknown;
      return {
        ...base,
        ...scope,
        summary:
          unknown?.summary ??
          "We did not gather the evidence this check needs, so we have not guessed. This lowers coverage, never the score.",
        evidence: unknown?.evidence ?? [],
        state: "UNKNOWN",
        confirmation: null,
        gate: template.gate ?? PREREQ_GATE,
        notApplicableReason: null,
        fix: null,
      };
    }
    case "NOT_APPLICABLE":
      return {
        ...base,
        ...scope,
        summary: "This check does not apply to this site, so it is excluded from both the score and the coverage denominator.",
        evidence: [],
        state: "NOT_APPLICABLE",
        confirmation: null,
        gate: null,
        notApplicableReason:
          template.notApplicable?.reason ?? "Nothing on this site makes this check applicable.",
        fix: null,
      };
  }
}

/** Materialise a whole result set: every catalog check, PASS unless overridden. */
export function buildDemoCheckResults(
  overrides: Readonly<Record<string, CheckState>>,
): readonly CheckResult[] {
  return DEMO_CHECKS.map((template) =>
    buildDemoCheckResult(template, overrides[template.id] ?? "PASS"),
  );
}
