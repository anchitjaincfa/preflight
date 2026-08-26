// src/lib/checks/discovery/seo.ts
// Catalog SEO-001..SEO-009 — everything about indexability and on-page SEO that
// one root HTML GET plus its response headers can honestly establish.
//
// SEO-001 is the flagship finding: a site shipped to production still carrying
// `noindex` is invisible to Google, and the person who built it almost never
// knows. It is the only blocker in this file, and it is only ever CONFIRMED on
// evidence we read off the fetched response.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CapabilityRequirement,
  CheckDefinition,
  CheckResult,
  EvidenceItem,
  FixPlan,
  JsonValue,
  LinkFact,
  ScanSnapshot,
} from "@/contracts/scanner";
import { directiveJson, readIndexing } from "./indexing";
import {
  HEAD_REQUIREMENTS,
  BODY_REQUIREMENTS,
  ROOT_REQUIREMENTS,
  ambiguousResult,
  collapse,
  describeRegion,
  evidenceItem,
  failResult,
  findMeta,
  gatedResult,
  htmlContext,
  isBlank,
  linkHref,
  listOf,
  observationAnchor,
  parseUrl,
  passResult,
  plural,
  pointerAnchor,
  prerequisiteGate,
  requirementOutcome,
  sameOrigin,
  unknownResult,
  unmetCapability,
  utf8Length,
} from "./shared";

/* ================================================================== *
 * SEO-001 — noindex (blocker)
 * ================================================================== */

const NOINDEX_FIX: FixPlan = {
  summary: "Remove the noindex directive from the page and from the response headers, then ask Google to recrawl.",
  effort: "S",
  precheck: [
    "Decide whether this is deliberate. A staging site, a private client portal or a thank-you page is supposed to carry noindex — if that is what this URL is, stop here and mark the finding as intended.",
    "Search your project for the word noindex. In a Next.js app look in app/layout.tsx, any page's `metadata` export, middleware.ts and next.config.ts headers. In a Vite/Lovable/Bolt project look in index.html. In Webflow it is Project settings -> SEO, and per page under Page settings -> SEO. In Framer it is Site settings -> General.",
    "Check your host too: Vercel and Netlify can add an X-Robots-Tag header from vercel.json or netlify.toml, and password-protected preview deployments add one automatically.",
  ],
  apply: [
    'Delete the `<meta name="robots" content="noindex">` tag, or change its content to "index, follow".',
    "Delete any X-Robots-Tag header that contains noindex from your host config.",
    "If the noindex only exists on your preview/staging domain, leave it there and change only production.",
    "Deploy.",
  ],
  verify: [
    "Re-fetch the page and confirm neither the HTML nor the response headers mention noindex. `curl -sI https://your-domain.com | grep -i x-robots-tag` should print nothing.",
    "In Google Search Console open URL Inspection, paste the URL, and confirm it no longer says \"Excluded by 'noindex' tag\". Then click Request Indexing.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    'Put the tag or header back exactly as it was: `<meta name="robots" content="noindex">`. The page returns to being hidden from search within a few days.',
  ],
  artifactKinds: ["html_snippet", "fix_prompt", "header_config"],
};

const NOINDEX_SHARED = {
  id: "seo.noindex",
  catalogId: "SEO-001",
  pillar: "seo",
  severity: "blocker",
  title: "Search engines are allowed to index the home page",
  whyItMatters:
    "A page marked noindex is removed from Google entirely: no ranking, no traffic, no way to be found by anyone who is not handed the link. This is the single most common way a freshly launched site ends up invisible — the flag gets set while the site is being built, and nobody remembers to take it off.",
} as const;

