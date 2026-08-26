// src/lib/checks/discovery/sitemap.ts
// Catalog SITEMAP-001 (found and reachable), SITEMAP-002 (parses) and
// SITEMAP-003 (a bounded sample of the URLs it declares).
//
// SITEMAP-003 is a SAMPLED check and its copy is required to say so. We fetch a
// handful of pages per scan; "the URLs we sampled from your sitemap" is the only
// claim the evidence supports, and "your sitemap is healthy" is not.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CapabilityRequirement,
  CheckDefinition,
  CheckResult,
  EvidenceItem,
  FixPlan,
  JsonValue,
  PageObservation,
  ScanSnapshot,
} from "@/contracts/scanner";
import { readIndexing } from "./indexing";
import { readRobots, robotsDeclaredSitemaps } from "./robots-source";
import {
  ambiguous,
  asArray,
  evidenceItem,
  failResult,
  gatedResult,
  listOf,
  notApplicableResult,
  numberField,
  observationAnchor,
  passResult,
  plural,
  pointerAnchor,
  requirementOutcome,
  resourceAnchor,
  resourceExists,
  sameOrigin,
  sameUrl,
  sampleScope,
  sampledFail,
  sampledPass,
  samplingEvidence,
  samplingForUnit,
  stringField,
  unknownResult,
} from "./shared";

const SITEMAP_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "sitemap", whenUnavailable: "UNKNOWN" },
];

interface SitemapFacts {
  readonly exists: boolean;
  readonly kind: string | null;
  readonly source: string | null;
  readonly attempted: readonly string[];
  readonly urls: readonly string[];
  readonly urlCount: number;
  readonly childSitemaps: readonly string[];
  readonly truncated: boolean;
  readonly cap: number | null;
}

function readSitemap(snapshot: Readonly<ScanSnapshot>): SitemapFacts | null {
  const resource = snapshot.resources.sitemap;
  if (resource === null) return null;
  const parsed = resource.parsed;
  const urls = (asArray(parsed === null ? null : (parsed as { readonly urls?: JsonValue }).urls) ?? []).filter(
    (entry): entry is string => typeof entry === "string",
  );
  const children = (
    asArray(parsed === null ? null : (parsed as { readonly childSitemaps?: JsonValue }).childSitemaps) ?? []
  ).filter((entry): entry is string => typeof entry === "string");
  const attempted = (
    asArray(parsed === null ? null : (parsed as { readonly attempted?: JsonValue }).attempted) ?? []
  ).filter((entry): entry is string => typeof entry === "string");
  const truncatedField = parsed === null ? null : (parsed as { readonly truncated?: JsonValue }).truncated;

  return {
    exists: resourceExists(resource),
    kind: stringField(parsed, "kind"),
    source: stringField(parsed, "source") ?? resource.http.finalUrl,
    attempted,
    urls,
    urlCount: numberField(parsed, "urlCount") ?? urls.length,
    childSitemaps: children,
    truncated: truncatedField === true,
    cap: numberField(parsed, "cap"),
  };
}

/* ================================================================== *
 * SITEMAP-001 — a sitemap exists and is reachable (warning)
 * ================================================================== */

const SITEMAP_FIX: FixPlan = {
  summary: "Publish a sitemap.xml and point robots.txt at it.",
  effort: "S",
  precheck: [
    "List the pages you actually want indexed. Leave out thank-you pages, previews and anything behind a login.",
    "Check whether your framework already generates one: Next.js has app/sitemap.ts, Webflow and Framer generate one automatically and expose it in site settings, Astro and Nuxt have sitemap modules.",
  ],
  apply: [
    "Generate the sitemap rather than hand-writing it, so it does not go stale. In Next.js create app/sitemap.ts returning an array of `{ url, lastModified }`.",
    "Serve it at https://your-domain.com/sitemap.xml.",
    "Add `Sitemap: https://your-domain.com/sitemap.xml` to robots.txt.",
    "Deploy.",
  ],
  verify: [
    "Open https://your-domain.com/sitemap.xml and confirm it renders XML listing your pages.",
    "In Google Search Console → Sitemaps, submit the URL and confirm it reports Success and a page count you recognise.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Delete the sitemap route or file and remove the Sitemap line from robots.txt."],
  artifactKinds: ["sitemap_xml", "robots_txt", "fix_prompt"],
};

