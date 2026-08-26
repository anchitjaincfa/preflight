// src/lib/checks/discovery/links.ts
// Catalog LINK-001..LINK-004 — the four checks that read a bounded sample.
//
// Every result in this file is SAMPLED and its wording is load-bearing. A scan
// probes at most a handful of links and fetches at most a handful of pages, so
// the only honest claim is "none of the N links we sampled were broken". Saying
// "no broken links" would be a claim about a population we never looked at, and
// it is exactly the kind of sentence this product exists not to write.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CapabilityRequirement,
  CheckDefinition,
  CheckResult,
  EvidenceItem,
  FixPlan,
  JsonValue,
  LinkProbeObservation,
  PageObservation,
  SamplingMetadata,
  ScanSnapshot,
} from "@/contracts/scanner";
import { readIndexing } from "./indexing";
import {
  ambiguous,
  collapse,
  evidenceItem,
  gatedResult,
  listOf,
  notApplicableResult,
  observationAnchor,
  plural,
  pointerAnchor,
  requirementOutcome,
  sameUrl,
  sampleScope,
  sampledFail,
  sampledPass,
  samplingById,
  samplingEvidence,
  samplingForUnit,
  unknownResult,
} from "./shared";

const LINK_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "links.sample", whenUnavailable: "UNKNOWN" },
];

const PAGE_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "pages.sample", whenUnavailable: "UNKNOWN" },
];

function linkSampling(snapshot: Readonly<ScanSnapshot>): SamplingMetadata | null {
  const first = snapshot.samples.links[0];
  return samplingById(snapshot, first?.sampleId ?? null) ?? samplingForUnit(snapshot, "link");
}

function pageSampling(snapshot: Readonly<ScanSnapshot>): SamplingMetadata | null {
  const first = snapshot.samples.pages.find((page) => page.role === "sample_page");
  return samplingById(snapshot, first?.sampleId ?? null) ?? samplingForUnit(snapshot, "page");
}

function isBroken(probe: LinkProbeObservation): boolean {
  if (probe.errorId !== null && probe.status === null) return true;
  return probe.status !== null && probe.status >= 400;
}

function isRedirect(probe: LinkProbeObservation): boolean {
  if (probe.status !== null && probe.status >= 300 && probe.status < 400) return true;
  if (probe.finalUrl === null) return false;
  // Exact comparison on purpose: a trailing-slash or http->https hop IS a
  // redirect the visitor pays for, even though it is usually intentional. The
  // copy says so rather than the comparison hiding it.
  return probe.finalUrl !== probe.targetUrl;
}

function probeJson(probe: LinkProbeObservation): JsonValue {
  return {
    from: probe.sourceUrl,
    to: probe.targetUrl,
    status: probe.status,
    finalUrl: probe.finalUrl,
    error: probe.errorId,
  };
}

/* ================================================================== *
 * LINK-001 — broken internal links in the sample (critical)
 * ================================================================== */

const BROKEN_LINK_FIX: FixPlan = {
  summary: "Point the broken links at pages that exist, or remove them.",
  effort: "S",
  precheck: [
    "Click each flagged link on your own site and confirm what happens. A 404 usually means the page was renamed, or the link was written by hand with a typo.",
    "Decide, per link, whether the destination should exist. If it should, the fix is to restore the page; if it should not, the fix is to remove or repoint the link.",
  ],
  apply: [
    "Correct the href, or delete the link.",
    "If the page moved, add a 301 redirect from the old path to the new one so anyone who bookmarked it still arrives.",
    "Deploy.",
  ],
  verify: [
    "Click each link again from the live site and confirm a real page loads.",
    "Re-run the Preflight scan — it will probe a fresh sample.",
  ],
  rollback: ["Restore the previous hrefs. The links go back to being broken, which is reversible but not desirable."],
  artifactKinds: ["fix_prompt", "redirect_config"],
};

const BROKEN_LINK_SHARED = {
  id: "seo.broken-links-sampled",
  catalogId: "LINK-001",
  pillar: "seo",
  severity: "critical",
  title: "Internal links we sampled resolve",
  whyItMatters:
    "A link to a page that no longer exists costs you twice: a visitor who was ready to keep reading hits a dead end, and a crawler spends its budget on a 404 instead of a page you wanted indexed. Renaming a page and forgetting one link is the most common cause.",
} as const;