function evaluateNoindex(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const gatedInit = {
    ...NOINDEX_SHARED,
    evidence: [],
    gatedSummary: "We could not tell whether this page blocks search engines.",
  };

  const outcome = requirementOutcome(snapshot, ROOT_REQUIREMENTS);
  if (outcome.kind !== "OK") return gatedResult(snapshot, gatedInit, outcome);

  const page = snapshot.root;
  if (page === null) {
    return gatedResult(snapshot, gatedInit, {
      kind: "UNKNOWN",
      gate: prerequisiteGate([
        unmetCapability(snapshot, "http.root", "we never got a response for the home page"),
      ]),
    });
  }

  const facts = readIndexing(page, "/root");
  const domAvailable = snapshot.capabilities["dom.raw"].state === "AVAILABLE" && page.dom !== null;

  const limits =
    "We read the HTML the server sent us. A tag that JavaScript adds or removes in the browser is not visible to us.";

  if (facts.blocking.length > 0) {
    const header = facts.blocking.filter((entry) => entry.source === "header");
    const meta = facts.blocking.filter((entry) => entry.source === "meta");
    const where: string[] = [];
    if (header.length > 0) where.push("the X-Robots-Tag response header");
    for (const entry of meta) {
      where.push(`a <meta name="${entry.agent === "*" ? "robots" : entry.agent}"> tag ${describeRegion(entry.region)}`);
    }

    return failResult(snapshot, {
      ...NOINDEX_SHARED,
      summary: `This page tells search engines not to index it, via ${listOf(where, 4)}. As long as that is true the page cannot appear in Google results at all. If this is a staging URL or a deliberately private page, this is correct and you can mark it as intended. ${limits}`,
      confirmation: "CONFIRMED",
      fix: NOINDEX_FIX,
      evidence: [
        ...facts.blocking.map((directive) =>
          evidenceItem(
            directive.source === "header" ? "header" : "element",
            directive.source === "header"
              ? "X-Robots-Tag response header"
              : `Robots meta tag (${describeRegion(directive.region)})`,
            directiveJson(directive),
            "No noindex directive for search engines",
            directive.anchor,
          ),
        ),
        evidenceItem(
          "text",
          "What this evidence does and does not cover",
          limits,
          "A statement of the limits of a single HTML fetch",
          pointerAnchor(snapshot, "/root/http", page.http.finalUrl),
        ),
      ],
    });
  }

  if (!domAvailable) {
    return ambiguousResult(
      snapshot,
      {
        ...NOINDEX_SHARED,
        evidence: [
          evidenceItem(
            "header",
            "X-Robots-Tag response header",
            facts.directives.filter((entry) => entry.source === "header").map(directiveJson),
            "No noindex directive for search engines",
            observationAnchor(page.id, "/root/http/headers", "x-robots-tag"),
          ),
        ],
        gatedSummary:
          "The response headers do not block indexing, but we could not read the page's HTML, so we cannot rule out a robots meta tag.",
      },
      "dom.raw",
      "we could not parse the home page's HTML, so a <meta name=\"robots\"> tag would have been invisible to us",
    );
  }

  const observed: JsonValue = facts.directives.map(directiveJson);
  const positions = facts.directives
    .filter((entry) => entry.source === "meta")
    .map((entry) => describeRegion(entry.region));

  const declared =
    facts.directives.length === 0
      ? "The page carries no robots directives at all, which means the default — index and follow."
      : `The robots directives we found (${facts.directives.map((entry) => entry.tokens.join(", ")).join("; ")}) all leave indexing on${positions.length > 0 ? `; the meta tag sits ${positions[0]}` : ""}.`;

  return passResult(snapshot, {
    ...NOINDEX_SHARED,
    summary: `Nothing on this page stops Google indexing it. ${declared} ${limits}`,
    evidence: [
      evidenceItem(
        "element",
        "Robots directives found on the fetched response",
        observed,
        "No noindex or none directive aimed at search engines",
        pointerAnchor(snapshot, "/root", page.http.finalUrl),
      ),
    ],
  });
}

/* ================================================================== *
 * SEO-002 — title (critical)
 * ================================================================== */

const TITLE_FIX: FixPlan = {
  summary: "Give the page a short, specific <title> that names what you do.",
  effort: "XS",
  precheck: [
    "Write the title first, on paper: your product or company name, a dash, and what it does, in under 60 characters. \"Acme — invoicing for freelancers\" beats \"Home\".",
    "Find where the head is rendered: `export const metadata = { title: ... }` in a Next.js layout or page, `<title>` in index.html for a Vite/Lovable/Bolt project, Page settings -> SEO title in Webflow or Framer.",
  ],
  apply: [
    "Set the title. Give every page its own — a site where every page is titled the same thing competes with itself.",
    "Deploy.",
  ],
  verify: [
    "View source on the deployed page and confirm the <title> element contains your text.",
    "Search Google for `site:your-domain.com` after a few days and check the headline that appears.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the title you set. The browser tab falls back to showing the URL."],
  artifactKinds: ["html_snippet", "fix_prompt", "meta_kit"],
};

const TITLE_SHARED = {
  id: "seo.title",
  catalogId: "SEO-002",
  pillar: "seo",
  severity: "critical",
  title: "The page has a title",
  whyItMatters:
    "The <title> is the blue headline in Google results, the text in the browser tab, and the default name when someone bookmarks or shares you. With no title, Google invents one from your page text, and the result is usually worse than anything you would have written.",
} as const;

