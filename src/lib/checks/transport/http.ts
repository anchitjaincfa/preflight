// src/lib/checks/transport/http.ts
// Catalog HTTP-001..004 and HTML-001.
//
// These are the facts of the one root request: did it answer, did it answer over
// HTTPS, how many hops did it take, was it labelled as HTML, and was there any
// actual content in the HTML we received. One request cannot establish uptime and
// the copy says so; a timeout is UNKNOWN, never a failure.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CheckDefinition,
  CheckResult,
  EvidenceItem,
  FixPlan,
  JsonValue,
  ScanSnapshot,
} from "@/contracts/scanner";
import {
  HEAD_REQUIREMENTS,
  ROOT_HTTP_REQUIREMENTS,
  ambiguousGate,
  evidenceItem,
  failResult,
  gatedResult,
  htmlContext,
  httpContext,
  isHttps,
  normText,
  passResult,
  plural,
  pointerAnchor,
  unknownResult,
  unmetCapability,
} from "./shared";

const HTML_CONTENT_TYPES = ["text/html", "application/xhtml+xml", "application/xhtml"];

function hopChain(snapshot: Readonly<ScanSnapshot>): JsonValue {
  const page = snapshot.root;
  if (page === null) return [];
  return page.http.redirects.map((hop) => ({
    from: hop.from,
    status: hop.status,
    location: hop.location,
    to: hop.to,
  }));
}

/* ------------------------------------------------------------------ *
 * HTTP-001 — infrastructure.http-reachable (blocker)
 * ------------------------------------------------------------------ */