const SITEMAP_PRESENT_SHARED = {
  id: "seo.sitemap-present",
  catalogId: "SITEMAP-001",
  pillar: "seo",
  severity: "warning",
  title: "A sitemap is published and reachable",
  whyItMatters:
    "A sitemap is how you tell Google which pages exist, including the ones nothing links to yet. On a brand-new site with no inbound links it is often the only way anything beyond the home page gets discovered in the first weeks.",
} as const;

function evaluateSitemapPresent(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const outcome = requirementOutcome(snapshot, SITEMAP_REQUIREMENTS);
  if (outcome.kind !== "OK") {
    return gatedResult(
      snapshot,
      { ...SITEMAP_PRESENT_SHARED, evidence: [], gatedSummary: "We could not look for your sitemap." },
      outcome,
    );
  }

  const facts = readSitemap(snapshot);
  const resource = snapshot.resources.sitemap;
  const declared = robotsDeclaredSitemaps(readRobots(snapshot));
  const limitNote =
    "We look at the Sitemap: lines in robots.txt and at /sitemap.xml. A sitemap published at some other address, with nothing pointing at it, is not something we can find.";

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "url",
      "Sitemap lookup",
      {
        declaredInRobotsTxt: [...declared],
        attempted: facts === null ? [] : [...facts.attempted],
        found: facts?.source ?? null,
        status: resource?.http.status ?? null,
        contentType: resource?.http.contentType ?? null,
        urlCount: facts?.urlCount ?? null,
      },
      "A sitemap that returns HTTP 200",
      resource === null
        ? pointerAnchor(snapshot, "/resources/sitemap", "/sitemap.xml")
        : resourceAnchor(resource, "/resources/sitemap", resource.http.finalUrl),
    ),
  ];

  if (facts === null) {
    return unknownResult(snapshot, {
      ...SITEMAP_PRESENT_SHARED,
      summary:
        "This scan holds no record of a sitemap lookup, so we will not report that you do not have one. Absence of evidence is not evidence of absence.",
      evidence,
      gate: ambiguous(snapshot, "sitemap", "no sitemap observation was recorded for this scan"),
    });
  }

  if (!facts.exists) {
    return failResult(snapshot, {
      ...SITEMAP_PRESENT_SHARED,
      summary: `We could not find a sitemap${declared.length > 0 ? `: robots.txt points at ${listOf(declared, 2)}, but that address did not return one` : " at /sitemap.xml, and robots.txt does not name one"}. Google will still find pages you link to, but anything you have not linked from the home page may go undiscovered. ${limitNote}`,
      confirmation: "CONFIRMED",
      fix: SITEMAP_FIX,
      evidence,
    });
  }

  const notes: string[] = [];
  if (declared.length === 0) {
    notes.push("robots.txt does not name it, which is a one-line change that makes it easier to find");
  }
  const contentType = resource?.http.contentType?.toLowerCase() ?? "";
  if (contentType !== "" && !contentType.includes("xml") && facts.kind !== "text") {
    notes.push(`it is served as ${contentType} rather than an XML content type`);
  }

  return passResult(snapshot, {
    ...SITEMAP_PRESENT_SHARED,
    summary: `A sitemap is published at ${facts.source ?? "your domain"} and returned HTTP ${resource?.http.status ?? 200}, listing ${facts.urlCount} ${plural(facts.urlCount, "URL", "URLs")}.${notes.length > 0 ? ` Worth tidying: ${notes.join("; ")}.` : ""} ${limitNote}`,
    evidence,
  });
}

/* ================================================================== *
 * SITEMAP-002 — the sitemap parses (warning)
 * ================================================================== */