function evaluateBrokenLinks(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const gatedInit = {
    ...BROKEN_LINK_SHARED,
    evidence: [],
    gatedSummary: "We could not probe your internal links.",
  };
  const outcome = requirementOutcome(snapshot, LINK_REQUIREMENTS);
  if (outcome.kind !== "OK") return gatedResult(snapshot, gatedInit, outcome);

  const probes = snapshot.samples.links;
  const sampling = linkSampling(snapshot);

  if (sampling === null) {
    return unknownResult(snapshot, {
      ...BROKEN_LINK_SHARED,
      summary:
        "This scan has no record of how internal links were sampled, so we will not report a result. A number with no sample behind it would be worse than no number.",
      evidence: [
        evidenceItem(
          "url",
          "Link probes",
          { probes: probes.length },
          "A recorded link sample",
          pointerAnchor(snapshot, "/sampling", "link"),
        ),
      ],
      gate: ambiguous(snapshot, "links.sample", "no link-sampling metadata was recorded for this scan"),
    });
  }

  if (probes.length === 0) {
    return notApplicableResult(snapshot, {
      ...BROKEN_LINK_SHARED,
      summary:
        "There were no internal links beyond the home page for us to probe, so there is nothing to report. A one-page site is a legitimate shape.",
      notApplicableReason: "No internal links were available to probe.",
      evidence: [samplingEvidence(snapshot, sampling)],
    });
  }

  const broken = probes.filter(isBroken);
  const scope = sampleScope(sampling, "internal link", "internal links");

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "url",
      broken.length > 0 ? "Broken links in the sample" : "Link probe results",
      (broken.length > 0 ? broken : probes).slice(0, 10).map(probeJson),
      "Every probed link returning a status below 400",
      probes[0] === undefined
        ? pointerAnchor(snapshot, "/samples/links")
        : observationAnchor(probes[0].id, "/samples/links", probes[0].targetUrl),
    ),
    samplingEvidence(snapshot, sampling),
  ];

  if (broken.length === 0) {
    return sampledPass(snapshot, {
      ...BROKEN_LINK_SHARED,
      sampling,
      summary: `No broken links among ${scope}. That is a statement about the sample: we probed ${probes.length} ${plural(probes.length, "link", "links")} on this scan and cannot say anything about links we did not follow.`,
      evidence,
    });
  }

  return sampledFail(snapshot, {
    ...BROKEN_LINK_SHARED,
    sampling,
    summary: `${broken.length} of ${scope} ${plural(broken.length, "is", "are")} broken: ${listOf(broken.map((probe) => `${probe.targetUrl} → ${probe.status ?? "no response"}`), 4)}. Because this is a sample, there may be more among the links we did not probe.`,
    confirmation: "CONFIRMED",
    fix: BROKEN_LINK_FIX,
    evidence,
  });
}

/* ================================================================== *
 * LINK-002 — redirecting internal links in the sample (warning)
 * ================================================================== */

const REDIRECT_LINK_FIX: FixPlan = {
  summary: "Link straight to the final address instead of via a redirect.",
  effort: "S",
  precheck: [
    "For each flagged link, note where it ends up. A redirect from /about to /about/ (or from http to https) is your server normalising the URL; a redirect to a completely different path means the page moved.",
    "Leave the redirect rules in place — they are what protects anyone who saved the old address. This is about your own internal links.",
  ],
  apply: [
    "Update the href on your own pages to the final destination.",
    "Keep the server-side redirect for external links and bookmarks.",
    "Deploy.",
  ],
  verify: [
    "Click each link and check the devtools Network tab: the first request should return 200 rather than 301.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Restore the previous hrefs. The redirects still work, so nothing breaks either way."],
  artifactKinds: ["fix_prompt"],
};

const REDIRECT_LINK_SHARED = {
  id: "seo.redirect-links-sampled",
  catalogId: "LINK-002",
  pillar: "seo",
  severity: "warning",
  title: "Internal links we sampled go straight to their destination",
  whyItMatters:
    "Every redirect is an extra round trip before anything renders — noticeable on a phone on mobile data — and it makes crawlers work harder to reach the same page. Redirects themselves are fine and worth keeping; linking through them from your own pages is the avoidable part.",
} as const;

