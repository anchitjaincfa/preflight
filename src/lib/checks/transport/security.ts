// src/lib/checks/transport/security.ts
// Catalog SEC-001..009.
//
// House rules for this file, which are not negotiable:
//   * A missing header is a missing layer of defence, not an exploit. We never
//     describe one as a vulnerability, and we never imply the site has been
//     attacked or is being attacked.
//   * Any CSP we suggest is Content-Security-Policy-Report-Only, and the fix text
//     says plainly that report-only observes and does not protect.
//   * SEC-009 fires only on high-confidence PRIVATE credential signatures, and the
//     evidence is redacted. Public client identifiers are inventoried by ASSET-007
//     and are never called a leak.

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
  htmlChunks,
  redactCredentials,
  scanForPrivateCredentials,
  MAX_FINDINGS,
} from "./signatures";
import {
  BODY_REQUIREMENTS,
  HEAD_REQUIREMENTS,
  ROOT_HTTP_REQUIREMENTS,
  evidenceItem,
  failResult,
  gatedResult,
  htmlContext,
  httpContext,
  isHttps,
  normText,
  notApplicableResult,
  parseDirectives,
  parseHeaderAttributes,
  passResult,
  plural,
  pointerAnchor,
  rootHeader,
  rootHeaders,
} from "./shared";

/* ------------------------------------------------------------------ *
 * SEC-001 — security.hsts (warning)
 * ------------------------------------------------------------------ */

/** Six months. Below this, a returning visitor can still be sent over http once. */
const HSTS_MIN_MAX_AGE = 15_552_000;

const HSTS_FIX: FixPlan = {
  summary:
    "Add a Strict-Transport-Security header so returning visitors never make a plain http request to you again.",
  effort: "S",
  precheck: [
    "Confirm every part of the site already works over https, including any subdomain you plan to include. This header is the one security header that is hard to undo quickly, because browsers remember it.",
    "Start without includeSubDomains unless you are certain every subdomain — staging, docs, a status page, a mail host — has a valid certificate.",
    "Note that you should not add the preload directive yet; preload lists are slow to leave.",
  ],
  apply: [
    "Add the response header Strict-Transport-Security: max-age=300 first, and leave it for a day. A five-minute window is a safe rehearsal.",
    "If nothing breaks, raise it to max-age=15552000 (six months).",
    "Add includeSubDomains only once every subdomain is confirmed on https.",
  ],
  verify: [
    "Request the site and confirm the header appears on the https response.",
    "Visit an http:// URL of the site in a browser you have already used and confirm the browser upgrades it itself, without a network request.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Lower max-age back to 0 and leave the header in place for at least as long as the old value. Browsers honour the last value they saw, so removing the header outright does not clear it — setting max-age=0 does.",
  ],
  artifactKinds: ["header_snippet", "fix_prompt"],
};

