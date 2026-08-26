// src/lib/checks/experience/trust.ts
// Catalog TRUST-001 .. TRUST-004 and TRUST-404.
//
// Honesty boundary that matters more here than anywhere else in the product:
// a link labelled "Privacy" existing in the footer is NOT legal sufficiency, and
// its absence is NOT a legal violation. Whether you need a privacy policy or
// terms, and what they must say, depends on your jurisdiction, your users and
// what you collect. We report launch hygiene and we never render a compliance
// verdict. Nothing in this file may claim, or deny, compliance with any law.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CapabilityRequirement,
  CheckDefinition,
  CheckResult,
  DomFacts,
  JsonValue,
  ScanSnapshot,
} from "@/contracts/scanner";
import {
  BODY_REQUIREMENTS,
  ambiguousGate,
  containsAny,
  evidenceItem,
  failResult,
  gatedResult,
  hasCookieBannerSignature,
  hasHeader,
  hasTrackingSignature,
  htmlContext,
  linkHref,
  matchedNeedles,
  normText,
  notApplicableResult,
  passResult,
  pointerAnchor,
  prerequisiteGate,
  requirementOutcome,
  unknownResult,
  unmetCapability,
} from "./shared";

const NOT_LEGAL_ADVICE =
  "This is launch hygiene, not a legal opinion: we cannot tell you whether you need one or whether the wording is adequate. Ask a lawyer for that.";

const PRIVACY_SIGNATURES: readonly string[] = [
  "privacy", "privacy-policy", "privacypolicy", "datenschutz", "privacidad",
  "privacidade", "confidentialite", "confidentialité", "informativa",
];

const TERMS_SIGNATURES: readonly string[] = [
  "terms", "/tos", "terms-of-service", "terms-and-conditions", "conditions",
  "legal", "eula", "user agreement", "agb", "mentions-legales",
];

const COMMERCE_TEXT_SIGNATURES: readonly string[] = [
  "pricing", "buy", "checkout", "cart", "subscribe", "subscription", "plans",
  "billing", "order", "purchase", "add to cart", "start free trial", "upgrade",
  "per month", "per year",
];

const COMMERCE_SCRIPT_SIGNATURES: readonly string[] = [
  "js.stripe.com", "checkout.stripe.com", "paddle.com", "lemonsqueezy.com",
  "gumroad.com", "paypal.com", "shopify", "snipcart", "chargebee", "polar.sh",
];

const IDENTITY_LINK_SIGNATURES: readonly string[] = [
  "about", "about-us", "company", "team", "who we are", "imprint", "impressum",
];

const IDENTITY_ENTITY_TYPES: readonly string[] = [
  "organization", "localbusiness", "corporation", "onlinebusiness", "professionalservice",
  "person", "softwareapplication",
];

const ADDRESS_SIGNATURES: readonly string[] = [
  " ltd", " llc", " inc", " gmbh", " pty", " limited", " b.v.", " s.r.l.",
  "registered in", "company number", "vat ", "street", "suite ", "floor,",
];

function textHaystack(dom: DomFacts): string {
  return normText(
    [
      dom.headings.map((heading) => heading.text).join(" "),
      dom.links.map((link) => `${link.text} ${link.hrefRaw}`).join(" "),
      dom.text.excerpt?.text ?? "",
    ].join(" "),
  );
}

function findLinks(dom: DomFacts, signatures: readonly string[]) {
  return dom.links.filter((link) => {
    const text = normText(link.text);
    const href = linkHref(link);
    return containsAny(text, signatures) || containsAny(href, signatures);
  });
}

/* ------------------------------------------------------------------ *
 * TRUST-001 — privacy policy link, where the page makes one applicable
 * ------------------------------------------------------------------ */