function evaluateRedirectLinks(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const gatedInit = {
    ...REDIRECT_LINK_SHARED,
    evidence: [],
    gatedSummary: "We could not probe your internal links.",
  };
  const outcome = requirementOutcome(snapshot, LINK_REQUIREMENTS);
  if (outcome.kind !== "OK") return gatedResult(snapshot, gatedInit, outcome);

  const probes = snapshot.samples.links;
  const sampling = linkSampling(snapshot);
  if (sampling === null) {
    return unknownResult(snapshot, {
      ...REDIRECT_LINK_SHARED,
      summary: "This scan has no record of how internal links were sampled, so we will not report a result.",
      evidence: [
        evidenceItem(
          "url",
          "Link probes",
          { probes: probes.length },
          "A recorded link sample",
          pointerAnchor(snapshot, "/sampling", "link"),
        ),
      ],
      gate: ambiguous(snapshot, "links.sample", "no link-sampling metadata was recorded for this scan"),
    });
  }

  if (probes.length === 0) {
    return notApplicableResult(snapshot, {
      ...REDIRECT_LINK_SHARED,
      summary: "There were no internal links beyond the home page for us to probe.",
      notApplicableReason: "No internal links were available to probe.",
      evidence: [samplingEvidence(snapshot, sampling)],
    });
  }

  const redirecting = probes.filter((probe) => !isBroken(probe) && isRedirect(probe));
  const scope = sampleScope(sampling, "internal link", "internal links");

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "url",
      redirecting.length > 0 ? "Redirecting links in the sample" : "Link probe results",
      (redirecting.length > 0 ? redirecting : probes).slice(0, 10).map(probeJson),
      "Links that reach their destination without a redirect",
      probes[0] === undefined
        ? pointerAnchor(snapshot, "/samples/links")
        : observationAnchor(probes[0].id, "/samples/links", probes[0].targetUrl),
    ),
    samplingEvidence(snapshot, sampling),
  ];

  if (redirecting.length === 0) {
    return sampledPass(snapshot, {
      ...REDIRECT_LINK_SHARED,
      sampling,
      summary: `None of ${scope} went through a redirect. This describes the ${probes.length} ${plural(probes.length, "link", "links")} we probed on this scan, not every link on the site.`,
      evidence,
    });
  }

  return sampledFail(snapshot, {
    ...REDIRECT_LINK_SHARED,
    sampling,
    summary: `${redirecting.length} of ${scope} ${plural(redirecting.length, "goes", "go")} through a redirect: ${listOf(redirecting.map((probe) => `${probe.targetUrl} → ${probe.finalUrl ?? probe.status ?? ""}`), 4)}. Some redirects are deliberate — a trailing-slash rule or an http→https upgrade will show up here and is not a defect — so treat this as a list to look at rather than a list to fix.`,
    confirmation: "INFERRED",
    fix: REDIRECT_LINK_FIX,
    evidence,
  });
}

/* ================================================================== *
 * LINK-003 — duplicate titles and descriptions in the sample (warning)
 * ================================================================== */

const DUPLICATE_FIX: FixPlan = {
  summary: "Give each page its own title and description.",
  effort: "M",
  precheck: [
    "List the pages the report names and read their current titles side by side. Duplicates almost always mean the title is set once in a shared layout and never overridden.",
    "Write a distinct title for each: what the page is, then your brand.",
  ],
  apply: [
    "In Next.js, export `metadata` from each page rather than relying only on the layout, or use a title template like `{ template: '%s — Acme' }`.",
    "In Webflow or Framer, set the SEO title and description per page instead of leaving the site default.",
    "Deploy.",
  ],
  verify: [
    "View source on two of the affected pages and confirm the titles now differ.",
    "In Search Console → Pages, the \"Duplicate without user-selected canonical\" group should shrink over the following weeks.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the per-page metadata; every page returns to the shared default."],
  artifactKinds: ["meta_kit", "fix_prompt"],
};

const DUPLICATE_SHARED = {
  id: "seo.duplicate-titles-sampled",
  catalogId: "LINK-003",
  pillar: "seo",
  severity: "warning",
  title: "Sampled pages have distinct titles and descriptions",
  whyItMatters:
    "When several pages share one title, Google has to guess which is the real answer to a query, and often picks none of them. It also means every one of your search results looks identical, so nobody can tell which link to click.",
} as const;

