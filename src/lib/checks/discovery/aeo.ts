// src/lib/checks/discovery/aeo.ts
// Catalog AEO-001..AEO-005 — what an AI answer engine or a rich-result parser
// can learn about you from the served HTML.
//
// Two honesty rules govern this whole file:
//   * We read JSON-LD. Microdata and RDFa are markup we do not parse, so a site
//     using them is described as "no JSON-LD", never as "no structured data".
//   * Valid structured data does NOT prove eligibility for a rich result. Google
//     decides that, on its own criteria, and changes them without telling us.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CheckDefinition,
  CheckResult,
  DomFacts,
  EvidenceItem,
  FixPlan,
  JsonValue,
  PageObservation,
  ScanSnapshot,
} from "@/contracts/scanner";
import {
  BODY_REQUIREMENTS,
  asArray,
  asObject,
  collapse,
  evidenceItem,
  failResult,
  gatedResult,
  headerValuesOf,
  htmlContext,
  landmarkCount,
  listOf,
  metaContent,
  notApplicableResult,
  parseUrl,
  passResult,
  plural,
  pointerAnchor,
} from "./shared";
import type { JsonObject } from "./shared";

/* ------------------------------------------------------------------ *
 * Reading the JSON-LD graph
 * ------------------------------------------------------------------ */

interface SchemaNode {
  readonly types: readonly string[];
  readonly object: JsonObject;
  /** Index of the <script type="application/ld+json"> block it came from. */
  readonly blockIndex: number;
}

function typesOf(object: JsonObject): readonly string[] {
  const raw = object["@type"];
  if (typeof raw === "string") return [raw];
  const array = asArray(raw);
  if (array === null) return [];
  return array.filter((entry): entry is string => typeof entry === "string");
}

/** Flatten a JSON-LD document: bare object, array, or `@graph`. */
function collectNodes(value: JsonValue | null, blockIndex: number, depth = 0): SchemaNode[] {
  if (value === null || depth > 4) return [];
  const array = asArray(value);
  if (array !== null) {
    return array.flatMap((entry) => collectNodes(entry, blockIndex, depth + 1));
  }
  const object = asObject(value);
  if (object === null) return [];

  const nodes: SchemaNode[] = [];
  const graph = asArray(object["@graph"]);
  if (graph !== null) {
    for (const entry of graph) nodes.push(...collectNodes(entry, blockIndex, depth + 1));
  }
  const types = typesOf(object);
  if (types.length > 0) nodes.push({ types, object, blockIndex });
  return nodes;
}

function allNodes(dom: DomFacts): readonly SchemaNode[] {
  return dom.jsonLd.flatMap((block, index) => collectNodes(block.parsed, index));
}

function hasField(object: JsonObject, key: string): boolean {
  const value = object[key];
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function stringOf(object: JsonObject, key: string): string | null {
  const value = object[key];
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  const array = asArray(value);
  const first = array?.[0];
  if (typeof first === "string" && first.trim() !== "") return first.trim();
  return null;
}

/**
 * Required properties by type, from schema.org's own definitions plus Google's
 * published structured-data requirements. Deliberately short: we flag what is
 * unambiguously mandatory, not everything that is merely recommended.
 */
const REQUIRED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  organization: ["name"],
  corporation: ["name"],
  localbusiness: ["name", "address"],
  person: ["name"],
  website: ["name", "url"],
  webpage: ["name"],
  product: ["name"],
  service: ["name"],
  softwareapplication: ["name"],
  article: ["headline"],
  blogposting: ["headline"],
  newsarticle: ["headline"],
  breadcrumblist: ["itemListElement"],
  faqpage: ["mainEntity"],
  event: ["name", "startDate"],
  recipe: ["name"],
  jobposting: ["title", "hiringOrganization"],
  videoobject: ["name", "thumbnailUrl"],
};

const IDENTITY_TYPES: readonly string[] = [
  "organization",
  "corporation",
  "localbusiness",
  "website",
  "product",
  "person",
];