function evaluateTitle(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...TITLE_SHARED, evidence: [], gatedSummary: "We could not read this page's title." },
      context.outcome,
    );
  }
  const { dom } = context;

  const nonEmpty = dom.titles.filter((entry) => !isBlank(entry.value));
  const first = nonEmpty[0];

  if (first === undefined) {
    return failResult(snapshot, {
      ...TITLE_SHARED,
      summary:
        dom.titles.length === 0
          ? "The page has no <title> element, so Google and every browser tab have nothing to show but your URL."
          : "The page has a <title> element but it is empty, which is the same as having none.",
      confirmation: "CONFIRMED",
      fix: TITLE_FIX,
      evidence: [
        evidenceItem(
          "element",
          "Document title",
          dom.titles.map((entry) => entry.value),
          "One non-empty <title> naming the page",
          dom.titles[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/titles", "title"),
        ),
      ],
    });
  }

  const value = collapse(first.value);
  const length = utf8Length(value);
  const notes: string[] = [];
  if (length > 60) {
    notes.push(`it is ${length} characters, so Google will probably cut it off around 60`);
  }
  if (length < 15) {
    notes.push(`it is only ${length} characters, which is rarely enough to say what you do`);
  }
  if (nonEmpty.length > 1) {
    notes.push(`the page declares ${nonEmpty.length} <title> elements and only the first one counts`);
  }

  return passResult(snapshot, {
    ...TITLE_SHARED,
    summary: `The page is titled "${value}"${notes.length > 0 ? `. Worth a look: ${notes.join("; ")}` : "."} We check that a title exists and how long it is; whether it is the right title for your business is a judgement call we cannot make.`,
    evidence: [
      evidenceItem(
        "element",
        "Document title",
        { value, characters: length, titleElements: dom.titles.length },
        "One non-empty <title>, ideally under 60 characters",
        first.anchor,
      ),
    ],
  });
}

/* ================================================================== *
 * SEO-003 — meta description (warning)
 * ================================================================== */

const DESCRIPTION_FIX: FixPlan = {
  summary: "Add a meta description that reads like an advert for the page.",
  effort: "XS",
  precheck: [
    "Write one or two sentences, 120–155 characters, that would make someone click. Say what you do and who it is for.",
    "Find the head: `metadata.description` in a Next.js layout or page, `<meta name=\"description\">` in index.html, or the SEO panel in Webflow/Framer.",
  ],
  apply: [
    'Add `<meta name="description" content="...">` (or set `metadata.description`).',
    "Give each page its own description rather than repeating one sitewide.",
    "Deploy.",
  ],
  verify: [
    "View source and confirm the tag is present with your text.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the tag. Google goes back to picking its own snippet from your page text."],
  artifactKinds: ["html_snippet", "fix_prompt", "meta_kit"],
};

const DESCRIPTION_SHARED = {
  id: "seo.meta-description",
  catalogId: "SEO-003",
  pillar: "seo",
  severity: "warning",
  title: "The page has a meta description",
  whyItMatters:
    "The description is the grey text under your link in Google. It does not affect ranking, but it decides whether the people who already saw you actually click. Without one Google grabs whatever sentence it likes from the page, which on a landing page is often a cookie notice or a nav label.",
} as const;

function evaluateDescription(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...DESCRIPTION_SHARED, evidence: [], gatedSummary: "We could not read this page's meta description." },
      context.outcome,
    );
  }
  const { dom } = context;

  const meta = findMeta(dom, "name", "description");
  const value = collapse(meta?.content);

  if (meta === null || value === "") {
    return failResult(snapshot, {
      ...DESCRIPTION_SHARED,
      summary:
        meta === null
          ? "There is no meta description on this page, so Google will write your search snippet for you."
          : "The meta description tag is present but empty, which is the same as not having one.",
      confirmation: "CONFIRMED",
      fix: DESCRIPTION_FIX,
      evidence: [
        evidenceItem(
          "element",
          "Meta description",
          meta === null ? null : meta.content,
          "A 120–155 character description of this page",
          meta?.anchor ?? pointerAnchor(snapshot, "/root/dom/metas", 'meta[name="description"]'),
        ),
      ],
    });
  }

  const length = utf8Length(value);
  const note =
    length > 160
      ? ` At ${length} characters it will very likely be truncated in results — the useful part is the first 155 or so.`
      : length < 70
        ? ` At ${length} characters there is room to say more.`
        : "";

  return passResult(snapshot, {
    ...DESCRIPTION_SHARED,
    summary: `The page has a meta description (${length} characters).${note} Search engines are free to ignore it and show a different snippet, so this is an influence, not a guarantee.`,
    evidence: [
      evidenceItem(
        "element",
        "Meta description",
        { value, characters: length },
        "A 120–155 character description of this page",
        meta.anchor,
      ),
    ],
  });
}

/* ================================================================== *
 * SEO-004 — canonical declared (warning)
 * ================================================================== */

function canonicalLinks(links: readonly LinkFact[]): readonly LinkFact[] {
  return links.filter((link) => link.rel.some((rel) => rel.toLowerCase() === "canonical"));
}

