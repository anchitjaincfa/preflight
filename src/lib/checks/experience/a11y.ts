// src/lib/checks/experience/a11y.ts
// Catalog A11Y-001 .. A11Y-006.
//
// What static HTML can honestly tell us: the document language, images with no
// alt attribute at all, form controls with nothing to name them, links and
// buttons with no name in the markup, landmark elements, and ARIA references
// that point at IDs which do not exist in the served HTML.
//
// What it cannot tell us, and what we therefore never fail a site for:
// colour contrast, visible focus rings, keyboard order, and tap-target size.
// Those become manual review tasks (see ./manual.ts) or PSI evidence.

import type { CheckDefinition, CheckResult, EvidenceItem, FixPlan, JsonValue, ScanSnapshot } from "@/contracts/scanner";
import {
  MAX_LISTED_OFFENDERS,
  BODY_REQUIREMENTS,
  HEAD_REQUIREMENTS,
  ambiguousGate,
  attributeFromExcerpt,
  collectAnchors,
  evidenceItem,
  excerptText,
  failResult,
  gatedResult,
  htmlContext,
  isBlank,
  landmarkCount,
  normText,
  notApplicableResult,
  passResult,
  pointerAnchor,
  unknownResult,
  unmetCapability,
} from "./shared";
import { resolveWeight } from "@/contracts/ruleset";

/* ------------------------------------------------------------------ *
 * A11Y-001 — document language
 * ------------------------------------------------------------------ */

const LANG_PATTERN = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/iu;