interface SampledPageMeta {
  readonly page: PageObservation;
  readonly url: string;
  readonly title: string;
  readonly description: string;
}

function sampledPageMeta(snapshot: Readonly<ScanSnapshot>): readonly SampledPageMeta[] {
  const out: SampledPageMeta[] = [];
  for (const page of snapshot.samples.pages) {
    if (page.role !== "sample_page" || page.dom === null) continue;
    const title = collapse(page.dom.titles[0]?.value ?? "").toLowerCase();
    const description = collapse(
      page.dom.metas.find((meta) => meta.attribute === "name" && meta.key.toLowerCase() === "description")?.content ?? "",
    ).toLowerCase();
    out.push({ page, url: page.http.finalUrl, title, description });
  }
  return out;
}

function groupDuplicates(
  entries: readonly SampledPageMeta[],
  pick: (entry: SampledPageMeta) => string,
): readonly { readonly value: string; readonly urls: readonly string[] }[] {
  const groups = new Map<string, string[]>();
  for (const entry of entries) {
    const value = pick(entry);
    if (value === "") continue;
    const bucket = groups.get(value) ?? [];
    bucket.push(entry.url);
    groups.set(value, bucket);
  }
  return [...groups.entries()]
    .filter(([, urls]) => urls.length > 1)
    .map(([value, urls]) => ({ value, urls }));
}

function evaluateDuplicateMeta(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const gatedInit = {
    ...DUPLICATE_SHARED,
    evidence: [],
    gatedSummary: "We could not compare titles across your pages.",
  };
  const outcome = requirementOutcome(snapshot, PAGE_REQUIREMENTS);
  if (outcome.kind !== "OK") return gatedResult(snapshot, gatedInit, outcome);

  const sampling = pageSampling(snapshot);
  if (sampling === null) {
    return unknownResult(snapshot, {
      ...DUPLICATE_SHARED,
      summary: "This scan has no record of how pages were sampled, so we will not report a duplicate-title result.",
      evidence: [
        evidenceItem(
          "url",
          "Sampled pages",
          { pages: snapshot.samples.pages.length },
          "A recorded page sample",
          pointerAnchor(snapshot, "/sampling", "page"),
        ),
      ],
      gate: ambiguous(snapshot, "pages.sample", "no page-sampling metadata was recorded for this scan"),
    });
  }

  const entries = sampledPageMeta(snapshot);
  if (entries.length < 2) {
    return notApplicableResult(snapshot, {
      ...DUPLICATE_SHARED,
      summary: `We read ${entries.length} ${plural(entries.length, "page", "pages")} beyond the home page on this scan, which is not enough to compare titles against each other.`,
      notApplicableReason: "Fewer than two sampled pages were available to compare.",
      evidence: [samplingEvidence(snapshot, sampling)],
    });
  }

  const duplicateTitles = groupDuplicates(entries, (entry) => entry.title);
  const duplicateDescriptions = groupDuplicates(entries, (entry) => entry.description);
  const scope = sampleScope(sampling, "page", "pages");

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "text",
      "Titles and descriptions in the sample",
      entries.slice(0, 10).map((entry) => ({
        url: entry.url,
        title: entry.title,
        description: entry.description === "" ? null : entry.description.slice(0, 160),
      })),
      "A distinct title and description per page",
      entries[0] === undefined
        ? pointerAnchor(snapshot, "/samples/pages")
        : observationAnchor(entries[0].page.id, "/samples/pages", entries[0].url),
    ),
    samplingEvidence(snapshot, sampling),
  ];

  if (duplicateTitles.length === 0 && duplicateDescriptions.length === 0) {
    return sampledPass(snapshot, {
      ...DUPLICATE_SHARED,
      sampling,
      summary: `No duplicate titles or descriptions among ${scope}. That is a statement about the ${entries.length} ${plural(entries.length, "page", "pages")} we read on this scan — pages we did not sample could still repeat each other.`,
      evidence,
    });
  }

  const parts: string[] = [];
  if (duplicateTitles.length > 0) {
    parts.push(
      `${duplicateTitles.length} ${plural(duplicateTitles.length, "title is", "titles are")} shared by more than one page (${listOf(duplicateTitles.map((group) => `"${group.value}" on ${group.urls.length} pages`), 3)})`,
    );
  }
  if (duplicateDescriptions.length > 0) {
    parts.push(
      `${duplicateDescriptions.length} meta ${plural(duplicateDescriptions.length, "description is", "descriptions are")} repeated across pages`,
    );
  }

  return sampledFail(snapshot, {
    ...DUPLICATE_SHARED,
    sampling,
    summary: `Among ${scope}: ${parts.join("; and ")}. This is what we saw in the sample, not a count for the whole site.`,
    confirmation: "INFERRED",
    fix: DUPLICATE_FIX,
    evidence,
  });
}