function evaluatePrivacyLink(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "trust.privacy-policy-link",
    catalogId: "TRUST-001",
    pillar: "trust",
    severity: "warning",
    title: "Privacy policy is linked",
    whyItMatters:
      "This page collects something — a form, an analytics tag or a cookie — and visitors expect to find a privacy page saying what happens to it. Ad platforms, app stores and enterprise buyers all look for the link before they take you seriously. " +
      NOT_LEGAL_ADVICE,
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not look for a privacy policy link." },
      context.outcome,
    );
  }
  const { dom } = context;

  const hasForms = dom.forms.length > 0;
  const tracking = hasTrackingSignature(dom);
  const cookieBanner = hasCookieBannerSignature(dom);
  const setsCookies = hasHeader(snapshot.root, "set-cookie");

  const triggers: JsonValue = {
    formsOnPage: dom.forms.length,
    staticTrackingScript: tracking,
    cookieBannerScript: cookieBanner,
    setCookieHeaderOnHomePage: setsCookies,
  };

  if (!hasForms && !tracking && !cookieBanner && !setsCookies) {
    return notApplicableResult(snapshot, {
      ...shared,
      summary:
        "We saw no form, no tracking script and no cookie on this page, so nothing here makes a privacy policy obviously applicable. That is an observation about this one page, not advice about your obligations.",
      notApplicableReason:
        "No form, tracking script or cookie observed on the home page, so applicability is not established.",
      evidence: [
        evidenceItem(
          "element",
          "What would make a privacy policy applicable",
          triggers,
          "A form, a tracking script or a cookie",
          pointerAnchor(snapshot, "/root/dom"),
        ),
      ],
    });
  }

  const links = findLinks(dom, PRIVACY_SIGNATURES);
  const evidence = [
    evidenceItem(
      "element",
      "Why we looked for a privacy policy",
      triggers,
      "A form, a tracking script or a cookie on the page",
      pointerAnchor(snapshot, "/root/dom"),
    ),
  ];

  if (links.length === 0) {
    return failResult(snapshot, {
      ...shared,
      summary: `This page has ${[
        hasForms ? "a form" : null,
        tracking ? "a tracking script" : null,
        cookieBanner ? "a cookie banner script" : null,
        setsCookies ? "a cookie set by the server" : null,
      ]
        .filter((part): part is string => part !== null)
        .join(", ")}, but no link whose text or URL mentions privacy. ${NOT_LEGAL_ADVICE}`,
      confirmation: "INFERRED",
      fix: {
        summary: "Publish a privacy page and link to it from the footer of every page.",
        effort: "S",
        precheck: [
          "List what the site actually collects: form submissions, analytics, cookies, payment details.",
          "Note which third parties receive it (your analytics provider, your email tool, your payment processor).",
          "If you are unsure what the page must say for your business and your users' location, get it reviewed.",
        ],
        apply: [
          "Write or generate a privacy page covering what you collect, why, who you share it with, how long you keep it and how someone contacts you about it.",
          'Publish it at /privacy and add a footer link reading "Privacy".',
          "Deploy.",
        ],
        verify: [
          "Open the site in a private window and find the privacy link from the home page footer without using the address bar.",
          "Click it and confirm it loads a real page, not a 404.",
          "Re-run the Preflight scan.",
        ],
        rollback: ["Remove the footer link and unpublish the page. Nothing else depends on it."],
        artifactKinds: ["html_snippet", "fix_prompt"],
      },
      evidence,
    });
  }

  const first = links[0];
  return passResult(snapshot, {
    ...shared,
    summary: `There is a privacy link on the page${first === undefined ? "" : ` ("${first.text.trim() || first.hrefRaw}")`}. We only confirmed the link exists — not that the page behind it loads, nor that its wording covers what you actually collect. ${NOT_LEGAL_ADVICE}`,
    evidence: [
      ...evidence,
      evidenceItem(
        "url",
        "Privacy link found",
        { text: first?.text.trim() ?? "", href: first?.hrefResolved ?? first?.hrefRaw ?? "" },
        "A link to a published privacy page",
        first?.anchor ?? pointerAnchor(snapshot, "/root/dom/links"),
      ),
    ],
  });
}

/* ------------------------------------------------------------------ *
 * TRUST-002 — terms link on a commercial page
 * ------------------------------------------------------------------ */

