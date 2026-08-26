// src/lib/checks/experience/cro.ts
// Catalog CRO-001 .. CRO-003.
//
// Hard boundary: we read the markup. We can see that a "Start free trial" link
// exists and where it points. We CANNOT see where it sits on the screen, whether
// it is visible without scrolling, whether it is readable against its background,
// or whether anyone clicks it. Anything about placement or effectiveness is a
// manual task (see ./manual.ts), never an automated verdict.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CheckDefinition,
  CheckResult,
  DomFacts,
  JsonValue,
  LinkFact,
  ScanSnapshot,
} from "@/contracts/scanner";
import {
  BODY_REQUIREMENTS,
  MAX_LISTED_OFFENDERS,
  containsAny,
  evidenceItem,
  failResult,
  gatedResult,
  htmlContext,
  isBlank,
  linkHref,
  matchedNeedles,
  normText,
  notApplicableResult,
  passResult,
  pointerAnchor,
} from "./shared";

/* ------------------------------------------------------------------ *
 * Signature tables
 * ------------------------------------------------------------------ */

const CTA_TEXT_SIGNATURES: readonly string[] = [
  "get started", "start free", "start now", "start your", "try free", "try it free",
  "free trial", "sign up", "signup", "create account", "create your account",
  "book a", "book now", "schedule a", "request a", "request access", "get a quote",
  "get access", "get in touch", "talk to", "contact sales", "contact us",
  "buy now", "add to cart", "checkout", "subscribe", "join the", "join now",
  "download", "apply now", "order now", "reserve", "register", "claim your",
  "see pricing", "view pricing", "get demo", "watch demo", "join waitlist",
  "join the waitlist", "learn more", "read more",
];

/** Wording that signals a real conversion step rather than general navigation. */
const STRONG_CTA_TEXT: readonly string[] = CTA_TEXT_SIGNATURES.filter(
  (phrase) => phrase !== "learn more" && phrase !== "read more",
);

const CTA_HREF_SIGNATURES: readonly string[] = [
  "/signup", "/sign-up", "/register", "/get-started", "/start", "/checkout", "/cart",
  "/book", "/demo", "/trial", "/pricing", "/apply", "/order", "/waitlist", "/subscribe",
  "calendly.com", "cal.com", "typeform.com", "tally.so", "docs.google.com/forms",
  "forms.gle", "buy.stripe.com", "checkout.stripe.com", "lemonsqueezy.com", "gumroad.com",
];

const PLACEHOLDER_HREFS: readonly string[] = ["#", "", "javascript:void(0)", "javascript:void(0);", "javascript:;", "#!"];

const CONTACT_TEXT_SIGNATURES: readonly string[] = [
  "contact", "get in touch", "talk to us", "support", "help centre", "help center",
  "customer support", "email us", "message us", "book a call", "reach us",
];

const CONTACT_HREF_SIGNATURES: readonly string[] = [
  "/contact", "/support", "/help", "/get-in-touch", "calendly.com", "cal.com",
];

const OFFER_SIGNATURES: readonly string[] = [
  "pricing", "price", "per month", "per year", "/mo", "/month", "free plan", "free tier",
  "free trial", "money-back", "money back", "refund", "guarantee", "cancel anytime",
  "no credit card", "starts at", "from $", "plans", "billed annually", "billed monthly",
];

/* ------------------------------------------------------------------ *
 * CRO-001 — a primary call to action exists and goes somewhere
 * ------------------------------------------------------------------ */

interface CtaCandidate {
  readonly label: string;
  readonly href: string;
  readonly rawHref: string;
  readonly source: "link" | "button";
  readonly matched: readonly string[];
  readonly strong: boolean;
  readonly link: LinkFact | null;
  readonly anchorPointer: string;
  readonly anchorIndex: number;
}