const CANONICAL_FIX: FixPlan = {
  summary: "Declare the one URL you want indexed for this page.",
  effort: "XS",
  precheck: [
    "Decide the single address this page should live at — with or without www, with or without a trailing slash — and use it consistently.",
    "In Next.js set `metadata.alternates.canonical`. In a plain HTML project add a <link> to the head. Webflow and Framer both have a canonical field in page SEO settings.",
  ],
  apply: [
    'Add `<link rel="canonical" href="https://your-domain.com/the-page">` with an absolute URL, in the head.',
    "Point each page at itself, not all pages at the home page.",
    "Deploy.",
  ],
  verify: [
    "View source and confirm exactly one canonical link, pointing at the URL you expect.",
    "In Search Console's URL Inspection, check that \"User-declared canonical\" matches.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the link tag. Google goes back to choosing a canonical itself."],
  artifactKinds: ["html_snippet", "fix_prompt", "meta_kit"],
};

const CANONICAL_SHARED = {
  id: "seo.canonical",
  catalogId: "SEO-004",
  pillar: "seo",
  severity: "warning",
  title: "A canonical URL is declared",
  whyItMatters:
    "Most sites are reachable at several addresses at once — with and without www, with and without a trailing slash, with tracking parameters bolted on. A canonical tag tells Google which one is the real one, so all the credit lands on a single URL instead of being split between near-duplicates.",
} as const;

function evaluateCanonical(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...CANONICAL_SHARED, evidence: [], gatedSummary: "We could not read this page's canonical tag." },
      context.outcome,
    );
  }
  const { dom, page } = context;
  const canonicals = canonicalLinks(dom.links);
  const first = canonicals[0];

  if (first === undefined) {
    return failResult(snapshot, {
      ...CANONICAL_SHARED,
      summary:
        "No canonical URL is declared on this page. That is not automatically wrong — a small site served at exactly one address does not strictly need one — but it does mean Google picks for you, and it will pick differently for www and non-www.",
      confirmation: "INFERRED",
      fix: CANONICAL_FIX,
      evidence: [
        evidenceItem(
          "element",
          "Canonical link",
          null,
          'One <link rel="canonical" href="..."> with an absolute URL',
          pointerAnchor(snapshot, "/root/dom/links", 'link[rel="canonical"]'),
        ),
      ],
    });
  }

  const href = linkHref(first);
  const parsed = parseUrl(first.hrefResolved ?? first.hrefRaw);
  const note = sameOrigin(parsed?.href ?? null, page.http.finalUrl)
    ? ""
    : " It points at a different site, which is occasionally deliberate — see the canonical-conflict finding.";

  return passResult(snapshot, {
    ...CANONICAL_SHARED,
    summary: `The page declares a canonical URL (${href}).${note} We check that the declaration exists and parses; whether it is the right target is something only you can confirm.`,
    evidence: [
      evidenceItem(
        "url",
        "Canonical link",
        { declared: first.hrefRaw, resolved: first.hrefResolved, count: canonicals.length },
        "One absolute canonical URL",
        first.anchor,
      ),
    ],
  });
}

/* ================================================================== *
 * SEO-005 — canonical conflicts (critical)
 * ================================================================== */