/* ================================================================== *
 * AEO-001 — structured data present (warning)
 * ================================================================== */

const JSONLD_FIX: FixPlan = {
  summary: "Add a small block of JSON-LD naming who you are and what this page is.",
  effort: "S",
  precheck: [
    "Decide what this page actually is: a company home page (Organization + WebSite), a product page (Product), an article (Article), a list of questions (FAQPage).",
    "Collect the facts you will put in it: legal or trading name, your canonical URL, your logo URL, your social profile URLs.",
  ],
  apply: [
    'Add a `<script type="application/ld+json">` block to the page head containing an object with "@context": "https://schema.org", an "@type", and the required fields for that type.',
    "Keep it truthful and keep it matching what the page visibly says — invented markup is a manual-action risk, not a shortcut.",
    "In Next.js, render the script in your layout or page. In a plain HTML project, paste it into index.html. Webflow and Framer both allow custom code in the page head.",
    "Deploy.",
  ],
  verify: [
    "Paste the URL into Google's Rich Results Test (search.google.com/test/rich-results) and confirm it detects your type with no errors.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Delete the script block. Nothing visible on the page changes."],
  artifactKinds: ["jsonld", "html_snippet", "fix_prompt"],
};

const JSONLD_SHARED = {
  id: "aeo.structured-data",
  catalogId: "AEO-001",
  pillar: "aeo",
  severity: "warning",
  title: "The page describes itself in structured data",
  whyItMatters:
    "Structured data is the one part of your page written for machines rather than people. It is how Google knows your company's name is a company name, and how an AI assistant answering \"who does X\" can cite you with confidence instead of paraphrasing your hero text.",
} as const;

function evaluateStructuredData(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...JSONLD_SHARED, evidence: [], gatedSummary: "We could not read this page's structured data." },
      context.outcome,
    );
  }
  const { dom } = context;
  const nodes = allNodes(dom);
  const types = [...new Set(nodes.flatMap((node) => node.types))];

  const caveat =
    "We read JSON-LD only. If you describe your business with microdata or RDFa attributes instead, we would not have seen it.";

  if (dom.jsonLd.length === 0) {
    return failResult(snapshot, {
      ...JSONLD_SHARED,
      summary: `The page contains no JSON-LD structured data, so search engines and AI assistants have to infer who you are from your prose. Not every site needs schema markup — but a home page that never states its own organisation name in machine-readable form is leaving that to guesswork. ${caveat}`,
      confirmation: "INFERRED",
      fix: JSONLD_FIX,
      evidence: [
        evidenceItem(
          "element",
          "JSON-LD blocks found",
          [],
          'At least one <script type="application/ld+json"> describing this page',
          pointerAnchor(snapshot, "/root/dom/jsonLd", 'script[type="application/ld+json"]'),
        ),
      ],
    });
  }

  return passResult(snapshot, {
    ...JSONLD_SHARED,
    summary: `The page carries ${dom.jsonLd.length} JSON-LD ${plural(dom.jsonLd.length, "block", "blocks")} declaring ${types.length > 0 ? listOf(types, 6) : "no recognisable @type"}. Whether that markup is valid is checked separately. ${caveat}`,
    evidence: [
      evidenceItem(
        "element",
        "Structured data types declared",
        { blocks: dom.jsonLd.length, nodes: nodes.length, types },
        "At least one JSON-LD block with a recognisable @type",
        dom.jsonLd[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/jsonLd"),
      ),
    ],
  });
}

/* ================================================================== *
 * AEO-002 — structured data validity (critical)
 * ================================================================== */