/* ================================================================== *
 * LINK-004 — indexing conflicts across the sample (critical)
 * ================================================================== */

const CONFLICT_FIX: FixPlan = {
  summary: "Make each page's indexing signals agree with each other.",
  effort: "M",
  precheck: [
    "For each flagged page, view source and note two things: whether it carries a robots noindex, and where its canonical points.",
    "Decide what you want for that page. A thank-you page or a duplicate filter view is supposed to be noindexed; a real content page is not.",
  ],
  apply: [
    "Remove noindex from pages you want in search.",
    "Point each page's canonical at itself, unless you deliberately want two pages to collapse into one.",
    "Never combine a canonical pointing elsewhere with a noindex on the same page — the two directives contradict each other and Google's behaviour is undefined.",
    "Deploy.",
  ],
  verify: [
    "Run the affected URLs through Search Console's URL Inspection and confirm it reports the canonical you intended and no noindex.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Restore the previous meta tags on those pages."],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

const CONFLICT_SHARED = {
  id: "seo.indexing-conflicts-sampled",
  catalogId: "LINK-004",
  pillar: "seo",
  severity: "critical",
  title: "Sampled pages send consistent indexing signals",
  whyItMatters:
    "noindex and canonical are both instructions to Google, and when they disagree Google resolves the contradiction however it likes. The usual outcome is that a page you wanted indexed quietly is not, and nothing in your own site looks broken.",
} as const;

function evaluateIndexingConflicts(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const gatedInit = {
    ...CONFLICT_SHARED,
    evidence: [],
    gatedSummary: "We could not compare indexing signals across your pages.",
  };
  const outcome = requirementOutcome(snapshot, PAGE_REQUIREMENTS);
  if (outcome.kind !== "OK") return gatedResult(snapshot, gatedInit, outcome);

  const sampling = pageSampling(snapshot);
  if (sampling === null) {
    return unknownResult(snapshot, {
      ...CONFLICT_SHARED,
      summary: "This scan has no record of how pages were sampled, so we will not report an indexing-conflict result.",
      evidence: [
        evidenceItem(
          "url",
          "Sampled pages",
          { pages: snapshot.samples.pages.length },
          "A recorded page sample",
          pointerAnchor(snapshot, "/sampling", "page"),
        ),
      ],
      gate: ambiguous(snapshot, "pages.sample", "no page-sampling metadata was recorded for this scan"),
    });
  }

  const pages = snapshot.samples.pages.filter((page) => page.role === "sample_page");
  if (pages.length === 0) {
    return notApplicableResult(snapshot, {
      ...CONFLICT_SHARED,
      summary: "No pages beyond the home page were fetched on this scan, so there is nothing to compare.",
      notApplicableReason: "No sampled pages were available.",
      evidence: [samplingEvidence(snapshot, sampling)],
    });
  }

  interface PageSignals {
    readonly url: string;
    readonly id: string;
    readonly noindex: boolean;
    readonly canonical: string | null;
    readonly canonicalElsewhere: boolean;
    readonly domRead: boolean;
  }

  const signals: PageSignals[] = pages.map((page) => {
    const indexing = readIndexing(page, "/samples/pages");
    const canonical =
      page.dom === null
        ? null
        : (page.dom.links.find((link) => link.rel.some((rel) => rel.toLowerCase() === "canonical"))?.hrefResolved ??
          null);
    return {
      url: page.http.finalUrl,
      id: page.id,
      noindex: indexing.blocking.length > 0,
      canonical,
      canonicalElsewhere: canonical !== null && !sameUrl(canonical, page.http.finalUrl),
      domRead: page.dom !== null,
    };
  });

  const noindexed = signals.filter((entry) => entry.noindex);
  const contradicting = signals.filter((entry) => entry.noindex && entry.canonicalElsewhere);

  const canonicalGroups = new Map<string, string[]>();
  for (const entry of signals) {
    if (entry.canonical === null) continue;
    const bucket = canonicalGroups.get(entry.canonical) ?? [];
    bucket.push(entry.url);
    canonicalGroups.set(entry.canonical, bucket);
  }
  const collapsed = [...canonicalGroups.entries()].filter(([, urls]) => urls.length > 1);

  const unread = signals.filter((entry) => !entry.domRead);
  const scope = sampleScope(sampling, "page", "pages");

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "element",
      "Indexing signals per sampled page",
      signals.slice(0, 10).map((entry) => ({
        url: entry.url,
        noindex: entry.noindex,
        canonical: entry.canonical,
        canonicalPointsElsewhere: entry.canonicalElsewhere,
        htmlRead: entry.domRead,
      })),
      "No noindex on pages you want indexed, and canonicals that point at themselves",
      pages[0] === undefined
        ? pointerAnchor(snapshot, "/samples/pages")
        : observationAnchor(pages[0].id, "/samples/pages", pages[0].http.finalUrl),
    ),
    samplingEvidence(snapshot, sampling),
  ];

  const unreadNote =
    unread.length > 0
      ? ` We could not parse the HTML of ${unread.length} sampled ${plural(unread.length, "page", "pages")}, so those are neither pass nor fail here.`
      : "";

  const problems: string[] = [];
  if (contradicting.length > 0) {
    problems.push(
      `${contradicting.length} ${plural(contradicting.length, "page carries", "pages carry")} both noindex and a canonical pointing elsewhere (${listOf(contradicting.map((entry) => entry.url), 3)}), which are contradictory instructions`,
    );
  }
  if (collapsed.length > 0) {
    problems.push(
      `${collapsed.length} canonical ${plural(collapsed.length, "URL is", "URLs are")} claimed by more than one page (${listOf(collapsed.map(([url, urls]) => `${urls.length} pages → ${url}`), 3)}), which tells Google to drop all but one of them`,
    );
  }
  if (noindexed.length > 0 && contradicting.length === 0) {
    problems.push(
      `${noindexed.length} sampled ${plural(noindexed.length, "page carries", "pages carry")} noindex (${listOf(noindexed.map((entry) => entry.url), 3)})`,
    );
  }

  if (problems.length === 0) {
    return sampledPass(snapshot, {
      ...CONFLICT_SHARED,
      sampling,
      summary: `Among ${scope}, no page contradicts itself: none carries noindex, and no two pages claim the same canonical URL.${unreadNote} This covers the sample only.`,
      evidence,
    });
  }

  const unambiguous = contradicting.length > 0 || collapsed.length > 0;

  return sampledFail(snapshot, {
    ...CONFLICT_SHARED,
    sampling,
    summary: `Among ${scope}: ${problems.join("; and ")}.${noindexed.length > 0 ? " A noindexed page can be entirely deliberate — thank-you pages and filtered views usually should be — so check the list before changing anything." : ""}${unreadNote} This describes the sample, not the whole site.`,
    confirmation: unambiguous ? "CONFIRMED" : "INFERRED",
    fix: CONFLICT_FIX,
    evidence,
  });
}

/* ================================================================== *
 * Definitions
 * ================================================================== */

export const linkChecks: readonly CheckDefinition[] = [
  {
    id: "seo.broken-links-sampled",
    version: 1,
    pillar: "seo",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: LINK_REQUIREMENTS,
    evaluate: evaluateBrokenLinks,
  },
  {
    id: "seo.redirect-links-sampled",
    version: 1,
    pillar: "seo",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: LINK_REQUIREMENTS,
    evaluate: evaluateRedirectLinks,
  },
  {
    id: "seo.duplicate-titles-sampled",
    version: 1,
    pillar: "seo",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: PAGE_REQUIREMENTS,
    evaluate: evaluateDuplicateMeta,
  },
  {
    id: "seo.indexing-conflicts-sampled",
    version: 1,
    pillar: "seo",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: PAGE_REQUIREMENTS,
    evaluate: evaluateIndexingConflicts,
  },
];