const CANONICAL_CONFLICT_FIX: FixPlan = {
  summary: "Leave exactly one canonical URL on the page, absolute and pointing where you mean.",
  effort: "S",
  precheck: [
    "View source and count the `rel=\"canonical\"` tags. More than one usually means a framework default and a hand-added tag are both firing — a Next.js layout `metadata` plus a component that injects head tags, for example.",
    "Note which of them is the one you want.",
  ],
  apply: [
    "Delete the duplicates so exactly one canonical link remains.",
    "Make the survivor an absolute URL (https://…), not a path.",
    "If the canonical points at another domain, confirm that is intentional; if it is not, point it at this page.",
    "Deploy.",
  ],
  verify: [
    "View source: exactly one canonical link, absolute, pointing at the URL you want indexed.",
    "In Search Console's URL Inspection, confirm Google's selected canonical matches.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Restore the tags you deleted. Indexing behaviour returns to what it was."],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

const CANONICAL_CONFLICT_SHARED = {
  id: "seo.canonical-conflict",
  catalogId: "SEO-005",
  pillar: "seo",
  severity: "critical",
  title: "The canonical declaration is unambiguous",
  whyItMatters:
    "When a page declares two different canonicals, or one that does not parse, Google ignores the lot and decides for itself. A canonical pointing at somebody else's domain is worse: you are formally telling Google to credit them for your page.",
} as const;

function evaluateCanonicalConflict(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...CANONICAL_CONFLICT_SHARED,
        evidence: [],
        gatedSummary: "We could not read this page's canonical tags.",
      },
      context.outcome,
    );
  }
  const { dom, page } = context;
  const canonicals = canonicalLinks(dom.links);

  if (canonicals.length === 0) {
    return passResult(snapshot, {
      ...CANONICAL_CONFLICT_SHARED,
      summary:
        "The page declares no canonical URL, so there is nothing here that could conflict. Whether it should declare one is covered separately.",
      evidence: [
        evidenceItem(
          "element",
          "Canonical links found",
          [],
          "Zero or one canonical link",
          pointerAnchor(snapshot, "/root/dom/links", 'link[rel="canonical"]'),
        ),
      ],
    });
  }

  const values = canonicals.map((link) => ({
    raw: link.hrefRaw,
    resolved: link.hrefResolved,
    parsed: parseUrl(link.hrefResolved ?? link.hrefRaw),
  }));
  const distinct = new Set(values.map((entry) => entry.parsed?.href ?? entry.raw.trim()));

  const unparseable = values.filter((entry) => entry.parsed === null);
  const crossSite = values.filter(
    (entry) => entry.parsed !== null && !sameOrigin(entry.parsed.href, page.http.finalUrl),
  );

  const problems: string[] = [];
  if (canonicals.length > 1 && distinct.size > 1) {
    problems.push(`the page declares ${canonicals.length} canonical links pointing at ${distinct.size} different URLs`);
  } else if (canonicals.length > 1) {
    problems.push(`the page declares the same canonical link ${canonicals.length} times`);
  }
  if (unparseable.length > 0) {
    problems.push(`${unparseable.length} of them ${plural(unparseable.length, "is", "are")} not a usable URL`);
  }
  if (crossSite.length > 0) {
    problems.push(
      `the canonical points at another site (${listOf(crossSite.map((entry) => entry.parsed?.origin ?? "?"), 3)})`,
    );
  }

  const evidence: readonly EvidenceItem[] = canonicals.map((link, index) =>
    evidenceItem(
      "url",
      `Canonical link ${index + 1} of ${canonicals.length}`,
      { raw: link.hrefRaw, resolved: link.hrefResolved },
      "One absolute canonical URL on this site",
      link.anchor,
    ),
  );

  if (problems.length === 0) {
    return passResult(snapshot, {
      ...CANONICAL_CONFLICT_SHARED,
      summary: `One canonical URL is declared and it points at this site (${values[0]?.parsed?.href ?? values[0]?.raw ?? ""}). Nothing conflicting.`,
      evidence,
    });
  }

  // A cross-site canonical alone is a real, sometimes intentional pattern
  // (syndicated content). Multiple or malformed canonicals never are.
  const structural = canonicals.length > 1 || unparseable.length > 0;

  return failResult(snapshot, {
    ...CANONICAL_CONFLICT_SHARED,
    summary: `${problems.join("; and ")}. ${structural ? "Google resolves that by ignoring all of them and choosing a canonical itself." : "Pointing your canonical at another domain tells Google to credit that domain instead of you — which is right for syndicated content and wrong for everything else, so confirm it is deliberate."}`,
    confirmation: structural ? "CONFIRMED" : "INFERRED",
    fix: CANONICAL_CONFLICT_FIX,
    evidence,
  });
}

/* ================================================================== *
 * SEO-006 — H1 (critical)
 * ================================================================== */

const H1_FIX: FixPlan = {
  summary: "Give the page one H1 that says what it is.",
  effort: "XS",
  precheck: [
    "Look at the top of your page. The big line of text there is almost certainly styled with a <div> or a <p>; it should be an <h1>.",
    "In Webflow or Framer, select the heading and set its tag to H1 in the element settings.",
  ],
  apply: [
    "Change the main headline element to <h1>, keeping the same styling.",
    "Use one H1 per page. Section headings below it should be <h2>.",
    "Deploy.",
  ],
  verify: [
    "View source and confirm one <h1> containing your headline text.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Change the tag back to what it was. Nothing else moves — the styling is separate."],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

const H1_SHARED = {
  id: "seo.h1",
  catalogId: "SEO-006",
  pillar: "seo",
  severity: "critical",
  title: "The page has a main heading",
  whyItMatters:
    "The H1 is the one line that tells both a search engine and a screen reader what this page is about. Page builders very often style a headline without marking it as one, so the page looks fine and reads, to a machine, as though it has no subject at all.",
} as const;

function evaluateH1(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...H1_SHARED, evidence: [], gatedSummary: "We could not read this page's headings." },
      context.outcome,
    );
  }
  const { dom } = context;

  const h1s = dom.headings.filter((heading) => heading.level === 1);
  const filled = h1s.filter((heading) => !isBlank(heading.text));
  const firstFilled = filled[0];

  if (firstFilled === undefined) {
    return failResult(snapshot, {
      ...H1_SHARED,
      summary:
        h1s.length === 0
          ? "There is no <h1> anywhere in the served HTML. Your headline is probably there visually but marked up as ordinary text."
          : `The page has ${h1s.length} <h1> ${plural(h1s.length, "element", "elements")} but none of them contain any text.`,
      confirmation: "CONFIRMED",
      fix: H1_FIX,
      evidence: [
        evidenceItem(
          "element",
          "H1 headings",
          h1s.map((heading) => heading.text),
          "One <h1> containing the page's headline",
          h1s[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/headings", "h1"),
        ),
      ],
    });
  }

  const note =
    filled.length > 1
      ? ` The page has ${filled.length} of them; that is worth a look but it is not a defect — modern search engines handle multiple H1s, and a sectioned landing page legitimately has several.`
      : "";

  return passResult(snapshot, {
    ...H1_SHARED,
    summary: `The page's main heading is "${collapse(firstFilled.text)}".${note}`,
    evidence: [
      evidenceItem(
        "element",
        "H1 headings",
        { count: filled.length, texts: filled.slice(0, 5).map((heading) => collapse(heading.text)) },
        "At least one <h1> containing text",
        firstFilled.anchor,
      ),
    ],
  });
}