function evaluateTermsLink(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "trust.terms-link",
    catalogId: "TRUST-002",
    pillar: "trust",
    severity: "warning",
    title: "Terms are linked on a page that sells something",
    whyItMatters:
      "Terms are what you point at when a customer disputes a charge, abuses the service or asks what they are entitled to. A page that takes money or signups without them leaves you arguing from memory. " +
      NOT_LEGAL_ADVICE,
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not look for a terms link." },
      context.outcome,
    );
  }
  const { dom } = context;

  const haystack = textHaystack(dom);
  const commerceWords = matchedNeedles(haystack, COMMERCE_TEXT_SIGNATURES);
  const commerceScripts = matchedNeedles(
    dom.scripts.map((script) => normText(script.src)).join(" "),
    COMMERCE_SCRIPT_SIGNATURES,
  );

  const triggers: JsonValue = {
    commercialWording: [...commerceWords],
    paymentOrCommerceScripts: [...commerceScripts],
  };

  if (commerceWords.length === 0 && commerceScripts.length === 0) {
    return notApplicableResult(snapshot, {
      ...shared,
      summary:
        "This page does not read as commercial or transactional — no pricing, checkout, subscription or payment signals — so we are not going to insist on a terms link.",
      notApplicableReason: "No commercial or transactional signals on the home page.",
      evidence: [
        evidenceItem(
          "text",
          "Commercial signals found",
          triggers,
          "Pricing, checkout, subscription or payment signals",
          pointerAnchor(snapshot, "/root/dom"),
        ),
      ],
    });
  }

  const links = findLinks(dom, TERMS_SIGNATURES);
  const evidence = [
    evidenceItem(
      "text",
      "Why we looked for terms",
      triggers,
      "Pricing, checkout, subscription or payment signals",
      pointerAnchor(snapshot, "/root/dom"),
    ),
  ];

  if (links.length === 0) {
    return failResult(snapshot, {
      ...shared,
      summary: `The page shows commercial signals (${[...commerceWords, ...commerceScripts]
        .slice(0, 4)
        .map((signal) => `"${signal}"`)
        .join(", ")}) but has no link whose text or URL mentions terms, conditions or legal. ${NOT_LEGAL_ADVICE}`,
      confirmation: "INFERRED",
      fix: {
        summary: "Publish terms of service and link them from the footer.",
        effort: "S",
        precheck: [
          "Write down what you are actually selling, on what billing cycle, and your refund and cancellation position.",
          "Note anything a customer is not allowed to do with the product.",
          "Have the draft reviewed if money or personal data is involved.",
        ],
        apply: [
          "Publish terms at /terms covering what the service is, payment and refunds, acceptable use, liability and how the agreement ends.",
          'Add a footer link reading "Terms" next to your privacy link.',
          "If you take payment, link the terms from the checkout step as well.",
          "Deploy.",
        ],
        verify: [
          "Find the terms link from the home page footer in a private window and confirm the page loads.",
          "Re-run the Preflight scan.",
        ],
        rollback: ["Remove the footer link and unpublish the page."],
        artifactKinds: ["html_snippet", "fix_prompt"],
      },
      evidence,
    });
  }

  const first = links[0];
  return passResult(snapshot, {
    ...shared,
    summary: `There is a terms link on the page${first === undefined ? "" : ` ("${first.text.trim() || first.hrefRaw}")`}. We confirmed the link exists, nothing about what it says. ${NOT_LEGAL_ADVICE}`,
    evidence: [
      ...evidence,
      evidenceItem(
        "url",
        "Terms link found",
        { text: first?.text.trim() ?? "", href: first?.hrefResolved ?? first?.hrefRaw ?? "" },
        "A link to published terms",
        first?.anchor ?? pointerAnchor(snapshot, "/root/dom/links"),
      ),
    ],
  });
}

/* ------------------------------------------------------------------ *
 * TRUST-003 — who is behind this site
 * ------------------------------------------------------------------ */