const SITEMAP_PARSE_FIX: FixPlan = {
  summary: "Fix the sitemap so it is valid XML with real <loc> entries.",
  effort: "S",
  precheck: [
    "Open the sitemap URL in a browser. If you see a parse error, or your app's HTML, the route is not returning XML at all.",
    "The usual causes: an ampersand in a URL that was not escaped as &amp;, a generator that emitted an empty <urlset>, or a catch-all route serving your app shell in place of the file.",
  ],
  apply: [
    "Make the route return XML with the correct content type (application/xml).",
    "Escape & < > in URLs, or generate the file with a library rather than string concatenation.",
    "Make sure at least one <url><loc> entry is emitted.",
    "Deploy.",
  ],
  verify: [
    "The sitemap URL should render as XML in a browser with no parse error.",
    "Search Console → Sitemaps should report Success rather than \"Couldn't fetch\" or \"Sitemap is HTML\".",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Restore the previous sitemap output."],
  artifactKinds: ["sitemap_xml", "fix_prompt"],
};

const SITEMAP_PARSE_SHARED = {
  id: "seo.sitemap-parse",
  catalogId: "SITEMAP-002",
  pillar: "seo",
  severity: "warning",
  title: "The sitemap parses and lists URLs",
  whyItMatters:
    "A sitemap that does not parse is rejected wholesale — Search Console reports an error and none of the URLs in it are read. Because nothing on your site looks broken, this can sit unnoticed for months.",
} as const;

function evaluateSitemapParse(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const outcome = requirementOutcome(snapshot, SITEMAP_REQUIREMENTS);
  if (outcome.kind !== "OK") {
    return gatedResult(
      snapshot,
      { ...SITEMAP_PARSE_SHARED, evidence: [], gatedSummary: "We could not read your sitemap." },
      outcome,
    );
  }

  const facts = readSitemap(snapshot);
  const resource = snapshot.resources.sitemap;
  if (facts === null || resource === null) {
    return unknownResult(snapshot, {
      ...SITEMAP_PARSE_SHARED,
      summary: "This scan holds no record of a sitemap lookup, so there is nothing for us to parse or to report on.",
      evidence: [
        evidenceItem(
          "url",
          "Sitemap",
          null,
          "A sitemap observation",
          pointerAnchor(snapshot, "/resources/sitemap", "/sitemap.xml"),
        ),
      ],
      gate: ambiguous(snapshot, "sitemap", "no sitemap observation was recorded for this scan"),
    });
  }

  if (!facts.exists) {
    return notApplicableResult(snapshot, {
      ...SITEMAP_PARSE_SHARED,
      summary: "No sitemap was found, so there is nothing here to parse. That is reported separately.",
      notApplicableReason: "No sitemap was served, so there is nothing to parse.",
      evidence: [
        evidenceItem(
          "url",
          "Sitemap",
          null,
          "A sitemap to parse",
          pointerAnchor(snapshot, "/resources/sitemap", "/sitemap.xml"),
        ),
      ],
    });
  }

  const observed: JsonValue = {
    kind: facts.kind,
    urlCount: facts.urlCount,
    childSitemapCount: facts.childSitemaps.length,
    truncated: facts.truncated,
    cap: facts.cap,
    contentType: resource.http.contentType,
    parseErrors: [...resource.parseErrors],
  };
  const evidence = [
    evidenceItem(
      "text",
      "Sitemap parse result",
      observed,
      "Well-formed XML with at least one <loc> entry",
      resourceAnchor(resource, "/resources/sitemap/parsed", resource.http.finalUrl),
    ),
  ];

  const isIndex = facts.kind === "sitemapindex";
  const hasEntries = isIndex ? facts.childSitemaps.length > 0 : facts.urlCount > 0;

  if (resource.parseErrors.length > 0 || !hasEntries) {
    const reason =
      resource.parseErrors.length > 0
        ? `we could not parse it: ${listOf([...resource.parseErrors], 3)}`
        : isIndex
          ? "it is a sitemap index that names no child sitemaps"
          : "it parsed but lists no URLs at all";
    return failResult(snapshot, {
      ...SITEMAP_PARSE_SHARED,
      summary: `Your sitemap was served, but ${reason}. Search engines discard a sitemap they cannot read, so it is currently doing nothing for you.`,
      confirmation: "CONFIRMED",
      fix: SITEMAP_PARSE_FIX,
      evidence,
    });
  }

  const truncationNote = facts.truncated
    ? ` It has more entries than we read${facts.cap === null ? "" : ` — we stop at ${facts.cap}`}, so the count above is a floor.`
    : "";
  const childNote =
    facts.childSitemaps.length > 0
      ? ` It is a sitemap index pointing at ${facts.childSitemaps.length} child ${plural(facts.childSitemaps.length, "sitemap", "sitemaps")}; we read ${listOf(facts.childSitemaps.slice(0, 2), 2)} and not necessarily all of them.`
      : "";

  return passResult(snapshot, {
    ...SITEMAP_PARSE_SHARED,
    summary: `Your sitemap parses as ${facts.kind ?? "XML"} and lists ${facts.urlCount} ${plural(facts.urlCount, "URL", "URLs")}.${childNote}${truncationNote} Parsing is all this check establishes — whether those URLs work is checked on a sample.`,
    evidence,
  });
}

/* ================================================================== *
 * SITEMAP-003 — a sample of the sitemap's URLs (critical, SAMPLED)
 * ================================================================== */

const SITEMAP_URLS_FIX: FixPlan = {
  summary: "List only live, indexable, same-site URLs in your sitemap.",
  effort: "M",
  precheck: [
    "Open the sitemap and pick out the URLs the report flags. Visit each one in a private window and note what actually happens: 404, redirect, or a page carrying noindex.",
    "Work out where the list comes from — a generator reading your routes, a CMS export, or a hand-written file that has drifted.",
  ],
  apply: [
    "Remove URLs that 404. If the page should exist, restore it instead.",
    "Replace redirecting URLs with their destination, so the sitemap names the address you actually want indexed.",
    "Remove URLs whose pages carry noindex — a sitemap is a list of pages you want indexed, and listing a noindexed page sends Google a contradiction.",
    "Remove URLs on other domains; a sitemap may only list URLs on the site that serves it.",
    "Deploy, then resubmit the sitemap in Search Console.",
  ],
  verify: [
    "Search Console → Sitemaps should report the new page count with no errors, and the Pages report should stop listing these URLs under \"Submitted URL not found\" or \"Submitted URL marked noindex\".",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Restore the previous sitemap file or generator output and resubmit."],
  artifactKinds: ["sitemap_xml", "fix_prompt"],
};

const SITEMAP_URLS_SHARED = {
  id: "seo.sitemap-urls-sampled",
  catalogId: "SITEMAP-003",
  pillar: "seo",
  severity: "critical",
  title: "The sitemap URLs we sampled are live and indexable",
  whyItMatters:
    "A sitemap is a list of pages you are asking Google to index. Every dead or noindexed URL in it is a contradiction, and enough of them make Search Console distrust the whole file — which slows down discovery of the pages that are fine.",
} as const;

interface SampledSitemapUrl {
  readonly url: string;
  readonly page: PageObservation;
  readonly status: number;
  readonly redirectedTo: string | null;
  readonly noindex: boolean;
  readonly canonicalElsewhere: string | null;
}

function evaluateSitemapUrls(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const gatedInit = {
    ...SITEMAP_URLS_SHARED,
    evidence: [],
    gatedSummary: "We could not check the URLs your sitemap lists.",
  };

  const outcome = requirementOutcome(snapshot, [
    { capability: "sitemap", whenUnavailable: "UNKNOWN" },
    { capability: "pages.sample", whenUnavailable: "UNKNOWN" },
  ]);
  if (outcome.kind !== "OK") return gatedResult(snapshot, gatedInit, outcome);

  const facts = readSitemap(snapshot);
  if (facts === null) {
    return unknownResult(snapshot, {
      ...SITEMAP_URLS_SHARED,
      summary: "This scan holds no record of a sitemap lookup, so there are no sitemap URLs for us to sample.",
      evidence: [
        evidenceItem(
          "url",
          "Sitemap URLs",
          null,
          "A sitemap observation",
          pointerAnchor(snapshot, "/resources/sitemap", "/sitemap.xml"),
        ),
      ],
      gate: ambiguous(snapshot, "sitemap", "no sitemap observation was recorded for this scan"),
    });
  }

  if (!facts.exists || facts.urls.length === 0) {
    return notApplicableResult(snapshot, {
      ...SITEMAP_URLS_SHARED,
      summary: "Your sitemap lists no URLs we could check, so there is nothing to sample here.",
      notApplicableReason: "No sitemap URLs were available to sample.",
      evidence: [
        evidenceItem(
          "url",
          "Sitemap URLs",
          [],
          "URLs to sample",
          pointerAnchor(snapshot, "/resources/sitemap/parsed", "/sitemap.xml"),
        ),
      ],
    });
  }

  const sampling = samplingForUnit(snapshot, "page");
  if (sampling === null) {
    return unknownResult(snapshot, {
      ...SITEMAP_URLS_SHARED,
      summary: `Your sitemap lists ${facts.urlCount} ${plural(facts.urlCount, "URL", "URLs")}, but this scan did not record a page sample, so we have no record of how much of it we could have covered. We will not report on a sample we cannot describe.`,
      evidence: [
        evidenceItem(
          "url",
          "Sitemap URLs",
          { urlCount: facts.urlCount },
          "A recorded page sample to check them against",
          pointerAnchor(snapshot, "/sampling", "page"),
        ),
      ],
      gate: ambiguous(
        snapshot,
        "pages.sample",
        "this scan recorded no page-sampling metadata, so we cannot say what share of the sitemap a result would represent",
      ),
    });
  }

  const origin = snapshot.target.origin;
  const offSite = facts.urls.filter((url) => !sameOrigin(url, origin));

  const fetched: SampledSitemapUrl[] = [];
  for (const page of snapshot.samples.pages) {
    if (page.role !== "sample_page") continue;
    const match = facts.urls.find((url) => sameUrl(url, page.http.requestedUrl));
    if (match === undefined) continue;
    const indexing = readIndexing(page, "/samples/pages");
    const canonical =
      page.dom === null
        ? null
        : (page.dom.links.find((link) => link.rel.some((rel) => rel.toLowerCase() === "canonical"))?.hrefResolved ??
          null);
    fetched.push({
      url: match,
      page,
      status: page.http.status,
      redirectedTo: page.http.finalUrl === page.http.requestedUrl ? null : page.http.finalUrl,
      noindex: indexing.blocking.length > 0,
      canonicalElsewhere:
        canonical !== null && !sameUrl(canonical, page.http.finalUrl) ? canonical : null,
    });
  }

  const scope = sampleScope(sampling, "page", "pages");
  const broken = fetched.filter((entry) => entry.status >= 400);
  const noindexed = fetched.filter((entry) => entry.noindex);
  const redirecting = fetched.filter((entry) => entry.redirectedTo !== null);
  const nonCanonical = fetched.filter((entry) => entry.canonicalElsewhere !== null);

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "url",
      "Sitemap URLs we fetched",
      fetched.slice(0, 10).map((entry) => ({
        url: entry.url,
        status: entry.status,
        redirectedTo: entry.redirectedTo,
        noindex: entry.noindex,
        canonicalPointsElsewhere: entry.canonicalElsewhere,
      })),
      "HTTP 200, no noindex, canonical pointing at itself",
      fetched[0] === undefined
        ? pointerAnchor(snapshot, "/samples/pages")
        : observationAnchor(fetched[0].page.id, "/samples/pages", fetched[0].url),
    ),
    evidenceItem(
      "url",
      "Sitemap URLs on another domain",
      { declaredTotal: facts.urlCount, offSite: offSite.slice(0, 10), offSiteCount: offSite.length },
      "Every listed URL on the origin that serves the sitemap",
      pointerAnchor(snapshot, "/resources/sitemap/parsed", "/sitemap.xml"),
    ),
    samplingEvidence(snapshot, sampling),
  ];

  const coverage =
    fetched.length === 0
      ? `None of your sitemap's ${facts.urlCount} ${plural(facts.urlCount, "URL", "URLs")} were among ${scope} this scan fetched, so we checked only that they sit on your own domain`
      : `We fetched ${fetched.length} of your sitemap's ${facts.urlCount} ${plural(facts.urlCount, "URL", "URLs")} as part of ${scope} this scan sampled`;

  const problems: string[] = [];
  if (offSite.length > 0) {
    problems.push(
      `${offSite.length} listed ${plural(offSite.length, "URL is", "URLs are")} on another domain (${listOf(offSite, 3)}), which search engines ignore in a sitemap`,
    );
  }
  if (broken.length > 0) {
    problems.push(
      `${broken.length} of the ones we fetched ${plural(broken.length, "returned an error", "returned errors")} (${listOf(broken.map((entry) => `${entry.url} → ${entry.status}`), 3)})`,
    );
  }
  if (noindexed.length > 0) {
    problems.push(
      `${noindexed.length} of the ones we fetched ${plural(noindexed.length, "carries", "carry")} noindex (${listOf(noindexed.map((entry) => entry.url), 3)}), which contradicts listing them`,
    );
  }

  const softNotes: string[] = [];
  if (redirecting.length > 0) {
    softNotes.push(
      `${redirecting.length} redirect somewhere else (${listOf(redirecting.map((entry) => `${entry.url} → ${entry.redirectedTo ?? ""}`), 2)}); that is often deliberate but the sitemap should name the destination`,
    );
  }
  if (nonCanonical.length > 0) {
    softNotes.push(
      `${nonCanonical.length} declare a canonical pointing at a different URL (${listOf(nonCanonical.map((entry) => entry.url), 2)})`,
    );
  }

  if (problems.length === 0) {
    return sampledPass(snapshot, {
      ...SITEMAP_URLS_SHARED,
      sampling,
      summary: `${coverage}, and every one of them is on your domain, live and indexable.${softNotes.length > 0 ? ` Two things to look at: ${softNotes.join("; ")}.` : ""} This describes the sample only — we cannot say the other ${Math.max(0, facts.urlCount - fetched.length)} ${plural(Math.max(0, facts.urlCount - fetched.length), "URL is", "URLs are")} fine.`,
      evidence,
    });
  }

  return sampledFail(snapshot, {
    ...SITEMAP_URLS_SHARED,
    sampling,
    summary: `${coverage}. ${problems.join("; ")}.${softNotes.length > 0 ? ` Also worth a look: ${softNotes.join("; ")}.` : ""} This is a sample: there may be more like it among the URLs we did not fetch, and we are not claiming your whole sitemap is broken.`,
    confirmation: broken.length > 0 || noindexed.length > 0 || offSite.length > 0 ? "CONFIRMED" : "INFERRED",
    fix: SITEMAP_URLS_FIX,
    evidence,
  });
}

/* ================================================================== *
 * Definitions
 * ================================================================== */

export const sitemapChecks: readonly CheckDefinition[] = [
  {
    id: "seo.sitemap-present",
    version: 1,
    pillar: "seo",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: SITEMAP_REQUIREMENTS,
    evaluate: evaluateSitemapPresent,
  },
  {
    id: "seo.sitemap-parse",
    version: 1,
    pillar: "seo",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: SITEMAP_REQUIREMENTS,
    evaluate: evaluateSitemapParse,
  },
  {
    id: "seo.sitemap-urls-sampled",
    version: 1,
    pillar: "seo",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: [
      { capability: "sitemap", whenUnavailable: "UNKNOWN" },
      { capability: "pages.sample", whenUnavailable: "UNKNOWN" },
    ],
    evaluate: evaluateSitemapUrls,
  },
];