/* ================================================================== *
 * SEO-007 — heading structure (warning)
 * ================================================================== */

const HEADING_FIX: FixPlan = {
  summary: "Fill in or remove empty headings and stop skipping heading levels.",
  effort: "S",
  precheck: [
    "View source and read the heading levels in order: h1, h2, h3… They should step down one level at a time.",
    "Empty headings are usually a leftover decorative element or a heading whose text moved into a nested span that got emptied.",
  ],
  apply: [
    "Delete headings that contain no text, or give them their text back.",
    "Change any heading that jumps a level (an h4 directly under an h2, say) to the next level down.",
    "Deploy.",
  ],
  verify: [
    "Read the heading outline again in source order; it should read like a table of contents.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Restore the previous heading tags. Layout is unaffected — only the tag names change."],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

const HEADING_SHARED = {
  id: "seo.heading-structure",
  catalogId: "SEO-007",
  pillar: "seo",
  severity: "warning",
  title: "Headings form a readable outline",
  whyItMatters:
    "Headings are how a screen-reader user skims your page and how an AI answer engine works out which paragraph answers which question. Empty headings and skipped levels turn that outline into noise.",
} as const;

function evaluateHeadingStructure(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...HEADING_SHARED, evidence: [], gatedSummary: "We could not read this page's headings." },
      context.outcome,
    );
  }
  const { dom } = context;

  if (dom.headings.length === 0) {
    return passResult(snapshot, {
      ...HEADING_SHARED,
      summary:
        "The served HTML contains no headings at all, so there is no outline to be wrong. The missing main heading is reported separately.",
      evidence: [
        evidenceItem(
          "element",
          "Heading outline",
          [],
          "Headings that step down one level at a time",
          pointerAnchor(snapshot, "/root/dom/headings", "h1..h6"),
        ),
      ],
    });
  }

  const empty = dom.headings.filter((heading) => isBlank(heading.text));
  const skips: string[] = [];
  let previous = 0;
  for (const heading of dom.headings) {
    if (previous !== 0 && heading.level > previous + 1) {
      skips.push(`h${previous} → h${heading.level}`);
    }
    previous = heading.level;
  }

  const outline: JsonValue = dom.headings.slice(0, 25).map((heading) => ({
    level: heading.level,
    text: collapse(heading.text).slice(0, 120),
  }));

  const evidence = [
    evidenceItem(
      "element",
      "Heading outline (first 25)",
      outline,
      "Headings that step down one level at a time and always contain text",
      dom.headings[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/headings"),
    ),
  ];

  if (empty.length === 0 && skips.length === 0) {
    return passResult(snapshot, {
      ...HEADING_SHARED,
      summary: `The page's ${dom.headings.length} headings step down one level at a time and all contain text. Whether the outline actually reads well is still a judgement call.`,
      evidence,
    });
  }

  const problems: string[] = [];
  if (empty.length > 0) {
    problems.push(`${empty.length} ${plural(empty.length, "heading is", "headings are")} empty`);
  }
  if (skips.length > 0) {
    problems.push(`the outline skips ${plural(skips.length, "a level", "levels")} (${listOf(skips, 4)})`);
  }

  return failResult(snapshot, {
    ...HEADING_SHARED,
    summary: `${problems.join(" and ")}. This is a heuristic reading of the served markup, not a verdict on whether your page is well written — but empty and skipped headings are almost always accidental.`,
    confirmation: "INFERRED",
    fix: HEADING_FIX,
    evidence,
  });
}