function evaluateDocumentLang(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "a11y.document-lang",
    catalogId: "A11Y-001",
    pillar: "a11y",
    severity: "warning",
    title: "Page language is declared",
    whyItMatters:
      "Screen readers pick a voice and pronunciation from the page's language attribute, and browsers use it to offer translation. Without it, an English page can be read aloud with, say, German pronunciation. It is a one-word fix that also helps search engines serve your page to the right people.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not read the page's language attribute." },
      context.outcome,
    );
  }
  const { dom } = context;
  const declared = dom.htmlLang.value;
  const anchor = dom.htmlLang.anchor;
  const confirmation = dom.documentKind === "contentful_html" ? "CONFIRMED" : "INFERRED";

  const fix: FixPlan = {
    summary: 'Add a lang attribute to the <html> element, e.g. <html lang="en">.',
    effort: "XS",
    precheck: [
      "Decide which language the page is written in and find its two-letter code (en, fr, de, es, pt).",
      "Find the file that renders the <html> tag: app/layout.tsx in Next.js, index.html in a Vite or Lovable project, the site settings panel in Webflow or Framer.",
    ],
    apply: [
      'Change <html> to <html lang="en">, using your own language code.',
      "If the page is mostly one language with a few quoted passages in another, leave those passages alone for now.",
      "Deploy the change.",
    ],
    verify: [
      "Load the page, right-click, choose View Page Source and confirm the opening tag now reads <html lang=\"en\">.",
      "Re-run the Preflight scan and confirm this check passes.",
    ],
    rollback: ["Remove the lang attribute you added and redeploy. Nothing else depends on it."],
    artifactKinds: ["html_snippet", "fix_prompt"],
  };

  if (declared === null || isBlank(declared)) {
    return failResult(snapshot, {
      ...shared,
      summary:
        "The <html> element has no lang attribute, so nothing tells a screen reader or a browser which language this page is written in.",
      confirmation,
      fix,
      evidence: [
        evidenceItem(
          "element",
          "lang attribute on <html>",
          declared === null ? null : declared,
          'A language tag such as "en" or "en-GB"',
          anchor,
        ),
      ],
    });
  }

  if (!LANG_PATTERN.test(declared.trim())) {
    return failResult(snapshot, {
      ...shared,
      summary: `The <html> element declares lang="${declared}", which is not a valid language tag, so assistive technology will ignore it.`,
      confirmation,
      fix: {
        ...fix,
        summary: `Replace lang="${declared}" with a valid language tag such as lang="en".`,
      },
      evidence: [
        evidenceItem(
          "element",
          "lang attribute on <html>",
          declared,
          'A valid BCP 47 language tag, e.g. "en" or "en-GB" (hyphens, not underscores)',
          anchor,
        ),
      ],
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The page declares lang="${declared.trim()}". We do not check whether individual passages in another language are marked up.`,
    evidence: [
      evidenceItem("element", "lang attribute on <html>", declared, "A valid language tag", anchor),
    ],
  });
}

/* ------------------------------------------------------------------ *
 * A11Y-002 — images and alt text
 * ------------------------------------------------------------------ */

function evaluateImageAlt(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "a11y.image-alt",
    catalogId: "A11Y-002",
    pillar: "a11y",
    severity: "critical",
    title: "Images carry alt text",
    whyItMatters:
      "Alt text is what a blind visitor hears in place of the picture, and what everyone sees when an image fails to load. An image with no alt attribute at all is announced as the file name, which is noise. Note that alt=\"\" is the correct, deliberate choice for a purely decorative image — we never count those against you.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not inspect the images on this page." },
      context.outcome,
    );
  }
  const { dom } = context;

  if (dom.images.length === 0) {
    return notApplicableResult(snapshot, {
      ...shared,
      summary: "The HTML we received contains no <img> elements, so there is nothing to check here.",
      notApplicableReason: "No <img> elements in the served HTML.",
      evidence: [
        evidenceItem(
          "element",
          "Images found in the HTML",
          0,
          "One or more <img> elements to inspect",
          pointerAnchor(snapshot, "/root/dom/images"),
        ),
      ],
    });
  }

  const missing = dom.images.filter((image) => image.alt === null);
  const decorative = dom.images.filter((image) => image.alt !== null && isBlank(image.alt));
  const described = dom.images.filter((image) => image.alt !== null && !isBlank(image.alt));

  const counts: JsonValue = {
    total: dom.images.length,
    missingAltAttribute: missing.length,
    emptyAltDecorative: decorative.length,
    withAltText: described.length,
    listTruncatedByCollector: dom.capsApplied.images,
  };

  const countEvidence: EvidenceItem = evidenceItem(
    "element",
    "Image alt attributes",
    counts,
    "Every <img> has an alt attribute; decorative images may use alt=\"\"",
    pointerAnchor(snapshot, "/root/dom/images"),
  );

  if (missing.length === 0) {
    return passResult(snapshot, {
      ...shared,
      summary: `All ${dom.images.length} image${dom.images.length === 1 ? "" : "s"} in the HTML have an alt attribute (${described.length} with text, ${decorative.length} deliberately empty for decoration). We cannot judge whether the wording describes the image well — that is a human call.`,
      evidence: [countEvidence],
    });
  }

  const offenders = missing.slice(0, MAX_LISTED_OFFENDERS).map((image, index) =>
    evidenceItem(
      "element",
      `Image without an alt attribute (${index + 1} of ${missing.length})`,
      { src: image.src, width: image.width, height: image.height },
      'alt="a short description", or alt="" if the image is purely decorative',
      image.anchor,
    ),
  );

  return failResult(snapshot, {
    ...shared,
    summary: `${missing.length} of ${dom.images.length} images have no alt attribute at all. ${decorative.length} image${decorative.length === 1 ? " uses" : "s use"} alt="" which is correct for decoration and is not counted as a problem.`,
    confirmation: dom.documentKind === "contentful_html" ? "CONFIRMED" : "INFERRED",
    fix: {
      summary: "Give every image an alt attribute: a short description, or an empty one if it is decorative.",
      effort: "S",
      precheck: [
        "Open the page and list the images that carry meaning (logo, product shots, screenshots, team photos) versus the ones that are pure decoration (background swooshes, dividers, spacer graphics).",
        "For each meaningful image, write the one sentence you would say out loud to describe it to someone on the phone.",
      ],
      apply: [
        'Add alt="..." to each meaningful image with that sentence. Keep it under about 125 characters and do not start with "image of".',
        'Add alt="" (empty, no space) to each purely decorative image so screen readers skip it.',
        "If the image is inside a link and the link has no other text, the alt text must describe where the link goes, not the picture.",
        "Deploy.",
      ],
      verify: [
        "View Page Source and confirm every <img> tag now has an alt attribute.",
        "Re-run the Preflight scan; this check should pass.",
      ],
      rollback: [
        "Alt attributes are additive and change nothing visually. To undo, remove the attributes you added.",
      ],
      artifactKinds: ["html_snippet", "fix_prompt"],
    },
    evidence: [countEvidence, ...offenders],
  });
}

/* ------------------------------------------------------------------ *
 * A11Y-003 — form controls have labels
 * ------------------------------------------------------------------ */

const UNNAMED_EXEMPT_TYPES = new Set(["hidden", "submit", "button", "reset", "image"]);

function evaluateFormLabels(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "a11y.form-labels",
    catalogId: "A11Y-003",
    pillar: "a11y",
    severity: "critical",
    title: "Form fields have labels",
    whyItMatters:
      "A field with no label is announced as just \"edit text\" — the visitor has no idea what to type. Placeholder text is not a label: it disappears the moment someone starts typing. If this is your signup or contact form, unlabelled fields cost you real submissions.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not inspect this page's form fields." },
      context.outcome,
    );
  }
  const { dom } = context;

  const controls = dom.forms.flatMap((form, formIndex) =>
    form.controls.map((control, controlIndex) => ({ control, formIndex, controlIndex })),
  );
  const namable = controls.filter(
    ({ control }) =>
      !(control.tag.toLowerCase() === "button") &&
      !UNNAMED_EXEMPT_TYPES.has((control.type ?? "").toLowerCase()),
  );

  if (dom.forms.length === 0 || namable.length === 0) {
    return notApplicableResult(snapshot, {
      ...shared,
      summary:
        "The HTML we received contains no form fields that need a label, so there is nothing to check here.",
      notApplicableReason: "No labellable form controls in the served HTML.",
      evidence: [
        evidenceItem(
          "element",
          "Form controls found",
          { forms: dom.forms.length, labellableControls: namable.length },
          "One or more inputs, selects or textareas to inspect",
          pointerAnchor(snapshot, "/root/dom/forms"),
        ),
      ],
    });
  }

  const unlabelled = namable.filter(
    ({ control }) => isBlank(control.labelText) && isBlank(control.accessibleName),
  );

  const countEvidence = evidenceItem(
    "element",
    "Form controls and their labels",
    {
      labellableControls: namable.length,
      withoutLabelOrAriaName: unlabelled.length,
      listTruncatedByCollector: dom.capsApplied.forms,
    },
    "Every input, select and textarea has a <label>, aria-label or aria-labelledby",
    pointerAnchor(snapshot, "/root/dom/forms"),
  );

  if (unlabelled.length === 0) {
    return passResult(snapshot, {
      ...shared,
      summary: `All ${namable.length} form field${namable.length === 1 ? "" : "s"} in the HTML have a label or an ARIA name. We match labels in the source markup only; fields that your framework builds in the browser are outside what we can see.`,
      evidence: [countEvidence],
    });
  }

  const offenders = unlabelled.slice(0, MAX_LISTED_OFFENDERS).map(({ control, formIndex, controlIndex }) =>
    evidenceItem(
      "element",
      `Unlabelled field (form ${formIndex + 1}, control ${controlIndex + 1})`,
      { tag: control.tag, type: control.type, name: control.name, required: control.required },
      "A <label for=...> pointing at this field, or an aria-label on it",
      control.anchor,
    ),
  );

  return failResult(snapshot, {
    ...shared,
    summary: `${unlabelled.length} of ${namable.length} form field${namable.length === 1 ? "" : "s"} have no label, aria-label or aria-labelledby in the HTML.`,
    confirmation: dom.documentKind === "contentful_html" ? "CONFIRMED" : "INFERRED",
    fix: {
      summary: "Attach a visible <label> to every form field, or an aria-label where a visible label would not fit.",
      effort: "S",
      precheck: [
        "Open the form and note what each field is asking for.",
        "Check whether each field already has a placeholder — you will keep it, but it does not count as a label.",
      ],
      apply: [
        'Give each field an id, then add <label for="that-id">Your email</label> immediately above it.',
        'Where the design has no room for visible text (a search box with only a magnifier icon), add aria-label="Search" to the field instead.',
        "Leave placeholders as they are; they are a hint, not a name.",
        "Deploy.",
      ],
      verify: [
        "Click each label — the cursor should jump into the matching field. That is proof the association works.",
        "Re-run the Preflight scan.",
      ],
      rollback: ["Remove the labels or aria-label attributes you added; the form behaves exactly as before."],
      artifactKinds: ["html_snippet", "fix_prompt"],
    },
    evidence: [countEvidence, ...offenders],
  });
}

/* ------------------------------------------------------------------ *
 * A11Y-004 — links and buttons have an accessible name
 * ------------------------------------------------------------------ */

function nameFromExcerpt(markup: string): string | null {
  for (const attribute of ["aria-label", "title", "alt", "aria-labelledby"]) {
    const value = attributeFromExcerpt(markup, attribute);
    if (value !== null && !isBlank(value)) return `${attribute}="${value}"`;
  }
  return null;
}

function isAriaHidden(markup: string): boolean {
  return normText(attributeFromExcerpt(markup, "aria-hidden")) === "true";
}

function evaluateAccessibleNames(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "a11y.accessible-names",
    catalogId: "A11Y-004",
    pillar: "a11y",
    severity: "critical",
    title: "Links and buttons say what they do",
    whyItMatters:
      "A link or button with no text is announced as just \"link\" or \"button\". Icon-only controls — a bare hamburger menu, a social icon, an arrow — are the usual culprits. It also hurts search: an empty link passes no signal about the page it points at.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not inspect this page's links and buttons." },
      context.outcome,
    );
  }
  const { dom } = context;

  const buttons = dom.forms.flatMap((form) =>
    form.controls.filter(
      (control) =>
        control.tag.toLowerCase() === "button" ||
        ["submit", "button", "reset", "image"].includes((control.type ?? "").toLowerCase()),
    ),
  );

  if (dom.links.length === 0 && buttons.length === 0) {
    return notApplicableResult(snapshot, {
      ...shared,
      summary: "The HTML we received contains no links or buttons, so there is nothing to name.",
      notApplicableReason: "No links or buttons in the served HTML.",
      evidence: [
        evidenceItem(
          "element",
          "Links and buttons found",
          { links: 0, buttons: 0 },
          "One or more links or buttons to inspect",
          pointerAnchor(snapshot, "/root/dom/links"),
        ),
      ],
    });
  }

  const unnamed: EvidenceItem[] = [];
  let ambiguous = 0;
  let named = 0;

  for (const link of dom.links) {
    if (!isBlank(link.text)) {
      named += 1;
      continue;
    }
    const markup = excerptText(link.anchor);
    if (markup === null) {
      ambiguous += 1;
      continue;
    }
    if (isAriaHidden(markup)) continue;
    if (nameFromExcerpt(markup) !== null) {
      named += 1;
      continue;
    }
    unnamed.push(
      evidenceItem(
        "element",
        "Link with no text and no ARIA name",
        { href: link.hrefResolved ?? link.hrefRaw, text: link.text, rel: [...link.rel] },
        'Visible link text, or aria-label="..." describing where the link goes',
        link.anchor,
      ),
    );
  }

  for (const button of buttons) {
    if (!isBlank(button.accessibleName) || !isBlank(button.labelText)) {
      named += 1;
      continue;
    }
    const markup = excerptText(button.anchor);
    if (markup !== null && isAriaHidden(markup)) continue;
    if (markup !== null && nameFromExcerpt(markup) !== null) {
      named += 1;
      continue;
    }
    if (markup === null) {
      ambiguous += 1;
      continue;
    }
    unnamed.push(
      evidenceItem(
        "element",
        "Button with no accessible name",
        { tag: button.tag, type: button.type, name: button.name },
        'Visible button text, or aria-label="..." describing the action',
        button.anchor,
      ),
    );
  }

  const countEvidence = evidenceItem(
    "element",
    "Links and buttons inspected",
    {
      links: dom.links.length,
      buttons: buttons.length,
      withAName: named,
      withoutAName: unnamed.length,
      couldNotTell: ambiguous,
      listTruncatedByCollector: dom.capsApplied.links,
    },
    "Every link and button has text or an ARIA name",
    pointerAnchor(snapshot, "/root/dom/links"),
  );

  if (unnamed.length > 0) {
    return failResult(snapshot, {
      ...shared,
      summary: `${unnamed.length} link${unnamed.length === 1 ? "" : "s"} or button${unnamed.length === 1 ? "" : "s"} have no text and no ARIA name in the HTML. This is our reading of the markup, not a browser's accessibility tree, so confirm each one in the page before changing it.`,
      confirmation: "INFERRED",
      fix: {
        summary: "Give every icon-only link and button a name, either visible text or an aria-label.",
        effort: "S",
        precheck: [
          "Open the page and find the controls listed in the evidence — they are usually icon buttons in the header, footer social icons, or an arrow on a carousel.",
          "Decide the two or three words that describe what each one does.",
        ],
        apply: [
          'Add aria-label="Open menu" (or the right wording) to each icon-only control.',
          'If the icon is an <img>, give it alt text describing the destination instead, e.g. alt="Preflight on LinkedIn".',
          'If the icon is an inline <svg>, add aria-hidden="true" to the svg and put the aria-label on the surrounding link or button.',
          "Deploy.",
        ],
        verify: [
          "Hover is not enough: turn on VoiceOver (Cmd+F5 on a Mac) and tab through the page. Each control should be announced with your wording.",
          "Re-run the Preflight scan.",
        ],
        rollback: ["Remove the aria-label attributes you added. Nothing visual changes either way."],
        artifactKinds: ["html_snippet", "fix_prompt"],
      },
      evidence: [countEvidence, ...unnamed.slice(0, MAX_LISTED_OFFENDERS)],
    });
  }

  if (ambiguous > 0) {
    return unknownResult(snapshot, {
      ...shared,
      summary: `${ambiguous} link${ambiguous === 1 ? "" : "s"} or button${ambiguous === 1 ? "" : "s"} have no text in the markup and we did not capture enough of the element to tell whether an aria-label names them. We will not guess.`,
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "dom.rendered",
          "some controls have no text in the HTML and we cannot see how the browser names them",
        ),
      ]),
      evidence: [countEvidence],
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `Every one of the ${dom.links.length + buttons.length} links and buttons in the HTML has text or an ARIA name. This approximates the browser's accessibility tree; it does not replace testing with a screen reader.`,
    evidence: [countEvidence],
  });
}