function evaluateBusinessIdentity(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "trust.business-identity",
    catalogId: "TRUST-003",
    pillar: "trust",
    severity: "warning",
    title: "It is clear who is behind the site",
    whyItMatters:
      "Strangers are asked to hand over an email address or a card number. If nothing on the page says who you are — a company name, a person, an address, a way to reach you — a cautious buyer walks. We can see whether the signals exist; we cannot verify that any of them are true.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not look for business identity signals." },
      context.outcome,
    );
  }
  const { dom } = context;

  const haystack = textHaystack(dom);
  const mailto = dom.links.filter((link) => link.kind === "mailto").length;
  const tel = dom.links.filter((link) => link.kind === "tel").length;
  const identityLinks = findLinks(dom, IDENTITY_LINK_SIGNATURES).length;
  const entityTypes = dom.jsonLd.flatMap((node) =>
    node.types.filter((type) => IDENTITY_ENTITY_TYPES.includes(type.toLowerCase())),
  );
  const addressWords = matchedNeedles(haystack, ADDRESS_SIGNATURES);
  const copyright = /©|\(c\)\s|copyright/iu.test(haystack);

  const observed: JsonValue = {
    emailLinks: mailto,
    phoneLinks: tel,
    aboutOrImprintLinks: identityLinks,
    structuredDataEntityTypes: [...entityTypes],
    legalEntityWording: [...addressWords],
    copyrightLine: copyright,
  };

  const evidence = [
    evidenceItem(
      "text",
      "Business identity signals",
      observed,
      "At least one of: a company or person name, an address, an email, a phone number, or an about page",
      pointerAnchor(snapshot, "/root/dom"),
    ),
  ];

  const signals =
    mailto + tel + identityLinks + entityTypes.length + addressWords.length + (copyright ? 1 : 0);

  if (signals === 0) {
    return failResult(snapshot, {
      ...shared,
      summary:
        "Nothing on this page says who is behind it: no company or person name in structured data, no address wording, no email or phone link, no about or imprint page, not even a copyright line.",
      confirmation: "INFERRED",
      fix: {
        summary: "Say who you are in the footer, and back it up with an about page.",
        effort: "XS",
        precheck: [
          "Decide what you are willing to publish: trading name, legal entity, city, contact email.",
          "If you trade in a jurisdiction that requires an imprint or company number on the site, find out what it must contain.",
        ],
        apply: [
          "Add a footer line: your business or personal name, the year, and a contact email.",
          "Add a short about page covering who built this and why anyone should trust it.",
          "If you have an Organization JSON-LD block, put the same name and URL in it so machines agree with the page.",
          "Deploy.",
        ],
        verify: [
          "Open the home page in a private window and answer, in five seconds, who runs this site. If you cannot, neither can a customer.",
          "Re-run the Preflight scan.",
        ],
        rollback: ["Remove the footer line and the about page link."],
        artifactKinds: ["html_snippet", "fix_prompt"],
      },
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The page carries identity signals (${[
      mailto > 0 ? "an email link" : null,
      tel > 0 ? "a phone link" : null,
      identityLinks > 0 ? "an about or imprint link" : null,
      entityTypes.length > 0 ? `structured data for ${entityTypes.slice(0, 2).join(", ")}` : null,
      addressWords.length > 0 ? "legal entity wording" : null,
      copyright ? "a copyright line" : null,
    ]
      .filter((part): part is string => part !== null)
      .join(", ")}). We cannot verify that any of it is accurate — only that a visitor has something to go on.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * TRUST-004 — copyright freshness (info, weight 0)
 * ------------------------------------------------------------------ */

/** Built fresh on every call: a module-level /g regex would carry lastIndex between checks. */
function copyrightPattern(): RegExp {
  return /(?:©|\(c\)|copyright)[^0-9]{0,20}((?:19|20)\d{2})(?:\s*[-–—to]{1,3}\s*((?:19|20)\d{2}))?/giu;
}

function evaluateCopyright(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "trust.copyright-freshness",
    catalogId: "TRUST-004",
    pillar: "trust",
    severity: "info",
    title: "Copyright line looks current",
    whyItMatters:
      "A footer stuck on an old year is the cheapest possible signal that nobody is home. It is weak evidence and it costs nothing to fix, which is exactly why visitors read it that way.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not look for a copyright line." },
      context.outcome,
    );
  }
  const { dom } = context;

  const haystack = [
    dom.text.excerpt?.text ?? "",
    dom.links.map((link) => link.text).join(" "),
    dom.headings.map((heading) => heading.text).join(" "),
  ].join(" ");

  const years: number[] = [];
  const pattern = copyrightPattern();
  let match = pattern.exec(haystack);
  while (match !== null) {
    for (const group of [match[1], match[2]]) {
      if (group !== undefined) years.push(Number.parseInt(group, 10));
    }
    match = pattern.exec(haystack);
  }

  // Deterministic "now": the scan's own timestamp from the snapshot, never a clock.
  const scanYear = Number.parseInt(snapshot.job.createdAt.slice(0, 4), 10);

  if (years.length === 0) {
    return unknownResult(snapshot, {
      ...shared,
      summary:
        "We did not find a copyright line in the part of the page we captured. We only keep a bounded excerpt of the page text, and footers often fall outside it, so this is not evidence that one is missing.",
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "html.meaningful",
          "we keep only a bounded excerpt of the page text, and the footer may sit outside it",
        ),
      ]),
      evidence: [
        evidenceItem(
          "text",
          "Copyright years found in the captured text",
          [],
          `A copyright line showing ${Number.isFinite(scanYear) ? scanYear : "the current year"}`,
          pointerAnchor(snapshot, "/root/dom/text/excerpt"),
        ),
      ],
    });
  }

  const latest = Math.max(...years);
  const evidence = [
    evidenceItem(
      "text",
      "Copyright years found in the captured text",
      [...years],
      `A copyright line showing ${Number.isFinite(scanYear) ? scanYear : "the current year"}`,
      pointerAnchor(snapshot, "/root/dom/text/excerpt"),
    ),
  ];

  if (Number.isFinite(scanYear) && latest < scanYear) {
    return failResult(snapshot, {
      ...shared,
      summary: `The footer shows ${latest}, and this scan ran in ${scanYear}. If you have just turned the year over, this fixes itself the moment you set the year automatically.`,
      confirmation: "INFERRED",
      fix: {
        summary: "Render the copyright year from the current date instead of hard-coding it.",
        effort: "XS",
        precheck: ["Find the footer component or template that contains the copyright line."],
        apply: [
          "Replace the hard-coded year with a value computed at render time — in React, {new Date().getFullYear()}.",
          "If you show a range, keep the start year fixed and compute only the end.",
          "Deploy.",
        ],
        verify: ["Reload the page and confirm the footer shows the current year.", "Re-run the Preflight scan."],
        rollback: ["Put the fixed year back."],
        artifactKinds: ["html_snippet", "fix_prompt"],
      },
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The copyright line shows ${latest}, which matches the year of this scan.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * TRUST-404 — a missing page really returns 404
 * ------------------------------------------------------------------ */

const TRUST_404_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "trust404", whenUnavailable: "UNKNOWN" },
];

function evaluateNotFoundStatus(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "trust.not-found-status",
    catalogId: "TRUST-404",
    pillar: "trust",
    severity: "warning",
    title: "Missing pages return a real 404",
    whyItMatters:
      "When a URL does not exist, the server should say so with a 404 status. If it answers 200 instead, search engines index an unlimited supply of empty pages under your domain and your analytics count real errors as successful visits. Whether the 404 page is actually useful to a lost visitor is on your manual checklist.",
  } as const;

  const outcome = requirementOutcome(snapshot, TRUST_404_REQUIREMENTS);
  if (outcome.kind !== "OK") {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We did not get to probe a missing page on this site." },
      outcome,
    );
  }

  const probe = snapshot.samples.trust404;
  if (probe === null) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We did not get to probe a missing page on this site." },
      {
        kind: "UNKNOWN",
        gate: prerequisiteGate([
          unmetCapability(snapshot, "trust404", "no request was made to a deliberately missing URL"),
        ]),
      },
    );
  }

  const observed: JsonValue = {
    requestedUrl: probe.http.requestedUrl,
    finalUrl: probe.http.finalUrl,
    status: probe.http.status,
    redirects: probe.http.redirects.map((hop) => ({ from: hop.from, status: hop.status, to: hop.to })),
  };
  const evidence = [
    evidenceItem(
      "url",
      "Response to a URL that does not exist",
      observed,
      "HTTP 404 (or 410)",
      {
        observationId: probe.id,
        jsonPointer: "/samples/trust404/http/status",
        locator: probe.http.requestedUrl,
        excerpt: null,
      },
    ),
  ];

  if (probe.http.status === 404 || probe.http.status === 410) {
    return passResult(snapshot, {
      ...shared,
      summary: `We requested a URL that cannot exist and the site answered ${probe.http.status}, which is correct. We did not judge whether the page a lost visitor lands on is helpful — that one is on your manual checklist.`,
      evidence,
    });
  }

  if (probe.http.status === 200) {
    return failResult(snapshot, {
      ...shared,
      summary: `We requested a URL that cannot exist and the site answered 200 OK${probe.http.redirects.length > 0 ? `, after redirecting to ${probe.http.finalUrl}` : ""}. To a search engine, every mistyped URL under your domain now looks like a real page.`,
      confirmation: "CONFIRMED",
      fix: {
        summary: "Make unknown URLs return a 404 status, not a 200.",
        effort: "S",
        precheck: [
          "Visit yourdomain.com/this-page-does-not-exist and open your browser's Network tab to see the status your server returns for the document.",
          "Find how your framework handles unknown routes: app/not-found.tsx in Next.js, a catch-all route in a single-page app, the 404 setting in your host.",
        ],
        apply: [
          "In Next.js, add app/not-found.tsx — it is served with a 404 status automatically.",
          "In a single-page app hosted with a catch-all rewrite, add a host-level 404 rule so unknown paths are not rewritten to index.html with a 200, or serve the shell with a 404 status.",
          "Keep the page useful: say the page is missing, and link to the home page and to your main sections.",
          "Deploy.",
        ],
        verify: [
          "Reload yourdomain.com/this-page-does-not-exist with the Network tab open and confirm the document row shows 404.",
          "Re-run the Preflight scan.",
        ],
        rollback: ["Remove the not-found route or host rule you added; unknown URLs go back to their previous behaviour."],
        artifactKinds: ["config_snippet", "fix_prompt"],
      },
      evidence,
    });
  }

  return unknownResult(snapshot, {
    ...shared,
    summary: `A URL that cannot exist answered ${probe.http.status}, which is neither a clean 404 nor a soft 200. That may be a protected origin or a temporary error, so we are not going to call it either way.`,
    gate: ambiguousGate([
      unmetCapability(
        snapshot,
        "trust404",
        `the probe returned HTTP ${probe.http.status}, which does not settle the question`,
      ),
    ]),
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * Definitions
 * ------------------------------------------------------------------ */

export const trustChecks: readonly CheckDefinition[] = [
  {
    id: "trust.privacy-policy-link",
    version: 1,
    pillar: "trust",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluatePrivacyLink,
  },
  {
    id: "trust.terms-link",
    version: 1,
    pillar: "trust",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateTermsLink,
  },
  {
    id: "trust.business-identity",
    version: 1,
    pillar: "trust",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateBusinessIdentity,
  },
  {
    id: "trust.copyright-freshness",
    version: 1,
    pillar: "trust",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateCopyright,
  },
  {
    id: "trust.not-found-status",
    version: 1,
    pillar: "trust",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: TRUST_404_REQUIREMENTS,
    evaluate: evaluateNotFoundStatus,
  },
];