function evaluateHsts(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.hsts",
    catalogId: "SEC-001",
    pillar: "security",
    severity: "warning",
    title: "Returning visitors are pinned to HTTPS",
    whyItMatters:
      "Without this header, someone typing your address, or clicking an old http:// link, makes one unencrypted request before your redirect takes effect. On a shared or hostile network that first request is the one worth intercepting. The header tells the browser to skip it forever.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We have no response headers for your home page." },
      context.outcome,
    );
  }

  const { page, http } = context;

  if (!isHttps(http.finalUrl)) {
    return notApplicableResult(snapshot, {
      ...shared,
      summary:
        "This header only has meaning on an HTTPS response, and the page we landed on is not served over HTTPS. Getting the site onto HTTPS comes first — see the HTTPS check above.",
      notApplicableReason:
        "The final URL is not HTTPS, so a Strict-Transport-Security header would have no effect.",
      evidence: [
        evidenceItem(
          "url",
          "Scheme of the URL we ended on",
          { finalUrl: http.finalUrl },
          "https, before this header is worth setting",
          pointerAnchor(snapshot, "/root/http/finalUrl", http.finalUrl),
        ),
      ],
    });
  }

  const raw = rootHeader(page, "strict-transport-security");
  const attributes = raw === null ? null : parseHeaderAttributes(raw);
  const maxAgeRaw = attributes?.get("max-age") ?? null;
  const maxAge = maxAgeRaw === null ? null : Number.parseInt(maxAgeRaw, 10);
  const includeSubDomains = attributes?.has("includesubdomains") ?? false;
  const preload = attributes?.has("preload") ?? false;

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "header",
      "Strict-Transport-Security on the home page",
      {
        header: raw,
        maxAgeSeconds: maxAge !== null && Number.isFinite(maxAge) ? maxAge : null,
        includeSubDomains,
        preload,
      },
      `max-age of at least ${HSTS_MIN_MAX_AGE} seconds`,
      pointerAnchor(snapshot, "/root/http/headers", "strict-transport-security"),
    ),
  ];

  const scopeNote =
    `This is the header on ${http.finalUrl} only. We did not test your other subdomains, and we do not infer anything about the browser preload list from this.`;

  if (raw === null) {
    return failResult(snapshot, {
      ...shared,
      summary: `Your home page does not send a Strict-Transport-Security header. This is a missing layer of protection rather than an active problem — your redirect to https still works — but it leaves the very first request of each visit exposed. ${scopeNote}`,
      confirmation: "CONFIRMED",
      fix: HSTS_FIX,
      evidence,
    });
  }

  if (maxAge === null || !Number.isFinite(maxAge) || maxAge < HSTS_MIN_MAX_AGE) {
    return failResult(snapshot, {
      ...shared,
      summary: `The header is present but its max-age is ${maxAge === null || !Number.isFinite(maxAge) ? "missing or unreadable" : `${maxAge} seconds`}, below the six months (${HSTS_MIN_MAX_AGE} seconds) that makes it useful. A short window means the protection lapses between visits. ${scopeNote}`,
      confirmation: "CONFIRMED",
      fix: HSTS_FIX,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `Strict-Transport-Security is set with max-age=${maxAge}${includeSubDomains ? " and includeSubDomains" : ""}${preload ? " and preload" : ""}. Returning visitors will not make a plain http request to this host. ${scopeNote}`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * SEC-002 — security.csp (warning)
 * ------------------------------------------------------------------ */

const CSP_FIX: FixPlan = {
  summary:
    "Ship a Content-Security-Policy-Report-Only header first, watch what it would have blocked, and only then consider enforcing it.",
  effort: "M",
  precheck: [
    "List every third-party thing your page loads: analytics, fonts, a chat widget, Stripe, Supabase, an embedded video, a map. Each one needs to appear in the policy or it will be reported.",
    "Set up somewhere for the reports to land — a report-uri endpoint, or your existing error tracker if it accepts CSP reports.",
    "Understand the crucial point before you start: Content-Security-Policy-Report-Only observes and reports. It does not block anything and it does not protect you. It exists so you can find out what an enforcing policy would break before it breaks it in front of a customer.",
  ],
  apply: [
    "Add a Content-Security-Policy-Report-Only header with a starting policy covering the origins you listed, plus a report-uri or report-to destination.",
    "Leave it in report-only mode for at least a week of normal traffic, including a weekend.",
    "Read the reports and widen the policy until the only reports left are genuinely unwanted.",
    "Only then consider switching the header name to Content-Security-Policy. Enforcing an untested policy is how sites break: it silently blocks analytics, web fonts, Supabase and Stripe calls, embedded widgets, and the inline scripts that frameworks use to hydrate a page — and the page can look fine to you while being broken for everyone else.",
  ],
  verify: [
    "Confirm the report-only header appears on the response and that reports are arriving at your endpoint.",
    "Walk the main journeys — home page, sign-up, checkout, contact form — and confirm each one produces no unexpected report.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Remove the Content-Security-Policy-Report-Only header. Because it never enforced anything, removing it cannot change how the site behaves for a single visitor.",
  ],
  artifactKinds: ["header_snippet", "csp_report_only", "fix_prompt"],
};

function evaluateCsp(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.csp",
    catalogId: "SEC-002",
    pillar: "security",
    severity: "warning",
    title: "A content security policy is in place",
    whyItMatters:
      "A content security policy tells the browser which origins your page is allowed to load code from. It is a safety net for the day a dependency, a pasted marketing tag or a compromised script tries to load something you never intended. Not having one is a missing layer, not an open door — we have no evidence of anything being exploited here.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We have no response headers for your home page." },
      context.outcome,
    );
  }

  const { page } = context;
  const enforcing = rootHeader(page, "content-security-policy");
  const reportOnly = rootHeader(page, "content-security-policy-report-only");
  const metaCsp =
    page.dom?.metas.find(
      (meta) =>
        meta.attribute === "http-equiv" &&
        normText(meta.key) === "content-security-policy",
    ) ?? null;

  const active = enforcing ?? metaCsp?.content ?? reportOnly ?? null;
  const directives = active === null ? null : parseDirectives(active);
  const directiveNames = directives === null ? [] : [...directives.keys()];
  const hasUnsafeInline = active !== null && normText(active).includes("'unsafe-inline'");
  const hasUnsafeEval = active !== null && normText(active).includes("'unsafe-eval'");

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "header",
      "Content-Security-Policy headers on the home page",
      {
        contentSecurityPolicy: enforcing,
        contentSecurityPolicyReportOnly: reportOnly,
        metaHttpEquivPolicy: metaCsp?.content ?? null,
        directives: directiveNames,
        allowsUnsafeInline: hasUnsafeInline,
        allowsUnsafeEval: hasUnsafeEval,
      },
      "A policy present in at least report-only mode, listing the origins the page may load from",
      metaCsp?.anchor ?? pointerAnchor(snapshot, "/root/http/headers", "content-security-policy"),
    ),
  ];

  if (active === null) {
    return failResult(snapshot, {
      ...shared,
      summary:
        "There is no content security policy on this page, in either enforcing or report-only mode. That is a missing layer of defence — it is not an exploitable weakness, and we have seen no evidence of one. The safe first step is a report-only policy, which watches without blocking anything.",
      confirmation: "CONFIRMED",
      fix: CSP_FIX,
      evidence,
    });
  }

  const mode =
    enforcing !== null
      ? "an enforcing Content-Security-Policy header"
      : metaCsp !== null
        ? "a policy declared in a meta tag"
        : "a Content-Security-Policy-Report-Only header, which observes and reports but does not block anything";

  const weaknesses: string[] = [];
  if (hasUnsafeInline) weaknesses.push("'unsafe-inline'");
  if (hasUnsafeEval) weaknesses.push("'unsafe-eval'");
  const weaknessNote =
    weaknesses.length === 0
      ? ""
      : ` It allows ${weaknesses.join(" and ")}, which softens what the policy can protect against — that is worth reviewing, but a policy with those in it is still better than none, and we are not scoring it as a failure.`;

  return passResult(snapshot, {
    ...shared,
    summary: `The page ships ${mode}, declaring ${directiveNames.length} ${plural(directiveNames.length, "directive")}${directiveNames.length === 0 ? "" : ` (${directiveNames.slice(0, 6).join(", ")})`}.${weaknessNote} Having a policy is not the same as having an effective one; only reviewing the reports it produces can tell you that.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * SEC-003 — security.framing (warning)
 * ------------------------------------------------------------------ */

const FRAMING_FIX: FixPlan = {
  summary: "Tell browsers who, if anyone, is allowed to display your page inside a frame.",
  effort: "XS",
  precheck: [
    "Check whether anything legitimately embeds your page in a frame: a partner site, a marketplace listing, your own app, a preview inside a tool you use.",
    "If something does, write down its exact origin — you will allow that one rather than blocking everything.",
    "Note that if your page has no login and no buttons that change anything, being framed is a branding concern rather than a security one.",
  ],
  apply: [
    "If nothing should embed you, add the header Content-Security-Policy: frame-ancestors 'none'.",
    "If only your own site should, use frame-ancestors 'self'.",
    "If a named partner should, use frame-ancestors 'self' https://partner.example.",
    "Add X-Frame-Options: SAMEORIGIN alongside it only if you still need to support very old browsers; frame-ancestors supersedes it everywhere else.",
  ],
  verify: [
    "Put your page in an iframe on a scratch HTML file and confirm it refuses to display.",
    "Confirm any legitimate embed you allowed still works.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Remove the header. Framing behaviour returns to exactly what it is today, immediately.",
  ],
  artifactKinds: ["header_snippet", "fix_prompt"],
};

function evaluateFraming(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.framing",
    catalogId: "SEC-003",
    pillar: "security",
    severity: "warning",
    title: "Control over who can put your page inside a frame",
    whyItMatters:
      "Without this, anyone can load your page inside their own site, put a transparent layer over your buttons, and collect the clicks — or simply pass your product off as theirs. Some sites want to be embeddable, so this is a decision to make deliberately rather than a bug.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We have no response headers for your home page." },
      context.outcome,
    );
  }

  const { page } = context;
  const xfo = rootHeader(page, "x-frame-options");
  const csp = rootHeader(page, "content-security-policy");
  const frameAncestors =
    csp === null ? null : (parseDirectives(csp).get("frame-ancestors") ?? null);

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "header",
      "Framing controls on the home page",
      {
        xFrameOptions: xfo,
        cspFrameAncestors: frameAncestors === null ? null : [...frameAncestors],
      },
      "Either a CSP frame-ancestors directive or an X-Frame-Options header",
      pointerAnchor(snapshot, "/root/http/headers", "x-frame-options"),
    ),
  ];

  if (frameAncestors !== null) {
    return passResult(snapshot, {
      ...shared,
      summary: `Your content security policy sets frame-ancestors ${frameAncestors.join(" ")}, so browsers know exactly who may embed this page. This is the header on the home page only; other pages may differ.`,
      evidence,
    });
  }

  if (xfo !== null) {
    const value = normText(xfo);
    const recognised = value === "deny" || value === "sameorigin";
    return passResult(snapshot, {
      ...shared,
      summary: `The page sends X-Frame-Options: ${xfo}${recognised ? "" : ", which is not a value browsers recognise — DENY or SAMEORIGIN are the only two that work"}. Modern browsers prefer the CSP frame-ancestors directive, so adding that alongside is worth doing when you next touch headers. This is the home page only.`,
      evidence,
    });
  }

  return failResult(snapshot, {
    ...shared,
    summary:
      "Nothing on this page tells a browser who may embed it in a frame — there is no CSP frame-ancestors directive and no X-Frame-Options header. Any site can therefore display your page inside itself. If being embeddable is deliberate, this is a fine state to be in and you can mark it as accepted.",
    confirmation: "CONFIRMED",
    fix: FRAMING_FIX,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * SEC-004 — security.nosniff (warning)
 * ------------------------------------------------------------------ */

const NOSNIFF_FIX: FixPlan = {
  summary: "Add X-Content-Type-Options: nosniff so browsers trust the content types you send.",
  effort: "XS",
  precheck: [
    "Confirm your server sends correct Content-Type headers for scripts, stylesheets and images. This header makes browsers stop guessing, so anything currently relying on a wrong type will stop working.",
    "Pay particular attention to anything served from a user-uploads folder or from a rules file you wrote by hand.",
    "Note where your other response headers are configured, so this goes in the same place.",
  ],
  apply: [
    "Add the response header X-Content-Type-Options: nosniff for all responses.",
    "Do not change any other header while you are there.",
  ],
  verify: [
    "Load the site and confirm styles, scripts, images and any downloads still behave exactly as before.",
    "Confirm the header appears on the response.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the header. Behaviour returns to what it is today, immediately."],
  artifactKinds: ["header_snippet", "fix_prompt"],
};

function evaluateNosniff(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.nosniff",
    catalogId: "SEC-004",
    pillar: "security",
    severity: "warning",
    title: "Browsers are told not to guess file types",
    whyItMatters:
      "Without this header a browser may ignore the type you declared and decide for itself what a file is. That mostly matters where visitors can upload files: an image that a browser decides is a script is the classic way that becomes a real problem. It costs one header line.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We have no response headers for your home page." },
      context.outcome,
    );
  }

  const { page } = context;
  const value = rootHeader(page, "x-content-type-options");
  const evidence: EvidenceItem[] = [
    evidenceItem(
      "header",
      "X-Content-Type-Options on the home page",
      { header: value },
      "nosniff",
      pointerAnchor(snapshot, "/root/http/headers", "x-content-type-options"),
    ),
  ];

  if (value !== null && normText(value) === "nosniff") {
    return passResult(snapshot, {
      ...shared,
      summary:
        "The home page sends X-Content-Type-Options: nosniff, so browsers will honour the content types you declare. We checked the home page response only.",
      evidence,
    });
  }

  return failResult(snapshot, {
    ...shared,
    summary: `${value === null ? "The home page does not send an X-Content-Type-Options header" : `The header is present but reads "${value}" rather than "nosniff", which browsers ignore`}. This is a missing layer rather than an active problem, and it matters most if your site accepts uploads.`,
    confirmation: "CONFIRMED",
    fix: NOSNIFF_FIX,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * SEC-005 — security.referrer-policy (warning)
 * ------------------------------------------------------------------ */

/** Values that send the full URL, including its path and query, to other sites. */
const LEAKY_REFERRER_POLICIES = ["unsafe-url", "no-referrer-when-downgrade", "origin-when-cross-origin"];

const REFERRER_FIX: FixPlan = {
  summary: "Set Referrer-Policy to strict-origin-when-cross-origin so full URLs stop leaving your site.",
  effort: "XS",
  precheck: [
    "Check whether any partner, affiliate programme or analytics integration depends on receiving your full URL as a referrer. Those are the only things this change can affect.",
    "Note the current value so you can restore it.",
  ],
  apply: [
    "Set the response header Referrer-Policy: strict-origin-when-cross-origin.",
    "If a specific partner genuinely needs the full URL, keep the strict default globally and use a referrerpolicy attribute on that one link instead.",
  ],
  verify: [
    "Confirm the header appears on the response.",
    "Confirm your analytics still attribute traffic correctly for a day.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Restore the previous header value you noted. This is a single header line."],
  artifactKinds: ["header_snippet", "fix_prompt"],
};

function evaluateReferrerPolicy(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.referrer-policy",
    catalogId: "SEC-005",
    pillar: "security",
    severity: "warning",
    title: "Full page addresses are not handed to other sites",
    whyItMatters:
      "When a visitor clicks a link off your site, the browser can tell the destination which page they came from — including a path or query string that may contain an order reference, an email address or a token. The default in current browsers is already sensible; the thing worth catching is a setting that overrides it with something looser.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We have no response headers for your home page." },
      context.outcome,
    );
  }

  const { page } = context;
  const raw = rootHeader(page, "referrer-policy");
  const value = normText(raw);
  const evidence: EvidenceItem[] = [
    evidenceItem(
      "header",
      "Referrer-Policy on the home page",
      { header: raw },
      "strict-origin-when-cross-origin, or absent (browsers already default to it)",
      pointerAnchor(snapshot, "/root/http/headers", "referrer-policy"),
    ),
  ];

  if (raw === null) {
    return passResult(snapshot, {
      ...shared,
      summary:
        "The page does not set a Referrer-Policy, which means current browsers apply their own default of strict-origin-when-cross-origin — the value we would have recommended. Setting it explicitly is still worth doing so behaviour does not depend on the visitor's browser, but we are not calling its absence a failure. We did not inspect referrerpolicy attributes on individual links.",
      evidence,
    });
  }

  if (LEAKY_REFERRER_POLICIES.includes(value)) {
    return failResult(snapshot, {
      ...shared,
      summary: `Referrer-Policy is explicitly set to "${raw}", which is looser than the browser default. With this value, the full address of the page a visitor is on — path and query string included — is sent to whatever site they click through to.`,
      confirmation: "CONFIRMED",
      fix: REFERRER_FIX,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `Referrer-Policy is set to "${raw}", which does not hand your full page addresses to other sites. We read the header only — individual links can override it with a referrerpolicy attribute, and we did not inspect those.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * SEC-006 — security.permissions-policy (info, weight 0)
 * ------------------------------------------------------------------ */

function evaluatePermissionsPolicy(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.permissions-policy",
    catalogId: "SEC-006",
    pillar: "security",
    severity: "info",
    title: "Browser features your page declares a policy for",
    whyItMatters:
      "A Permissions-Policy header decides which browser features — camera, microphone, location, payment — your page and anything embedded in it may use. What the right policy is depends entirely on what your product does, so this is recorded as information and never scored.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We have no response headers for your home page." },
      context.outcome,
    );
  }

  const { page } = context;
  const raw = rootHeader(page, "permissions-policy");
  const legacy = rootHeader(page, "feature-policy");
  const directives = raw === null ? null : parseDirectives(raw.replace(/,/gu, ";"));
  const names = directives === null ? [] : [...directives.keys()];

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "header",
      "Permissions-Policy on the home page",
      { permissionsPolicy: raw, legacyFeaturePolicy: legacy, features: names },
      "Whatever set of features your product actually needs",
      pointerAnchor(snapshot, "/root/http/headers", "permissions-policy"),
    ),
  ];

  if (raw === null && legacy === null) {
    return passResult(snapshot, {
      ...shared,
      summary:
        "The page sends no Permissions-Policy header, so browser features follow their defaults. For a marketing site that asks for no camera, microphone or location access, that is a perfectly normal state and we are not treating it as a gap. It becomes worth setting once you embed third-party widgets you do not control.",
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The page declares a policy for ${names.length} browser ${plural(names.length, "feature")}${names.length === 0 ? "" : ` (${names.slice(0, 8).join(", ")})`}${legacy === null ? "" : ", alongside a legacy Feature-Policy header"}. We are recording what is set, not judging it — the right list depends on what your product does.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * SEC-007 — security.mixed-content (critical)
 * ------------------------------------------------------------------ */

const MIXED_CONTENT_FIX: FixPlan = {
  summary: "Change the http:// addresses in your markup to https:// so nothing is blocked or exposed.",
  effort: "S",
  precheck: [
    "Take the list of http:// addresses in this report and open each one with https:// instead. Almost all of them will work unchanged.",
    "For any that do not, find the modern address for that resource, or download the file and host it yourself.",
    "Note which file each reference lives in before you edit.",
  ],
  apply: [
    "Replace each http:// reference with the https:// address you confirmed.",
    "If a resource has no https version at all, self-host the file rather than leaving the insecure reference in place.",
    "Do not use a bare // prefix as a shortcut; write https:// explicitly so the intent is readable.",
  ],
  verify: [
    "Load the page and confirm the browser console reports no mixed-content warnings.",
    "Confirm every image, stylesheet and script that was referenced insecurely still appears.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Restore the previous addresses from the files you noted. This is a text change in your markup.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateMixedContent(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.mixed-content",
    catalogId: "SEC-007",
    pillar: "security",
    severity: "critical",
    title: "Everything the secure page loads is itself secure",
    whyItMatters:
      "A secure page that pulls a script or a stylesheet over plain http gives away the protection it just paid for: that one file can be read or replaced in transit. Browsers block insecure scripts outright, so the usual symptom is a feature that silently stops working on some networks.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...shared,
        evidence: [],
        gatedSummary: "We could not read the resources your page references.",
      },
      context.outcome,
    );
  }

  const { page, dom } = context;

  if (!isHttps(page.http.finalUrl)) {
    return notApplicableResult(snapshot, {
      ...shared,
      summary:
        "Mixed content only exists on a secure page, and this page is not served over HTTPS. The HTTPS check above is the one to act on first.",
      notApplicableReason: "The page is not served over HTTPS, so there is no mixed content to find.",
      evidence: [
        evidenceItem(
          "url",
          "Scheme of the URL we ended on",
          { finalUrl: page.http.finalUrl },
          "https",
          pointerAnchor(snapshot, "/root/http/finalUrl", page.http.finalUrl),
        ),
      ],
    });
  }

  const insecure: { kind: string; url: string }[] = [];
  const isInsecure = (value: string | null): boolean =>
    value !== null && normText(value).startsWith("http://");
  const record = (kind: string, value: string | null): void => {
    insecure.push({ kind, url: redactCredentials(value ?? "") });
  };

  for (const script of dom.scripts) {
    if (isInsecure(script.src)) record("script", script.src);
  }
  for (const sheet of dom.stylesheets) {
    if (isInsecure(sheet.href)) record("stylesheet", sheet.href);
  }
  for (const image of dom.images) {
    if (isInsecure(image.src)) record("image", image.src);
  }
  for (const form of dom.forms) {
    if (isInsecure(form.action)) record("form action", form.action);
  }

  const blocking = insecure.filter(
    (entry) => entry.kind === "script" || entry.kind === "stylesheet" || entry.kind === "form action",
  );

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "element",
      "Resources referenced over plain http",
      {
        totalInsecureReferences: insecure.length,
        byKind: insecure.slice(0, 10),
        scriptsAndStylesheetsBrowsersWillBlock: blocking.length,
      },
      "Every script, stylesheet, image and form action referenced over https",
      pointerAnchor(snapshot, "/root/dom", "http:// references"),
    ),
  ];

  const limitation =
    "We can only see what is written in the HTML we were served. A resource that JavaScript requests after the page loads is invisible to us, so a pass here does not rule out mixed content created at runtime.";

  if (insecure.length > 0) {
    const kinds = [...new Set(insecure.map((entry) => entry.kind))];
    return failResult(snapshot, {
      ...shared,
      summary: `The page is served over HTTPS but references ${insecure.length} ${plural(insecure.length, "resource")} over plain http (${kinds.join(", ")}). ${blocking.length > 0 ? `${blocking.length} of ${plural(blocking.length, "them is", "them are")} the kind browsers block outright, so ${blocking.length === 1 ? "it is" : "they are"} probably already failing for your visitors. ` : ""}${limitation}`,
      confirmation: "CONFIRMED",
      fix: MIXED_CONTENT_FIX,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `Every script, stylesheet, image and form action written into this page's HTML uses https. ${limitation}`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * SEC-008 — security.cookie-flags (warning)
 * ------------------------------------------------------------------ */

const COOKIE_FIX: FixPlan = {
  summary: "Add the Secure attribute to the cookies your server sets, and pair SameSite=None with it.",
  effort: "S",
  precheck: [
    "Find where each cookie named in this report is created — your auth library, your framework's session handling, or a line you wrote.",
    "Check whether any of them is deliberately read by JavaScript in the browser. Those still need Secure; leave their HttpOnly setting alone.",
    "Note the current attributes for each cookie so you can restore them.",
  ],
  apply: [
    "Add the Secure attribute to every cookie the server sets. On an HTTPS site this changes nothing for your visitors and stops the cookie being sent if a plain http request ever happens.",
    "Wherever SameSite=None is set, make sure Secure is set on the same cookie — browsers reject that combination without it, so those cookies are being dropped today.",
    "Leave HttpOnly as it is unless you know the cookie is never read by your own JavaScript.",
  ],
  verify: [
    "Sign in, or complete whatever flow sets the cookie, and confirm it still works.",
    "Check the cookie in your browser's storage panel and confirm Secure is now shown.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the attributes you added, restoring the values you noted. No data is lost."],
  artifactKinds: ["fix_prompt", "config_snippet"],
};

function evaluateCookieFlags(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.cookie-flags",
    catalogId: "SEC-008",
    pillar: "security",
    severity: "warning",
    title: "Cookies set by the home page carry the right protections",
    whyItMatters:
      "A cookie without the Secure attribute can be sent over an unencrypted connection, which is exactly the situation the attribute exists to prevent. A cookie with SameSite=None but no Secure attribute is rejected by browsers outright, so whatever it was for is quietly not working.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We have no response headers for your home page." },
      context.outcome,
    );
  }

  const { page, http } = context;
  const cookies = rootHeaders(page, "set-cookie");

  if (cookies.length === 0) {
    return notApplicableResult(snapshot, {
      ...shared,
      summary:
        "The home page response set no cookies, so there are none to check here. This does not mean your site sets no cookies: anything created by JavaScript, by an analytics tag, or on a page behind a login is invisible to a single unauthenticated request like ours.",
      notApplicableReason: "The home page response contained no Set-Cookie header.",
      evidence: [
        evidenceItem(
          "header",
          "Set-Cookie headers on the home page",
          { count: 0 },
          "Any cookie the server sets carries Secure",
          pointerAnchor(snapshot, "/root/http/headers", "set-cookie"),
        ),
      ],
    });
  }

  const secure = isHttps(http.finalUrl);
  const parsed = cookies.map((raw) => {
    const attributes = parseHeaderAttributes(raw);
    const name = raw.split("=")[0]?.trim() ?? "(unnamed)";
    const sameSite = normText([...attributes.entries()].find(([key]) => key === "samesite")?.[1] ?? null);
    return {
      name,
      hasSecure: attributes.has("secure"),
      hasHttpOnly: attributes.has("httponly"),
      sameSite: sameSite.length === 0 ? null : sameSite,
    };
  });

  const missingSecure = parsed.filter((cookie) => !cookie.hasSecure);
  const noneWithoutSecure = parsed.filter(
    (cookie) => cookie.sameSite === "none" && !cookie.hasSecure,
  );
  const missingHttpOnly = parsed.filter((cookie) => !cookie.hasHttpOnly);

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "header",
      "Cookies set by the home page response",
      {
        cookies: parsed.map((cookie) => ({
          name: cookie.name,
          secure: cookie.hasSecure,
          httpOnly: cookie.hasHttpOnly,
          sameSite: cookie.sameSite,
        })),
      },
      "Secure on every cookie; SameSite=None only ever paired with Secure",
      pointerAnchor(snapshot, "/root/http/headers", "set-cookie"),
    ),
  ];

  const limitation =
    "We can only see cookies set by this one unauthenticated response. Cookies created by JavaScript, by analytics tags, or after someone signs in are not covered.";

  if (noneWithoutSecure.length > 0 || (secure && missingSecure.length > 0)) {
    const parts: string[] = [];
    if (noneWithoutSecure.length > 0) {
      parts.push(
        `${noneWithoutSecure.length} ${plural(noneWithoutSecure.length, "cookie")} (${noneWithoutSecure.map((cookie) => cookie.name).join(", ")}) ${noneWithoutSecure.length === 1 ? "sets" : "set"} SameSite=None without Secure, which browsers reject outright`,
      );
    }
    if (secure && missingSecure.length > 0) {
      parts.push(
        `${missingSecure.length} of ${cookies.length} ${plural(cookies.length, "cookie")} (${missingSecure.map((cookie) => cookie.name).join(", ")}) ${missingSecure.length === 1 ? "does" : "do"} not carry the Secure attribute on an HTTPS page`,
      );
    }
    return failResult(snapshot, {
      ...shared,
      summary: `${parts.join("; and ")}. ${limitation}`,
      confirmation: "CONFIRMED",
      fix: COOKIE_FIX,
      evidence,
    });
  }

  const httpOnlyNote =
    missingHttpOnly.length === 0
      ? ""
      : ` ${missingHttpOnly.length} of them ${missingHttpOnly.length === 1 ? "is" : "are"} readable by JavaScript — that is correct for some cookies and wrong for a session cookie, and we cannot tell which yours is, so we are not scoring it.`;

  return passResult(snapshot, {
    ...shared,
    summary: `The home page sets ${cookies.length} ${plural(cookies.length, "cookie")} and ${cookies.length === 1 ? "it carries" : "they all carry"} the attributes we check for.${httpOnlyNote} ${limitation}`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * SEC-009 — security.inline-credential-signatures (critical)
 * ------------------------------------------------------------------ */

const INLINE_SECRET_FIX: FixPlan = {
  summary:
    "Treat the matched credential as compromised: rotate it at the provider first, then remove it from the page.",
  effort: "M",
  precheck: [
    "Confirm the match is real before doing anything else. Open the page source, find the value at the location in the evidence, and check it against your provider's dashboard. A fake value in an example or a test fixture looks identical to a real one from outside.",
    "If it is real, assume it has already been copied. Anything published in a web page has been read by crawlers and archives.",
    "Find every place the value is used, so rotating it does not take a working feature down with it.",
  ],
  apply: [
    "Rotate the credential at the provider first. This is the step that actually protects you; removing it from the page does nothing on its own, because the old value stays in caches and archives.",
    "Move the new value into a server-side environment variable. In Next.js that means a variable WITHOUT the NEXT_PUBLIC_ prefix — anything with that prefix is compiled into the browser bundle on purpose.",
    "Move the code that uses it to the server: an API route, a server action, or an edge function that the browser calls instead of holding the key itself.",
    "Deploy, then check the provider's logs for use of the old value while it was public.",
  ],
  verify: [
    "Reload the page, view source, and confirm the value is no longer present.",
    "Confirm the feature that used the credential still works with the new one.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "There is no rollback for the rotation, and there should not be — the old value must stay dead. If the feature breaks, fix the server-side wiring rather than putting the credential back into the page.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateInlineCredentials(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.inline-credential-signatures",
    catalogId: "SEC-009",
    pillar: "security",
    severity: "critical",
    title: "No private credentials written into the page itself",
    whyItMatters:
      "A server-side key pasted into a page is readable by everyone who loads it, including crawlers and archives, and it usually carries the authority to spend money, read your database or send mail as you. This check looks only for values that could not be anything except a private credential — public keys that are meant to ship in the browser are inventoried elsewhere and are not a problem.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not read the markup of your page." },
      context.outcome,
    );
  }

  const { dom } = context;
  const findings = scanForPrivateCredentials(htmlChunks(snapshot, dom));

  const scopeNote =
    "We match a fixed list of high-confidence signatures against the inline markup we captured — not against your full page source, and not against your bundled JavaScript. A pass means none of those signatures appeared in what we read, not that your site holds no secrets.";

  if (findings.length === 0) {
    return passResult(snapshot, {
      ...shared,
      summary: `None of the private-credential signatures we look for appeared in the inline markup of this page. ${scopeNote}`,
      evidence: [
        evidenceItem(
          "text",
          "Private-credential signatures matched in inline markup",
          { matches: 0, signaturesChecked: "Stripe live keys, provider secret keys, private-key blocks, service-account credentials, service_role tokens" },
          "No match",
          pointerAnchor(snapshot, "/root/dom", "inline markup"),
        ),
      ],
    });
  }

  const shown = findings.slice(0, MAX_FINDINGS);
  const evidence: EvidenceItem[] = shown.map((finding) =>
    evidenceItem(
      "text",
      `Possible ${finding.label}`,
      { signature: finding.signatureId, where: finding.where, value: finding.redacted },
      "No private credential in markup the browser can read",
      finding.anchor,
    ),
  );
  evidence.push(
    evidenceItem(
      "text",
      "Total signature matches",
      { matches: findings.length, shown: shown.length },
      "No match",
      pointerAnchor(snapshot, "/root/dom", "inline markup"),
    ),
  );

  const labels = [...new Set(findings.map((finding) => finding.label))];
  return failResult(snapshot, {
    ...shared,
    summary: `We matched ${findings.length} ${plural(findings.length, "value")} in your page's inline markup against signatures that only private credentials use (${labels.join(", ")}). We have redacted ${findings.length === 1 ? "it" : "them"} — this report stores a prefix and a fingerprint, never the value. Confirm the match is a real key rather than a placeholder before you act, then rotate it at the provider. ${scopeNote}`,
    confirmation: "CONFIRMED",
    fix: INLINE_SECRET_FIX,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * Definitions
 * ------------------------------------------------------------------ */

export const securityChecks: readonly CheckDefinition[] = [
  {
    id: "security.hsts",
    version: 1,
    pillar: "security",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateHsts,
  },
  {
    id: "security.csp",
    version: 1,
    pillar: "security",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateCsp,
  },
  {
    id: "security.framing",
    version: 1,
    pillar: "security",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateFraming,
  },
  {
    id: "security.nosniff",
    version: 1,
    pillar: "security",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateNosniff,
  },
  {
    id: "security.referrer-policy",
    version: 1,
    pillar: "security",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateReferrerPolicy,
  },
  {
    id: "security.permissions-policy",
    version: 1,
    pillar: "security",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluatePermissionsPolicy,
  },
  {
    id: "security.mixed-content",
    version: 1,
    pillar: "security",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateMixedContent,
  },
  {
    id: "security.cookie-flags",
    version: 1,
    pillar: "security",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateCookieFlags,
  },
  {
    id: "security.inline-credential-signatures",
    version: 1,
    pillar: "security",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateInlineCredentials,
  },
];