/* ------------------------------------------------------------------ *
 * A11Y-005 — landmarks
 * ------------------------------------------------------------------ */

const MAIN_LANDMARKS = ["main", "role=main"];
const NAV_LANDMARKS = ["nav", "navigation", "role=navigation"];
const HEADER_LANDMARKS = ["header", "banner", "role=banner"];
const FOOTER_LANDMARKS = ["footer", "contentinfo", "role=contentinfo"];

function evaluateLandmarks(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "a11y.landmarks",
    catalogId: "A11Y-005",
    pillar: "a11y",
    severity: "warning",
    title: "Page has a main content landmark",
    whyItMatters:
      "Screen reader users jump straight to the main region instead of listening to your navigation on every page. Without a <main> element they have to tab through the header each time. It costs one tag to fix.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not inspect this page's landmark structure." },
      context.outcome,
    );
  }
  const { dom } = context;

  const main = landmarkCount(dom, MAIN_LANDMARKS);
  const nav = landmarkCount(dom, NAV_LANDMARKS);
  const header = landmarkCount(dom, HEADER_LANDMARKS);
  const footer = landmarkCount(dom, FOOTER_LANDMARKS);

  const observed: JsonValue = { main, nav, header, footer };
  const landmarkEvidence = evidenceItem(
    "element",
    "Landmark elements found",
    observed,
    "At least one <main> region, usually alongside header, nav and footer",
    pointerAnchor(snapshot, "/root/dom/landmarks"),
  );

  if (main > 0) {
    return passResult(snapshot, {
      ...shared,
      summary: `The page has ${main === 1 ? "a main content landmark" : `${main} main landmarks`}${main > 1 ? " — a page should normally have exactly one" : ""} (nav: ${nav}, header: ${header}, footer: ${footer}). Several layouts are valid, so we only look for the main region.`,
      evidence: [landmarkEvidence],
    });
  }

  return failResult(snapshot, {
    ...shared,
    summary: `We found no <main> element or role="main" region in the HTML (nav: ${nav}, header: ${header}, footer: ${footer}). Layouts vary, so treat this as a strong suggestion rather than a rule.`,
    confirmation: "INFERRED",
    fix: {
      summary: "Wrap the page's primary content in a <main> element.",
      effort: "XS",
      precheck: [
        "Identify where your header and navigation end and the actual page content begins, and where it ends before the footer.",
        "Confirm the page does not already have a <main> somewhere further down.",
      ],
      apply: [
        "Wrap that content block in <main> ... </main>. One per page.",
        "Do not put the header, the site navigation or the footer inside it.",
        "Deploy.",
      ],
      verify: [
        "View Page Source and confirm a single <main> wraps the content.",
        "Re-run the Preflight scan.",
      ],
      rollback: ["Replace <main> with a plain <div>. The visual layout is unaffected either way."],
      artifactKinds: ["html_snippet", "fix_prompt"],
    },
    evidence: [landmarkEvidence],
  });
}