const JSONLD_VALIDITY_FIX: FixPlan = {
  summary: "Fix the structured-data blocks so they parse and carry the fields their type requires.",
  effort: "S",
  precheck: [
    "Copy each JSON-LD block out of your page source and paste it into any JSON validator. A block that does not parse is usually a stray trailing comma, a smart quote pasted from a document, or an unescaped quote inside a string.",
    "For each @type, look up its required fields on schema.org — a Product needs a name, an Article needs a headline, a BreadcrumbList needs itemListElement.",
  ],
  apply: [
    "Repair the JSON so every block parses.",
    "Add the missing required fields, using the values the page already shows.",
    "If two blocks describe the same thing with the same @id, merge them into one.",
    "Deploy.",
  ],
  verify: [
    "Google's Rich Results Test should report your types with zero errors.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Restore the previous JSON-LD blocks. The page renders identically either way."],
  artifactKinds: ["jsonld", "html_snippet", "fix_prompt"],
};

const JSONLD_VALIDITY_SHARED = {
  id: "aeo.structured-data-validity",
  catalogId: "AEO-002",
  pillar: "aeo",
  severity: "critical",
  title: "Structured data parses and carries its required fields",
  whyItMatters:
    "Broken structured data is worse than none: the effort is spent, the block is in the page, and every parser silently discards it. A block that does not parse as JSON is ignored in full, and one missing a required field is ignored for the feature you added it for.",
} as const;

function evaluateStructuredDataValidity(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...JSONLD_VALIDITY_SHARED,
        evidence: [],
        gatedSummary: "We could not read this page's structured data.",
      },
      context.outcome,
    );
  }
  const { dom } = context;

  if (dom.jsonLd.length === 0) {
    return notApplicableResult(snapshot, {
      ...JSONLD_VALIDITY_SHARED,
      summary: "The page contains no JSON-LD, so there is nothing here to validate.",
      notApplicableReason: "No JSON-LD blocks were found on the page.",
      evidence: [
        evidenceItem(
          "element",
          "JSON-LD blocks found",
          [],
          "Blocks to validate",
          pointerAnchor(snapshot, "/root/dom/jsonLd", 'script[type="application/ld+json"]'),
        ),
      ],
    });
  }

  const parseFailures = dom.jsonLd
    .map((block, index) => ({ block, index }))
    .filter((entry) => entry.block.parseError !== null || entry.block.parsed === null);

  const nodes = allNodes(dom);

  const missingFields: { readonly type: string; readonly missing: readonly string[]; readonly blockIndex: number }[] = [];
  for (const node of nodes) {
    for (const type of node.types) {
      const required = REQUIRED_FIELDS[type.toLowerCase()];
      if (required === undefined) continue;
      const missing = required.filter((field) => !hasField(node.object, field));
      if (missing.length > 0) missingFields.push({ type, missing, blockIndex: node.blockIndex });
    }
  }

  const seenIds = new Map<string, number>();
  const duplicateIds: string[] = [];
  for (const node of nodes) {
    const id = stringOf(node.object, "@id");
    if (id === null) continue;
    const count = (seenIds.get(id) ?? 0) + 1;
    seenIds.set(id, count);
    if (count === 2) duplicateIds.push(id);
  }

  const missingContext = dom.jsonLd
    .map((block, index) => ({ block, index }))
    .filter((entry) => {
      if (entry.block.parsed === null) return false;
      const object = asObject(entry.block.parsed);
      if (object === null) return false;
      return object["@context"] === undefined;
    });

  const typelessBlocks = dom.jsonLd
    .map((block, index) => ({ block, index }))
    .filter((entry) => entry.block.parsed !== null && collectNodes(entry.block.parsed, entry.index).length === 0);

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "element",
      "Structured data blocks",
      dom.jsonLd.map((block, index) => ({
        block: index,
        types: [...block.types],
        parseError: block.parseError,
      })),
      "Every block parses as JSON and declares an @type with its required fields",
      dom.jsonLd[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/jsonLd"),
    ),
  ];
  for (const entry of parseFailures.slice(0, 3)) {
    evidence.push(
      evidenceItem(
        "element",
        `JSON-LD block ${entry.index + 1} failed to parse`,
        entry.block.parseError ?? "the block produced no parseable JSON",
        "Valid JSON",
        entry.block.anchor,
      ),
    );
  }

  const problems: string[] = [];
  if (parseFailures.length > 0) {
    problems.push(
      `${parseFailures.length} ${plural(parseFailures.length, "block does", "blocks do")} not parse as JSON and ${plural(parseFailures.length, "is", "are")} therefore ignored entirely`,
    );
  }
  if (typelessBlocks.length > 0) {
    problems.push(
      `${typelessBlocks.length} ${plural(typelessBlocks.length, "block declares", "blocks declare")} no @type, so nothing can interpret ${plural(typelessBlocks.length, "it", "them")}`,
    );
  }
  if (missingContext.length > 0) {
    problems.push(
      `${missingContext.length} ${plural(missingContext.length, "block is", "blocks are")} missing "@context": "https://schema.org"`,
    );
  }
  if (missingFields.length > 0) {
    problems.push(
      `required fields are missing: ${listOf(missingFields.map((entry) => `${entry.type} needs ${entry.missing.join(", ")}`), 4)}`,
    );
  }
  if (duplicateIds.length > 0) {
    problems.push(`the same @id is declared more than once (${listOf(duplicateIds, 3)})`);
  }

  const eligibilityCaveat =
    "Valid markup does not mean you will get a rich result — Google applies its own eligibility rules on top, and this check does not model them.";

  if (problems.length === 0) {
    return passResult(snapshot, {
      ...JSONLD_VALIDITY_SHARED,
      summary: `All ${dom.jsonLd.length} JSON-LD ${plural(dom.jsonLd.length, "block parses", "blocks parse")} and the ${nodes.length} ${plural(nodes.length, "entity", "entities")} we found carry the fields their type requires. ${eligibilityCaveat}`,
      evidence,
    });
  }

  return failResult(snapshot, {
    ...JSONLD_VALIDITY_SHARED,
    summary: `The structured data on this page has problems: ${problems.join("; ")}. ${eligibilityCaveat}`,
    confirmation: "CONFIRMED",
    fix: JSONLD_VALIDITY_FIX,
    evidence,
  });
}