export function ctaCandidates(dom: DomFacts): readonly CtaCandidate[] {
  const found: CtaCandidate[] = [];

  dom.links.forEach((link, index) => {
    const text = normText(link.text);
    const href = linkHref(link);
    const textMatches = matchedNeedles(text, CTA_TEXT_SIGNATURES);
    const hrefMatches = matchedNeedles(href, CTA_HREF_SIGNATURES);
    if (textMatches.length === 0 && hrefMatches.length === 0) return;
    found.push({
      label: link.text.trim(),
      href,
      rawHref: link.hrefRaw.trim(),
      source: "link",
      matched: [...textMatches, ...hrefMatches],
      strong: containsAny(text, STRONG_CTA_TEXT) || hrefMatches.length > 0,
      link,
      anchorPointer: `/root/dom/links/${index}`,
      anchorIndex: index,
    });
  });

  dom.forms.forEach((form, formIndex) => {
    form.controls.forEach((control, controlIndex) => {
      const isButton =
        control.tag.toLowerCase() === "button" ||
        ["submit", "image"].includes((control.type ?? "").toLowerCase());
      if (!isButton) return;
      const label = control.accessibleName ?? control.labelText ?? "";
      if (isBlank(label)) return;
      const matches = matchedNeedles(normText(label), CTA_TEXT_SIGNATURES);
      found.push({
        label: label.trim(),
        href: normText(form.action ?? ""),
        rawHref: (form.action ?? "").trim(),
        source: "button",
        matched: matches.length > 0 ? matches : ["form submit button"],
        strong: true,
        link: null,
        anchorPointer: `/root/dom/forms/${formIndex}/controls/${controlIndex}`,
        anchorIndex: -1,
      });
    });
  });

  return found;
}

function isPlaceholder(candidate: CtaCandidate): boolean {
  if (candidate.source === "button") return false;
  return PLACEHOLDER_HREFS.includes(candidate.rawHref.toLowerCase());
}

const PLACEMENT_CAVEAT =
  "We read the markup, so we can tell you the button exists and where it points — we cannot tell you whether it is visible without scrolling, or whether it stands out. Those are on your manual checklist.";

function evaluatePrimaryCta(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "cro.primary-cta",
    catalogId: "CRO-001",
    pillar: "cro",
    severity: "warning",
    title: "There is a clear next step to take",
    whyItMatters:
      "A visitor who likes what they read needs one obvious thing to do next: start, book, buy or join. If the page only offers navigation, the visit ends with nothing gained. This is the difference between traffic and customers.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not look for a call to action on this page." },
      context.outcome,
    );
  }
  const { dom } = context;

  const candidates = ctaCandidates(dom);
  const strong = candidates.filter((candidate) => candidate.strong);
  const placeholders = candidates.filter(isPlaceholder);
  const working = candidates.filter((candidate) => !isPlaceholder(candidate));

  const inventory: JsonValue = candidates.slice(0, 10).map((candidate) => ({
    label: candidate.label,
    destination: candidate.rawHref,
    kind: candidate.source,
    matchedOn: [...candidate.matched],
  }));

  const inventoryEvidence = evidenceItem(
    "element",
    "Call-to-action candidates in the HTML",
    inventory,
    "At least one action-shaped link or button pointing at a real destination",
    pointerAnchor(snapshot, "/root/dom/links"),
  );

  const fixSummary =
    "Add one obvious primary action to the page and point it at a page that exists.";
  const fix = {
    summary: fixSummary,
    effort: "S" as const,
    precheck: [
      "Decide the single thing you want a first-time visitor to do: book a call, start a trial, join the waitlist, buy.",
      "Confirm the page that action leads to actually exists and works.",
    ],
    apply: [
      "Add one button near the top of the page with wording that names the action, e.g. \"Start free trial\" or \"Book a 15-minute call\", not \"Submit\" or \"Learn more\".",
      "Point it at the real destination — a signup page, a Calendly link, a checkout — never at #.",
      "Repeat the same button once more at the bottom of the page.",
      "Deploy.",
    ],
    verify: [
      "Open the page in a private window, click the button and confirm you land where you intended.",
      "Ask someone who has never seen the site what they think they are supposed to do. They should say it without hesitating.",
      "Re-run the Preflight scan.",
    ],
    rollback: ["Remove the button you added. Nothing else on the page depends on it."],
    artifactKinds: ["html_snippet", "fix_prompt"],
  };

  if (candidates.length === 0) {
    return failResult(snapshot, {
      ...shared,
      summary: `We found no action-shaped link or button in the HTML — nothing that reads like start, book, buy, subscribe or contact. ${PLACEMENT_CAVEAT}`,
      confirmation: "INFERRED",
      fix,
      evidence: [
        evidenceItem(
          "element",
          "Call-to-action candidates in the HTML",
          { linksInspected: dom.links.length, candidatesFound: 0 },
          "At least one action-shaped link or button",
          pointerAnchor(snapshot, "/root/dom/links"),
        ),
      ],
    });
  }

  if (working.length === 0) {
    const offenders = placeholders.slice(0, MAX_LISTED_OFFENDERS).map((candidate) =>
      evidenceItem(
        "element",
        "Call to action with no destination",
        { label: candidate.label, href: candidate.rawHref },
        "A real URL, not #",
        candidate.link?.anchor ?? pointerAnchor(snapshot, candidate.anchorPointer),
      ),
    );
    return failResult(snapshot, {
      ...shared,
      summary: `Every call-to-action we found points at "#" — a placeholder link that goes nowhere. ${PLACEMENT_CAVEAT}`,
      confirmation: "CONFIRMED",
      fix: {
        ...fix,
        summary: "Point your existing call-to-action buttons at real destinations instead of #.",
      },
      evidence: [inventoryEvidence, ...offenders],
    });
  }

  const headline = working.find((candidate) => candidate.strong) ?? working[0];
  const headlineLabel = headline === undefined ? "" : headline.label;

  return passResult(snapshot, {
    ...shared,
    summary: `We found ${candidates.length} action-shaped link${candidates.length === 1 ? "" : "s"} or button${candidates.length === 1 ? "" : "s"}${headlineLabel === "" ? "" : `, for example "${headlineLabel}"`}${strong.length === 0 ? ', though the wording is soft (things like "learn more") rather than a clear next step' : ""}${placeholders.length > 0 ? `. ${placeholders.length} of them still point at "#"` : ""}. ${PLACEMENT_CAVEAT}`,
    evidence: [inventoryEvidence],
  });
}