/* ================================================================== *
 * SEO-008 — URL shape (warning)
 * ================================================================== */

const URL_FIX: FixPlan = {
  summary: "Serve the page at one clean, lower-case URL and redirect the rest to it.",
  effort: "M",
  precheck: [
    "Write down the address you want to be the real one. Lower case, words separated by hyphens, no query string, no index.html.",
    "List the other addresses that currently serve the same page.",
  ],
  apply: [
    "Add permanent (301) redirects from the old addresses to the chosen one. In Next.js use the `redirects()` function in next.config.ts; on Vercel or Netlify use the redirects block in vercel.json / netlify.toml; Webflow and Framer have a redirects panel in site settings.",
    "Point your canonical tag and internal links at the chosen address.",
    "Deploy.",
  ],
  verify: [
    "`curl -sI https://old-address` should return 301 with a Location header pointing at the new one.",
    "Click through your own navigation and confirm you never land on an address with the old shape.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the redirect rules you added. Both addresses serve again as before."],
  artifactKinds: ["redirect_config", "fix_prompt"],
};

const URL_SHARED = {
  id: "seo.url-shape",
  catalogId: "SEO-008",
  pillar: "seo",
  severity: "warning",
  title: "The scanned URL is a clean, shareable address",
  whyItMatters:
    "URLs get typed, pasted into Slack, printed on cards and read aloud. Mixed case and stray query parameters also let the same page be indexed several times over, splitting whatever authority it has earned.",
} as const;

function evaluateUrlShape(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const outcome = requirementOutcome(snapshot, [
    { capability: "target.normalized", whenUnavailable: "UNKNOWN" },
  ]);
  const gatedInit = {
    ...URL_SHARED,
    evidence: [],
    gatedSummary: "We could not work out which URL was actually scanned.",
  };
  if (outcome.kind !== "OK") return gatedResult(snapshot, gatedInit, outcome);

  const target = snapshot.target.finalUrl ?? snapshot.job.normalizedUrl;
  const url = parseUrl(target);
  if (url === null) {
    return unknownResult(snapshot, {
      ...URL_SHARED,
      summary: "The scanned address did not parse as a URL, so there is nothing we can say about its shape.",
      evidence: [
        evidenceItem(
          "url",
          "Scanned URL",
          target,
          "A parseable absolute URL",
          pointerAnchor(snapshot, "/target/finalUrl", target),
        ),
      ],
      gate: prerequisiteGate([
        unmetCapability(snapshot, "target.normalized", "the final URL we scanned did not parse"),
      ]),
    });
  }

  const problems: string[] = [];
  const path = url.pathname;
  if (/[A-Z]/u.test(path)) {
    problems.push("the path contains capital letters, and most servers treat /About and /about as two different pages");
  }
  if (path.includes("_")) {
    problems.push("the path uses underscores; hyphens are the convention search engines read as word breaks");
  }
  if (/\/index\.(html?|php)$/iu.test(path)) {
    problems.push("the address ends in index.html, which duplicates the same page at the folder URL");
  }
  if (path.includes(" ") || path.includes("%20")) {
    problems.push("the path contains spaces");
  }
  if (url.search !== "") {
    problems.push(`the address carries a query string (${url.search}), so the same page can be indexed once per parameter combination`);
  }
  if (url.hash !== "") {
    problems.push("the address carries a fragment, which search engines drop");
  }
  const depth = path.split("/").filter((segment) => segment !== "").length;
  if (depth > 4) {
    problems.push(`the path is ${depth} folders deep, which is hard to read and hard to link to`);
  }

  const observed: JsonValue = {
    requested: snapshot.job.requestedUrl,
    normalized: snapshot.job.normalizedUrl,
    final: snapshot.target.finalUrl,
    path,
    query: url.search === "" ? null : url.search,
    fragment: url.hash === "" ? null : url.hash,
    depth,
  };

  const evidence = [
    evidenceItem(
      "url",
      "Scanned URL",
      observed,
      "A lower-case, hyphenated, query-free path",
      pointerAnchor(snapshot, "/target/finalUrl", url.href),
    ),
  ];

  if (problems.length === 0) {
    return passResult(snapshot, {
      ...URL_SHARED,
      summary: `${url.href} is a clean address: lower case, no query string, no fragment. This is a check of the one URL we scanned, not of every URL on your site, and some products legitimately need parameters in the path.`,
      evidence,
    });
  }

  return failResult(snapshot, {
    ...URL_SHARED,
    summary: `Looking at ${url.href}: ${problems.join("; ")}. This is a convention check on the single URL we scanned — if your product genuinely needs this shape, that is a fair answer.`,
    confirmation: "INFERRED",
    fix: URL_FIX,
    evidence,
  });
}