/* ================================================================== *
 * AEO-003 — identity consistency (warning)
 * ================================================================== */

const IDENTITY_FIX: FixPlan = {
  summary: "State your organisation's name, URL and profiles once, in structured data, and keep them consistent with the page.",
  effort: "S",
  precheck: [
    "Write down the exact name you trade under, your canonical https URL, and the URLs of your official profiles (LinkedIn, X, GitHub, Crunchbase).",
    "Check that the same name appears in your <title> and og:site_name.",
  ],
  apply: [
    'Add or correct an Organization node: {"@context":"https://schema.org","@type":"Organization","name":"…","url":"https://your-domain.com","logo":"https://your-domain.com/logo.png","sameAs":["…"]}.',
    "Make the `url` field your own canonical origin, not a builder subdomain you no longer use.",
    "Deploy.",
  ],
  verify: [
    "Rich Results Test should show one Organization with the name you expect.",
    "Search your company name and confirm the knowledge panel, if you have one, shows the same name and links.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Revert the JSON-LD block to its previous contents."],
  artifactKinds: ["jsonld", "fix_prompt"],
};

const IDENTITY_SHARED = {
  id: "aeo.entity-identity",
  catalogId: "AEO-003",
  pillar: "aeo",
  severity: "warning",
  title: "The page says, in machine-readable form, who you are",
  whyItMatters:
    "When an AI assistant is asked about your company it has to decide that a name on a page refers to an entity in the world. An Organization or WebSite node with a name, a URL and links to your official profiles is the difference between being cited by name and being described as \"a website\".",
} as const;