/* ------------------------------------------------------------------ *
 * CRO-002 — there is a way to reach a human
 * ------------------------------------------------------------------ */

function evaluateContactPath(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "cro.contact-path",
    catalogId: "CRO-002",
    pillar: "cro",
    severity: "warning",
    title: "Visitors can reach you",
    whyItMatters:
      "Serious buyers ask a question before they commit, and a site with no way to reach anyone reads as abandoned. An email address, a phone number, a contact form or a booking link all count — you just need one that a stranger can find.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not look for a way to contact you." },
      context.outcome,
    );
  }
  const { dom } = context;

  const mailto = dom.links.filter((link) => link.kind === "mailto");
  const tel = dom.links.filter((link) => link.kind === "tel");
  const contactLinks = dom.links.filter((link) => {
    const text = normText(link.text);
    const href = linkHref(link);
    return containsAny(text, CONTACT_TEXT_SIGNATURES) || containsAny(href, CONTACT_HREF_SIGNATURES);
  });
  const emailFields = dom.forms.flatMap((form) =>
    form.controls.filter(
      (control) =>
        (control.type ?? "").toLowerCase() === "email" ||
        normText(control.name).includes("email"),
    ),
  );

  const observed: JsonValue = {
    mailtoLinks: mailto.length,
    telLinks: tel.length,
    contactPageLinks: contactLinks.length,
    formsWithAnEmailField: emailFields.length,
  };

  const evidence = [
    evidenceItem(
      "element",
      "Ways to make contact found in the HTML",
      observed,
      "At least one of: mailto link, tel link, contact page link, or a form with an email field",
      pointerAnchor(snapshot, "/root/dom/links"),
    ),
  ];

  const total = mailto.length + tel.length + contactLinks.length + emailFields.length;
  if (total === 0) {
    return failResult(snapshot, {
      ...shared,
      summary:
        "We found no email link, phone link, contact page link or contact form in the HTML — there is no visible way for a visitor to reach you from this page.",
      confirmation: "INFERRED",
      fix: {
        summary: "Add one reachable contact route to the page footer.",
        effort: "XS",
        precheck: [
          "Decide which route you will actually monitor: an inbox, a phone, a form, or a booking link.",
          "If it is an inbox, confirm mail sent to it arrives and is read.",
        ],
        apply: [
          'Add a footer line such as: Questions? <a href="mailto:hello@yourdomain.com">hello@yourdomain.com</a>.',
          "If you prefer a form or a booking link, link to it with wording that says what happens next.",
          "Deploy.",
        ],
        verify: [
          "From your phone, on the live site, use the contact route and confirm the message reaches you.",
          "Re-run the Preflight scan.",
        ],
        rollback: ["Remove the footer line you added."],
        artifactKinds: ["html_snippet", "fix_prompt"],
      },
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `There is a contact route in the HTML (${[
      mailto.length > 0 ? `${mailto.length} email link${mailto.length === 1 ? "" : "s"}` : null,
      tel.length > 0 ? `${tel.length} phone link${tel.length === 1 ? "" : "s"}` : null,
      contactLinks.length > 0 ? `${contactLinks.length} contact link${contactLinks.length === 1 ? "" : "s"}` : null,
      emailFields.length > 0 ? `${emailFields.length} email field${emailFields.length === 1 ? "" : "s"} in a form` : null,
    ]
      .filter((part): part is string => part !== null)
      .join(", ")}). We cannot prove the inbox is monitored or that the form actually delivers — send yourself a test message.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * CRO-003 — offer, pricing and guarantee language (inventory only, weight 0)
 * ------------------------------------------------------------------ */

function evaluateOfferClarity(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "cro.offer-clarity",
    catalogId: "CRO-003",
    pillar: "cro",
    severity: "info",
    title: "Offer and pricing language on the page",
    whyItMatters:
      "People decide faster when the price, the plan or the guarantee is on the page instead of behind a sales call. This is an inventory of what we could see, not a judgement — plenty of good businesses deliberately keep pricing off the home page.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not inventory this page's offer language." },
      context.outcome,
    );
  }
  const { dom } = context;

  const haystack = normText(
    [
      dom.headings.map((heading) => heading.text).join(" "),
      dom.links.map((link) => `${link.text} ${link.hrefRaw}`).join(" "),
      dom.text.excerpt?.text ?? "",
    ].join(" "),
  );
  const matches = matchedNeedles(haystack, OFFER_SIGNATURES);

  if (matches.length === 0) {
    return notApplicableResult(snapshot, {
      ...shared,
      summary:
        "We found no pricing, plan or guarantee wording in the part of the page we captured. Not every business puts it on the home page, so there is nothing to score here.",
      notApplicableReason: "No offer, pricing or guarantee language in the captured text.",
      evidence: [
        evidenceItem(
          "text",
          "Offer language found",
          [],
          "Pricing, plan or guarantee wording, where the business model calls for it",
          pointerAnchor(snapshot, "/root/dom/text"),
        ),
      ],
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The page mentions ${matches.slice(0, 6).map((match) => `"${match}"`).join(", ")}${matches.length > 6 ? ` and ${matches.length - 6} more` : ""}. We only read headings, link text and the opening of the page body, so this is an inventory rather than a full picture.`,
    evidence: [
      evidenceItem(
        "text",
        "Offer language found",
        [...matches],
        "Pricing, plan or guarantee wording, where the business model calls for it",
        pointerAnchor(snapshot, "/root/dom/text"),
      ),
    ],
  });
}

/* ------------------------------------------------------------------ *
 * Definitions
 * ------------------------------------------------------------------ */

export const croChecks: readonly CheckDefinition[] = [
  {
    id: "cro.primary-cta",
    version: 1,
    pillar: "cro",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluatePrimaryCta,
  },
  {
    id: "cro.contact-path",
    version: 1,
    pillar: "cro",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateContactPath,
  },
  {
    id: "cro.offer-clarity",
    version: 1,
    pillar: "cro",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateOfferClarity,
  },
];