/* ------------------------------------------------------------------ *
 * A11Y-006 — ARIA references point at real IDs
 * ------------------------------------------------------------------ */

interface AriaReference {
  readonly attribute: string;
  readonly target: string;
  readonly markup: string;
  readonly anchorIndex: number;
}

function evaluateAriaReferences(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "a11y.aria-references",
    catalogId: "A11Y-006",
    pillar: "a11y",
    severity: "critical",
    title: "ARIA labels point at elements that exist",
    whyItMatters:
      "aria-labelledby and aria-describedby name a control by pointing at another element's id. If that id is not on the page, the control silently loses its name — the markup looks correct but a screen reader announces nothing. This is one of the most common copy-paste accessibility bugs.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not inspect this page's ARIA references." },
      context.outcome,
    );
  }
  const { dom } = context;

  const anchors = collectAnchors(dom);
  const inspected = anchors.filter((anchor) => anchor.excerpt !== null);

  if (inspected.length === 0) {
    return unknownResult(snapshot, {
      ...shared,
      summary:
        "We did not capture any element markup for this page, so we cannot tell whether its ARIA references resolve.",
      gate: ambiguousGate([
        unmetCapability(snapshot, "dom.raw", "no element-level markup was captured for this page"),
      ]),
      evidence: [
        evidenceItem(
          "element",
          "Elements inspected for ARIA references",
          0,
          "Element markup to scan for aria-labelledby / aria-describedby",
          pointerAnchor(snapshot, "/root/dom"),
        ),
      ],
    });
  }

  const ids = new Set(dom.ids);
  const duplicates = new Set(dom.duplicateIds);
  const references: AriaReference[] = [];
  inspected.forEach((anchor, anchorIndex) => {
    const markup = anchor.excerpt?.text ?? "";
    for (const attribute of ["aria-labelledby", "aria-describedby"]) {
      const value = attributeFromExcerpt(markup, attribute);
      if (value === null) continue;
      for (const target of value.split(/\s+/u).filter((token) => token.length > 0)) {
        references.push({ attribute, target, markup, anchorIndex });
      }
    }
  });

  const broken = references.filter((reference) => !ids.has(reference.target));
  const duplicated = references.filter((reference) => duplicates.has(reference.target));

  const countEvidence = evidenceItem(
    "element",
    "ARIA references checked",
    {
      elementsInspected: inspected.length,
      referencesFound: references.length,
      pointingAtMissingId: broken.length,
      pointingAtDuplicatedId: duplicated.length,
      idsOnPage: dom.ids.length,
    },
    "Every aria-labelledby / aria-describedby target exists exactly once on the page",
    pointerAnchor(snapshot, "/root/dom/ids"),
  );

  if (broken.length > 0) {
    const offenders = broken.slice(0, MAX_LISTED_OFFENDERS).map((reference) =>
      evidenceItem(
        "element",
        `${reference.attribute} points at a missing id`,
        { attribute: reference.attribute, target: reference.target },
        `An element with id="${reference.target}" on the same page`,
        inspected[reference.anchorIndex] ?? pointerAnchor(snapshot, "/root/dom"),
      ),
    );
    return failResult(snapshot, {
      ...shared,
      summary: `${broken.length} ARIA reference${broken.length === 1 ? "" : "s"} point at an id that is not in the HTML we received. If your app creates those elements in the browser we may be seeing only half the picture, so confirm in the live page.`,
      confirmation: "INFERRED",
      fix: {
        summary: "Point each aria-labelledby / aria-describedby at an id that really exists, or replace it with aria-label.",
        effort: "S",
        precheck: [
          "For each reference in the evidence, search the page source for that id.",
          "Decide whether the target element was renamed, removed, or is added later by JavaScript.",
        ],
        apply: [
          "Where the target still exists under a different id, update the reference to match.",
          'Where the target is gone, replace the reference with a direct aria-label="..." on the control.',
          "Where the target is created by JavaScript after load, keep the reference but make sure the id is set before the control becomes reachable.",
          "Deploy.",
        ],
        verify: [
          "Turn on VoiceOver (Cmd+F5 on a Mac) and tab to each control — it should be announced with the intended wording.",
          "Re-run the Preflight scan.",
        ],
        rollback: ["Restore the previous attribute values. Nothing visual changes either way."],
        artifactKinds: ["html_snippet", "fix_prompt"],
      },
      evidence: [countEvidence, ...offenders],
    });
  }

  if (references.length === 0) {
    return passResult(snapshot, {
      ...shared,
      summary: `We found no aria-labelledby or aria-describedby attributes among the ${inspected.length} elements we captured, so there are no broken references to report. Elements your app adds in the browser are outside what we can see.`,
      evidence: [countEvidence],
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `All ${references.length} ARIA reference${references.length === 1 ? "" : "s"} point at an id that exists in the HTML${duplicated.length > 0 ? `, though ${duplicated.length} target${duplicated.length === 1 ? " id appears" : " ids appear"} more than once, which makes the result ambiguous in a browser` : ""}.`,
    evidence: [countEvidence],
  });
}

/* ------------------------------------------------------------------ *
 * Definitions
 * ------------------------------------------------------------------ */

export const a11yChecks: readonly CheckDefinition[] = [
  {
    id: "a11y.document-lang",
    version: 1,
    pillar: "a11y",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateDocumentLang,
  },
  {
    id: "a11y.image-alt",
    version: 1,
    pillar: "a11y",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateImageAlt,
  },
  {
    id: "a11y.form-labels",
    version: 1,
    pillar: "a11y",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateFormLabels,
  },
  {
    id: "a11y.accessible-names",
    version: 1,
    pillar: "a11y",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateAccessibleNames,
  },
  {
    id: "a11y.landmarks",
    version: 1,
    pillar: "a11y",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateLandmarks,
  },
  {
    id: "a11y.aria-references",
    version: 1,
    pillar: "a11y",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateAriaReferences,
  },
];