function evaluateIdentity(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...IDENTITY_SHARED, evidence: [], gatedSummary: "We could not read this page's structured data." },
      context.outcome,
    );
  }
  const { dom, page } = context;
  const nodes = allNodes(dom);
  const identity = nodes.filter((node) =>
    node.types.some((type) => IDENTITY_TYPES.includes(type.toLowerCase())),
  );

  const siteName = metaContent(dom, "og:site_name");
  const title = collapse(dom.titles[0]?.value ?? "");

  if (identity.length === 0) {
    return failResult(snapshot, {
      ...IDENTITY_SHARED,
      summary:
        "Nothing on this page states your organisation, product or site identity in structured data. Some sites leave that out on purpose — a personal project or an unbranded landing page has nothing to declare — but for a business it means every answer engine has to infer your name from your headline.",
      confirmation: "INFERRED",
      fix: IDENTITY_FIX,
      evidence: [
        evidenceItem(
          "element",
          "Identity nodes in structured data",
          [],
          "An Organization, WebSite, Product or Person node with a name and a url",
          pointerAnchor(snapshot, "/root/dom/jsonLd", 'script[type="application/ld+json"]'),
        ),
        evidenceItem(
          "element",
          "Names visible in the markup instead",
          { title, ogSiteName: siteName },
          "The same name, declared in structured data",
          dom.titles[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/titles"),
        ),
      ],
    });
  }

  const declaredNames = identity
    .map((node) => stringOf(node.object, "name") ?? stringOf(node.object, "legalName"))
    .filter((name): name is string => name !== null);
  const declaredUrls = identity
    .map((node) => stringOf(node.object, "url"))
    .filter((url): url is string => url !== null);

  const problems: string[] = [];

  if (declaredNames.length === 0) {
    problems.push("the identity node declares no name");
  } else if (new Set(declaredNames.map((name) => name.toLowerCase())).size > 1) {
    problems.push(`the page declares more than one identity name (${listOf(declaredNames, 3)})`);
  }

  const targetOrigin = parseUrl(page.http.finalUrl)?.origin.toLowerCase() ?? null;
  const offSiteUrls = declaredUrls.filter((url) => {
    const parsed = parseUrl(url);
    if (parsed === null) return true;
    return targetOrigin !== null && parsed.origin.toLowerCase() !== targetOrigin;
  });
  if (offSiteUrls.length > 0) {
    problems.push(
      `the declared url points somewhere other than the site we scanned (${listOf(offSiteUrls, 3)}) — a leftover builder subdomain does this`,
    );
  }

  const nameLower = declaredNames[0]?.toLowerCase() ?? "";
  if (siteName !== null && nameLower !== "" && !siteName.toLowerCase().includes(nameLower) && !nameLower.includes(siteName.toLowerCase())) {
    problems.push(`the structured-data name ("${declaredNames[0] ?? ""}") and og:site_name ("${siteName}") disagree`);
  }

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "element",
      "Identity declared in structured data",
      identity.slice(0, 4).map((node) => ({
        types: [...node.types],
        name: stringOf(node.object, "name"),
        url: stringOf(node.object, "url"),
        sameAs: asArray(node.object["sameAs"])?.length ?? 0,
      })),
      "One consistent name and a url on the origin we scanned",
      dom.jsonLd[identity[0]?.blockIndex ?? 0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/jsonLd"),
    ),
    evidenceItem(
      "element",
      "Names visible elsewhere on the page",
      { title, ogSiteName: siteName },
      "The same name as the structured data declares",
      dom.titles[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/titles"),
    ),
  ];

  if (problems.length === 0) {
    const sameAs = identity.reduce((total, node) => total + (asArray(node.object["sameAs"])?.length ?? 0), 0);
    return passResult(snapshot, {
      ...IDENTITY_SHARED,
      summary: `The page identifies itself as "${declaredNames[0] ?? ""}" via ${listOf(identity.flatMap((node) => node.types), 4)}${sameAs > 0 ? `, with ${sameAs} linked ${plural(sameAs, "profile", "profiles")}` : ", though no sameAs profile links are declared"}. We check that the declaration is internally consistent, not that it is true.`,
      evidence,
    });
  }

  return failResult(snapshot, {
    ...IDENTITY_SHARED,
    summary: `Your machine-readable identity does not line up: ${problems.join("; ")}. That makes it harder for a search engine to connect this site to the entity it already knows about.`,
    confirmation: "CONFIRMED",
    fix: IDENTITY_FIX,
    evidence,
  });
}