/* ================================================================== *
 * SEO-009 — internal link inventory (info, weight 0)
 * ================================================================== */

const LINK_INVENTORY_SHARED = {
  id: "seo.internal-links",
  catalogId: "SEO-009",
  pillar: "seo",
  severity: "info",
  title: "Internal links found on the home page",
  whyItMatters:
    "Every page Google knows about was reached by following a link. A home page that links to only one or two other pages leaves the rest of the site depending entirely on your sitemap. This is an inventory, not a score: it counts what the served HTML links to, and says nothing about whether those links work.",
} as const;

function evaluateLinkInventory(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...LINK_INVENTORY_SHARED, evidence: [], gatedSummary: "We could not read this page's links." },
      context.outcome,
    );
  }
  const { dom } = context;

  // `<link>` elements share `dom.links` with `<a>` anchors; a `<link>` always has
  // empty text and at least one rel token, which is how we tell them apart.
  const anchorLike = dom.links.filter((link) => link.text !== "" || link.rel.length === 0);
  const externalCount = dom.links.filter((link) => link.kind === "external").length;
  const byKind = new Map<LinkFact["kind"], number>();
  for (const link of dom.links) {
    byKind.set(link.kind, (byKind.get(link.kind) ?? 0) + 1);
  }
  const internal = dom.links.filter((link) => link.kind === "internal");
  const uniqueInternal = new Set(internal.map((link) => linkHref(link)).filter((href) => href !== ""));
  const nofollowInternal = internal.filter((link) => link.rel.some((rel) => rel === "nofollow"));

  const counts: JsonValue = {
    internal: internal.length,
    uniqueInternalDestinations: uniqueInternal.size,
    external: externalCount,
    fragment: byKind.get("fragment") ?? 0,
    mailto: byKind.get("mailto") ?? 0,
    tel: byKind.get("tel") ?? 0,
    other: byKind.get("other") ?? 0,
    nofollowInternal: nofollowInternal.length,
    elementsRecorded: dom.links.length,
    anchorsRecorded: anchorLike.length,
    capApplied: dom.capsApplied.links,
  };

  const capNote = dom.capsApplied.links
    ? " The page has more links than we record, so these counts are a floor, not a total."
    : "";
  const nofollowNote =
    nofollowInternal.length > 0
      ? ` ${nofollowInternal.length} internal ${plural(nofollowInternal.length, "link is", "links are")} marked nofollow, which asks Google not to follow them.`
      : "";

  return passResult(snapshot, {
    ...LINK_INVENTORY_SHARED,
    summary: `The home page links to ${uniqueInternal.size} distinct ${plural(uniqueInternal.size, "page", "pages")} on your own site (${internal.length} internal ${plural(internal.length, "link", "links")} in total) and ${externalCount} external.${nofollowNote}${capNote} Whether those links actually resolve is checked separately, on a sample.`,
    evidence: [
      evidenceItem(
        "metric",
        "Link inventory",
        counts,
        "An inventory only — no threshold is applied",
        pointerAnchor(snapshot, "/root/dom/links", "a, link"),
      ),
      evidenceItem(
        "url",
        "Internal destinations (first 10)",
        [...uniqueInternal].slice(0, 10),
        "The internal pages this page points at",
        internal[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/links"),
      ),
    ],
  });
}

/* ================================================================== *
 * Definitions
 * ================================================================== */

const TARGET_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "target.normalized", whenUnavailable: "UNKNOWN" },
];

export const seoChecks: readonly CheckDefinition[] = [
  {
    id: "seo.noindex",
    version: 1,
    pillar: "seo",
    severity: "blocker",
    weight: resolveWeight("blocker"),
    requirements: ROOT_REQUIREMENTS,
    evaluate: evaluateNoindex,
  },
  {
    id: "seo.title",
    version: 1,
    pillar: "seo",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateTitle,
  },
  {
    id: "seo.meta-description",
    version: 1,
    pillar: "seo",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateDescription,
  },
  {
    id: "seo.canonical",
    version: 1,
    pillar: "seo",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateCanonical,
  },
  {
    id: "seo.canonical-conflict",
    version: 1,
    pillar: "seo",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateCanonicalConflict,
  },
  {
    id: "seo.h1",
    version: 1,
    pillar: "seo",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateH1,
  },
  {
    id: "seo.heading-structure",
    version: 1,
    pillar: "seo",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateHeadingStructure,
  },
  {
    id: "seo.url-shape",
    version: 1,
    pillar: "seo",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: TARGET_REQUIREMENTS,
    evaluate: evaluateUrlShape,
  },
  {
    id: "seo.internal-links",
    version: 1,
    pillar: "seo",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateLinkInventory,
  },
];