const REACHABLE_FIX: FixPlan = {
  summary:
    "Get the home page answering with a 200 again — this is the one failure that stops everything else on this report from mattering.",
  effort: "M",
  precheck: [
    "Open the URL yourself in a private browser window and note the exact status and any error text you see.",
    "Open your hosting dashboard (Vercel, Netlify, Lovable, Webflow, Framer, Cloudflare) and look at the most recent deployment: did the last build succeed, and is that the build being served?",
    "Check that the domain is still pointed at that project and that the domain registration has not lapsed.",
    "Write down the deployment ID that is live right now, before you change anything, so you can put it back.",
  ],
  apply: [
    "If the latest deploy failed, promote the last known-good deployment rather than pushing a new commit — that is the fastest route back to a working page.",
    "If the build succeeded but the page still errors, read the runtime logs for the failing request. A missing environment variable on the server is the most common cause after a Lovable or v0 project is moved to a new host.",
    "If the domain no longer resolves to your project, re-add it in the hosting dashboard and wait for the DNS record to propagate before testing again.",
  ],
  verify: [
    "Load the URL in a private window and confirm you get the real page with a 200 status.",
    "Load it once more from a phone on mobile data, so you are not reading a cached copy.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Promote the deployment ID you noted in the precheck step back to production. Nothing in this fix changes your code.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateReachable(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "infrastructure.http-reachable",
    catalogId: "HTTP-001",
    pillar: "infrastructure",
    severity: "blocker",
    title: "The home page answers a normal request",
    whyItMatters:
      "If the address in your ads, your email signature and your investor deck does not return a page, every other improvement in this report is worth nothing. This is one of only two findings we allow to cap your score, and we only do it when we watched the failure happen.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...shared,
        evidence: [],
        gatedSummary:
          "We could not complete a request to your home page, so we are not calling it broken — we are calling it unknown.",
      },
      context.outcome,
    );
  }

  const { page, http } = context;
  const evidence: EvidenceItem[] = [
    evidenceItem(
      "url",
      "Final response for the home page",
      { requestedUrl: http.requestedUrl, finalUrl: http.finalUrl, status: http.status },
      "A 2xx status from the URL you gave us",
      pointerAnchor(snapshot, "/root/http/status", http.finalUrl),
    ),
    evidenceItem(
      "url",
      "Redirect hops we followed",
      hopChain(snapshot),
      "The shortest chain that reaches your real page",
      pointerAnchor(snapshot, "/root/http/redirects", http.requestedUrl),
    ),
  ];

  if (http.status >= 200 && http.status < 300) {
    return passResult(snapshot, {
      ...shared,
      summary: `We requested ${http.requestedUrl} and got HTTP ${http.status} from ${http.finalUrl}. That is one successful request from our scanner at one moment in time — it is not a measurement of uptime, which needs monitoring over days.`,
      evidence,
    });
  }

  if (http.status >= 300 && http.status < 400) {
    return unknownResult(snapshot, {
      ...shared,
      summary: `The navigation ended on a ${http.status} redirect at ${http.finalUrl} rather than on a page, which usually means a redirect loop or a hop we were not able to follow. We will not call a site broken without seeing where it finally lands.`,
      evidence,
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "http.root",
          `the chain ended on a ${http.status} redirect instead of on a page`,
        ),
      ]),
    });
  }

  if (page.dom !== null) {
    evidence.push(
      evidenceItem(
        "text",
        "What the error response contained",
        { documentKind: page.dom.documentKind, words: page.dom.text.wordCount },
        "Your real home page",
        pointerAnchor(snapshot, "/root/dom/documentKind", http.finalUrl),
      ),
    );
  }

  const family =
    http.status >= 500 ? "your server returned an error" : "the page was not found or was refused";
  return failResult(snapshot, {
    ...shared,
    summary: `${http.requestedUrl} returned HTTP ${http.status} — ${family}. We saw this directly, so it is a confirmed failure rather than an inference.`,
    confirmation: "CONFIRMED",
    fix: REACHABLE_FIX,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * HTTP-002 — security.https-final-url (critical)
 * ------------------------------------------------------------------ */

const HTTPS_FIX: FixPlan = {
  summary: "Serve the site over HTTPS and redirect every plain http:// request to it.",
  effort: "S",
  precheck: [
    "Check whether a certificate already exists for the domain in your hosting dashboard — on Vercel, Netlify, Cloudflare Pages, Webflow and Framer it is issued automatically and may simply not be switched on.",
    "Confirm the domain's DNS points at that host, because certificate issuance fails quietly when it does not.",
    "Note whether you already have a redirect rule for http, so you can restore it.",
  ],
  apply: [
    "Turn on the host's automatic certificate for the domain and wait for it to report as issued.",
    'Enable the host\'s "force HTTPS" or "always use HTTPS" setting so http:// requests get a 301 to https://.',
    "If you write your own redirects, add a single 301 from http://host/* to https://host/$1 — do not introduce a second hop.",
  ],
  verify: [
    "Request the plain http:// address and confirm you get exactly one 301 straight to the https:// address.",
    "Load the https:// address and confirm the browser shows a padlock with no warning.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    'Switch the "force HTTPS" setting back off. The certificate can stay — leaving it in place breaks nothing.',
  ],
  artifactKinds: ["fix_prompt", "config_snippet"],
};

function evaluateHttpsFinalUrl(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.https-final-url",
    catalogId: "HTTP-002",
    pillar: "security",
    severity: "critical",
    title: "The page we landed on is served over HTTPS",
    whyItMatters:
      "Browsers label plain http:// pages “Not secure” right next to the address, and anything typed into a form on one can be read in transit. Visitors who see that warning on a page asking for their email tend to leave, and search engines prefer the secure version of a page.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We never reached a final URL to check." },
      context.outcome,
    );
  }

  const { http } = context;
  const secure = isHttps(http.finalUrl);
  const downgraded = http.redirects.some((hop) => isHttps(hop.from) && !isHttps(hop.to));

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "url",
      "Scheme of the URL we ended on",
      { finalUrl: http.finalUrl, scheme: http.finalUrl.split(":")[0] ?? null },
      "https",
      pointerAnchor(snapshot, "/root/http/finalUrl", http.finalUrl),
    ),
    evidenceItem(
      "url",
      "Redirect hops we followed",
      hopChain(snapshot),
      "No hop that moves from https back to http",
      pointerAnchor(snapshot, "/root/http/redirects", http.requestedUrl),
    ),
  ];

  if (!secure) {
    return failResult(snapshot, {
      ...shared,
      summary: `We finished at ${http.finalUrl}, which is plain http. Visitors will see a “Not secure” warning in the address bar. This says nothing about the other pages on your site — we only requested this one.`,
      confirmation: "CONFIRMED",
      fix: HTTPS_FIX,
      evidence,
    });
  }

  if (downgraded) {
    return failResult(snapshot, {
      ...shared,
      summary:
        "We ended on an https URL, but one hop on the way there dropped from https back to http before coming back. That intermediate hop is the moment at which a network in between can read or alter the response.",
      confirmation: "CONFIRMED",
      fix: HTTPS_FIX,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The page we landed on is ${http.finalUrl}, served over HTTPS with no downgrade on the way. We requested this one URL only, so this does not prove that every page and every link on the site is HTTPS.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * HTTP-003 — infrastructure.redirect-chain (warning)
 * ------------------------------------------------------------------ */

const MAX_HOPS = 2;

const REDIRECT_FIX: FixPlan = {
  summary:
    "Collapse the redirect chain so the address people type reaches the real page in one hop.",
  effort: "S",
  precheck: [
    "Write the chain down exactly as this report shows it, so you can see which rule is responsible for each hop.",
    "Find where each rule lives: your registrar's forwarding, your DNS provider's redirect, your host's domain settings, and any rule in your own config file.",
    "Screenshot every rule before you touch it.",
  ],
  apply: [
    "Pick one canonical destination — apex or www, and https — and make every other variant point straight at it.",
    "Change the first rule in the chain so it sends visitors directly to that final URL instead of to the next intermediate one.",
    "Delete only the rules that have become unreachable; leave everything else alone.",
  ],
  verify: [
    "Request each variant of the address and confirm each one takes a single hop to the canonical URL.",
    "Confirm that no variant now returns a 404.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Restore the rules from the screenshots you took. Redirect rules are configuration, not code, so this is reversible in minutes.",
  ],
  artifactKinds: ["fix_prompt", "config_snippet"],
};

function evaluateRedirectChain(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "infrastructure.redirect-chain",
    catalogId: "HTTP-003",
    pillar: "infrastructure",
    severity: "warning",
    title: "Getting to the home page takes as few hops as possible",
    whyItMatters:
      "Every redirect adds a round trip before anything renders, which is felt most on a phone on mobile data. Long chains also dilute the ranking value of links pointing at your older addresses, and each extra rule is one more thing that can break.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...shared,
        evidence: [],
        gatedSummary: "We never completed the navigation to your home page.",
      },
      context.outcome,
    );
  }

  const { http } = context;
  const hops = http.redirects;
  const destinations = hops.map((hop) => normText(hop.to));
  const looped = new Set(destinations).size !== destinations.length;

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "url",
      "Redirect hops we followed",
      hopChain(snapshot),
      `At most ${MAX_HOPS} hops from the submitted URL to the page`,
      pointerAnchor(snapshot, "/root/http/redirects", http.requestedUrl),
    ),
    evidenceItem(
      "metric",
      "Number of hops",
      hops.length,
      `<= ${MAX_HOPS}`,
      pointerAnchor(snapshot, "/root/http/redirects"),
    ),
  ];

  if (looped) {
    return failResult(snapshot, {
      ...shared,
      summary: `The chain from ${http.requestedUrl} visits the same address twice, so two of your redirect rules are handing visitors back and forth. We only tested the URL you submitted; other paths on the site may behave differently.`,
      confirmation: "CONFIRMED",
      fix: REDIRECT_FIX,
      evidence,
    });
  }

  if (hops.length > MAX_HOPS) {
    return failResult(snapshot, {
      ...shared,
      summary: `It took ${hops.length} redirects to get from ${http.requestedUrl} to ${http.finalUrl}. Two is the most that should ever be needed — usually http to https, then apex to www or the reverse.`,
      confirmation: "CONFIRMED",
      fix: REDIRECT_FIX,
      evidence,
    });
  }

  const description =
    hops.length === 0
      ? "went straight to the page with no redirect at all"
      : `took ${hops.length} ${plural(hops.length, "hop")} to reach ${http.finalUrl}`;

  return passResult(snapshot, {
    ...shared,
    summary: `The URL you submitted ${description}. This describes only the navigation we performed; other entry points, such as old campaign URLs, are not covered.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * HTTP-004 — infrastructure.html-content-type (critical)
 * ------------------------------------------------------------------ */

const CONTENT_TYPE_FIX: FixPlan = {
  summary: 'Send the home page with a Content-Type of "text/html; charset=utf-8".',
  effort: "S",
  precheck: [
    "Note the Content-Type this report shows, so you can compare after the change.",
    "Find what is serving the page: your framework, a static host's rules file, a reverse proxy, or a rewrite rule you added.",
    "Check whether a rewrite is accidentally serving a file — a JSON file, a text file, an unprocessed template — at the site root.",
  ],
  apply: [
    "If a rewrite rule is serving the wrong file at /, point it at your real HTML entry point.",
    "If your host lets you set headers, add Content-Type: text/html; charset=utf-8 for the document route only — do not apply it to your API routes or your assets.",
    "Leave existing headers in place. You are correcting one value, not replacing the set.",
  ],
  verify: [
    "Request the home page and confirm the Content-Type header now names HTML.",
    "Confirm the page still renders and that your API routes still return their own content types.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Remove the header rule you added, or restore the previous rewrite. Nothing else changes.",
  ],
  artifactKinds: ["fix_prompt", "config_snippet"],
};

function evaluateContentType(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "infrastructure.html-content-type",
    catalogId: "HTTP-004",
    pillar: "infrastructure",
    severity: "critical",
    title: "The home page is labelled as an HTML document",
    whyItMatters:
      "The Content-Type header is how a browser and a search crawler decide whether the bytes they just received are a web page. Labelled wrongly, the page can be shown as plain text or downloaded as a file, and crawlers will not index it at all.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We have no response headers for the home page." },
      context.outcome,
    );
  }

  const { page, http } = context;
  const declared = normText(http.contentType);
  const documentKind = page.dom?.documentKind ?? null;
  const doctypeReason =
    page.dom?.classificationReasons.find((reason) => reason.toLowerCase().includes("doctype")) ??
    null;

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "header",
      "Content-Type on the home page",
      { contentType: http.contentType, status: http.status },
      "text/html; charset=utf-8",
      pointerAnchor(snapshot, "/root/http/contentType", "content-type"),
    ),
    evidenceItem(
      "text",
      "How the parser classified the body",
      { documentKind, doctypeReason },
      "An HTML document with a doctype",
      pointerAnchor(snapshot, "/root/dom/documentKind", http.finalUrl),
    ),
  ];

  if (declared.length === 0) {
    return unknownResult(snapshot, {
      ...shared,
      summary:
        "The response arrived without a Content-Type header at all. Browsers will guess, and different browsers guess differently — but a missing header is not proof that the page is broken, so we are not scoring it as one.",
      evidence,
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "http.root",
          "the response carried no Content-Type header for us to read",
        ),
      ]),
    });
  }

  const isHtml = HTML_CONTENT_TYPES.some((type) => declared.startsWith(type));

  if (!isHtml) {
    const contradiction =
      documentKind === "contentful_html"
        ? ", even though the body we received is a normal HTML document"
        : "";
    return failResult(snapshot, {
      ...shared,
      summary: `Your home page is being sent as "${http.contentType}" rather than as HTML${contradiction}. Search crawlers will not treat it as a page to index.`,
      confirmation: "CONFIRMED",
      fix: CONTENT_TYPE_FIX,
      evidence,
    });
  }

  const charsetNote = declared.includes("charset=")
    ? ""
    : ", though it does not declare a character set — adding charset=utf-8 removes any ambiguity about accented characters and emoji";

  return passResult(snapshot, {
    ...shared,
    summary: `The home page is served as "${http.contentType}"${charsetNote}. This is the header only; whether the markup inside is well formed is a separate question.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * HTML-001 — infrastructure.html-substance (info, weight 0)
 * ------------------------------------------------------------------ */

function evaluateHtmlSubstance(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "infrastructure.html-substance",
    catalogId: "HTML-001",
    pillar: "infrastructure",
    severity: "info",
    title: "What was actually in the HTML we were served",
    whyItMatters:
      "This measurement decides how much of the rest of the report we are allowed to answer. If your page builds itself in the browser, the HTML that a search crawler or a link preview receives is nearly empty, and we mark the checks that depend on page content as unknown rather than inventing a verdict.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not read the HTML of your home page." },
      context.outcome,
    );
  }

  const { dom } = context;
  const externalScripts = dom.scripts.filter((script) => script.src !== null).length;
  const inlineScripts = dom.scripts.length - externalScripts;
  const chars = dom.text.textContentChars;
  const scriptTagsPerHundredChars =
    chars === 0 ? null : Number(((dom.scripts.length * 100) / chars).toFixed(4));

  const counts: JsonValue = {
    documentKind: dom.documentKind,
    classificationReasons: [...dom.classificationReasons],
    textContentChars: chars,
    wordCount: dom.text.wordCount,
    headings: dom.headings.length,
    links: dom.links.length,
    images: dom.images.length,
    forms: dom.forms.length,
    scripts: { total: dom.scripts.length, external: externalScripts, inline: inlineScripts },
    stylesheets: dom.stylesheets.length,
    jsonLdBlocks: dom.jsonLd.length,
    scriptTagsPerHundredTextChars: scriptTagsPerHundredChars,
    parserCapsApplied: { ...dom.capsApplied },
  };

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "metric",
      "What the served HTML contained",
      counts,
      "Enough text and structure in the HTML itself for crawlers and link previews to read",
      pointerAnchor(snapshot, "/root/dom", "document"),
    ),
  ];

  if (dom.documentKind === "spa_shell") {
    return passResult(snapshot, {
      ...shared,
      summary: `The HTML we received is a JavaScript shell: ${dom.text.wordCount} ${plural(dom.text.wordCount, "word")} of text and ${dom.scripts.length} script ${plural(dom.scripts.length, "tag")}. Your visitors will see the real page because their browser runs the JavaScript, but the HTML that crawlers, link previews and this scanner receive does not contain your content. Every check below that needs page content is therefore reported as unknown, not as a failure.`,
      evidence,
    });
  }

  const capped = Object.entries(dom.capsApplied)
    .filter(([, applied]) => applied)
    .map(([key]) => key);
  const cappedNote =
    capped.length === 0
      ? ""
      : ` We stopped counting ${capped.join(", ")} at our parser limit, so those counts are floors rather than totals.`;

  return passResult(snapshot, {
    ...shared,
    summary: `The served HTML contains ${dom.text.wordCount} ${plural(dom.text.wordCount, "word")} of text, ${dom.headings.length} ${plural(dom.headings.length, "heading")}, ${dom.links.length} ${plural(dom.links.length, "link")} and ${dom.scripts.length} script ${plural(dom.scripts.length, "tag")}. That is enough for the content checks in this report to run against real markup.${cappedNote} This is a description, not a grade — it never moves your score.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * Definitions
 * ------------------------------------------------------------------ */

export const httpChecks: readonly CheckDefinition[] = [
  {
    id: "infrastructure.http-reachable",
    version: 1,
    pillar: "infrastructure",
    severity: "blocker",
    weight: resolveWeight("blocker"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateReachable,
  },
  {
    id: "security.https-final-url",
    version: 1,
    pillar: "security",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateHttpsFinalUrl,
  },
  {
    id: "infrastructure.redirect-chain",
    version: 1,
    pillar: "infrastructure",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateRedirectChain,
  },
  {
    id: "infrastructure.html-content-type",
    version: 1,
    pillar: "infrastructure",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateContentType,
  },
  {
    id: "infrastructure.html-substance",
    version: 1,
    pillar: "infrastructure",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateHtmlSubstance,
  },
];