/* ================================================================== *
 * AEO-004 — semantic structure (warning)
 * ================================================================== */

const SEMANTIC_FIX: FixPlan = {
  summary: "Wrap the page's real content in <main> and give each section a heading.",
  effort: "S",
  precheck: [
    "Look at your page's top-level layout. Most builder output is a stack of <div>s; you are looking for the one that holds the page's actual content, as opposed to the nav and the footer.",
    "Note which sections currently have no heading at all.",
  ],
  apply: [
    "Change the outer content wrapper to <main>. Use exactly one per page.",
    "Wrap the site navigation in <nav> and the footer in <footer>.",
    "Give each content section an <h2> that says what it is about, rather than a purely decorative label.",
    "Deploy.",
  ],
  verify: [
    "View source: one <main>, a <nav>, a <footer>, and headings that read like a contents list.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Change the tags back to <div>. Styling is unaffected."],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

const SEMANTIC_SHARED = {
  id: "aeo.semantic-structure",
  catalogId: "AEO-004",
  pillar: "aeo",
  severity: "warning",
  title: "The page separates its content from its furniture",
  whyItMatters:
    "An answer engine quoting you needs to know which part of the page is the answer and which part is the nav, the cookie bar and the footer. <main>, <nav> and real section headings draw that line. Without them, an extractor is guessing, and it often quotes your menu.",
} as const;

function evaluateSemanticStructure(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...SEMANTIC_SHARED, evidence: [], gatedSummary: "We could not read this page's structure." },
      context.outcome,
    );
  }
  const { dom } = context;

  const main = landmarkCount(dom, ["main", "role=main"]);
  const article = landmarkCount(dom, ["article"]);
  const nav = landmarkCount(dom, ["nav", "role=navigation"]);
  const section = landmarkCount(dom, ["section", "role=region"]);
  const header = landmarkCount(dom, ["header", "role=banner"]);
  const footer = landmarkCount(dom, ["footer", "role=contentinfo"]);
  const subheadings = dom.headings.filter((heading) => heading.level === 2 || heading.level === 3);

  const observed: JsonValue = {
    main,
    article,
    nav,
    section,
    header,
    footer,
    h2AndH3: subheadings.length,
    words: dom.text.wordCount,
  };

  const evidence = [
    evidenceItem(
      "element",
      "Structural landmarks",
      observed,
      "One <main> (or <article>), a <nav>, and headings that break the content into sections",
      pointerAnchor(snapshot, "/root/dom/landmarks", "main, nav, section, article"),
    ),
  ];

  const problems: string[] = [];
  if (main === 0 && article === 0) {
    problems.push("there is no <main> or <article> element, so nothing marks where your content starts");
  }
  if (main > 1) {
    problems.push(`there are ${main} <main> elements; a page should have exactly one`);
  }
  if (nav === 0 && dom.links.filter((link) => link.kind === "internal").length > 3) {
    problems.push("the navigation is not wrapped in a <nav>, so it reads as page content");
  }
  if (subheadings.length === 0 && dom.text.wordCount > 300) {
    problems.push(`the page has ${dom.text.wordCount} words and no h2 or h3 headings to break them up`);
  }

  if (problems.length === 0) {
    return passResult(snapshot, {
      ...SEMANTIC_SHARED,
      summary: `The page marks out its content properly: ${main > 0 ? "a <main> element" : "an <article> element"}, ${nav} ${plural(nav, "nav landmark", "nav landmarks")} and ${subheadings.length} section ${plural(subheadings.length, "heading", "headings")}. This is a static reading of the markup, not a judgement about how well the page reads.`,
      evidence,
    });
  }

  return failResult(snapshot, {
    ...SEMANTIC_SHARED,
    summary: `${problems.join("; and ")}. This is a heuristic over the served markup — a valid page can be laid out differently — but these are the landmarks extractors look for first.`,
    confirmation: "INFERRED",
    fix: SEMANTIC_FIX,
    evidence,
  });
}

/* ================================================================== *
 * AEO-005 — freshness and authorship signals (info, weight 0)
 * ================================================================== */

const FRESHNESS_SHARED = {
  id: "aeo.freshness-signals",
  catalogId: "AEO-005",
  pillar: "aeo",
  severity: "info",
  title: "Date and authorship signals on the page",
  whyItMatters:
    "Answer engines prefer sources that say when they were written and by whom. This is an inventory of what your markup currently declares — we cannot check whether a date is true, and a marketing page with no date on it is not doing anything wrong.",
} as const;

function lastModifiedOf(page: PageObservation): string | null {
  const values = headerValuesOf(page.http, "last-modified");
  return values[0] ?? null;
}

function evaluateFreshness(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...FRESHNESS_SHARED, evidence: [], gatedSummary: "We could not read this page's date or author signals." },
      context.outcome,
    );
  }
  const { dom, page } = context;
  const nodes = allNodes(dom);

  const found: Record<string, string | null> = {
    "article:published_time": metaContent(dom, "article:published_time"),
    "article:modified_time": metaContent(dom, "article:modified_time"),
    "article:author": metaContent(dom, "article:author"),
    author: metaContent(dom, "author"),
    datePublished: nodes.map((node) => stringOf(node.object, "datePublished")).find((value) => value !== null) ?? null,
    dateModified: nodes.map((node) => stringOf(node.object, "dateModified")).find((value) => value !== null) ?? null,
    "schema author": nodes
      .map((node) => {
        const author = node.object["author"];
        if (typeof author === "string") return author;
        const object = asObject(author);
        return object === null ? null : stringOf(object, "name");
      })
      .find((value) => value !== null && value !== undefined) ?? null,
  };

  const present = Object.entries(found)
    .filter(([, value]) => value !== null && value !== "")
    .map(([key]) => key);
  const lastModified = lastModifiedOf(page);

  const evidence = [
    evidenceItem(
      "element",
      "Date and authorship signals",
      found as unknown as JsonValue,
      "An inventory only — no threshold is applied",
      dom.jsonLd[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/metas"),
    ),
    evidenceItem(
      "header",
      "Last-Modified response header",
      lastModified,
      "An inventory only",
      pointerAnchor(snapshot, "/root/http/headers", "last-modified"),
    ),
  ];

  const summary =
    present.length === 0
      ? `The page declares no publication date, modification date or author. For a marketing or product page that is completely normal. If this page is content you want cited — a guide, a comparison, a changelog — adding datePublished, dateModified and an author is the cheapest way to make it look current.${lastModified === null ? "" : ` The server does report Last-Modified: ${lastModified}, which is about the file, not the content.`}`
      : `The page declares ${listOf(present, 6)}. We record what is declared; we have no way to check whether the dates are accurate or whether the content was really updated then.`;

  return passResult(snapshot, {
    ...FRESHNESS_SHARED,
    summary,
    evidence,
  });
}

/* ================================================================== *
 * Definitions
 * ================================================================== */

export const aeoChecks: readonly CheckDefinition[] = [
  {
    id: "aeo.structured-data",
    version: 1,
    pillar: "aeo",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateStructuredData,
  },
  {
    id: "aeo.structured-data-validity",
    version: 1,
    pillar: "aeo",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateStructuredDataValidity,
  },
  {
    id: "aeo.entity-identity",
    version: 1,
    pillar: "aeo",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateIdentity,
  },
  {
    id: "aeo.semantic-structure",
    version: 1,
    pillar: "aeo",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateSemanticStructure,
  },
  {
    id: "aeo.freshness-signals",
    version: 1,
    pillar: "aeo",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateFreshness,
  },
];
