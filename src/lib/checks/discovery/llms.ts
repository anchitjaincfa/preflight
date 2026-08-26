// src/lib/checks/discovery/llms.ts
// Catalog LLMS-001 and LLMS-002.
//
// `llms.txt` is an emerging convention. There is no specification body behind
// it, no normative validator, and no evidence that any major answer engine
// currently reads it. Both checks here are therefore `info` with weight 0, and
// both are written as an opportunity rather than a defect: a site without one
// is not doing anything wrong, and must never be scored as if it were.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CapabilityRequirement,
  CheckDefinition,
  CheckResult,
  EvidenceItem,
  JsonValue,
  ScanSnapshot,
} from "@/contracts/scanner";
import {
  ambiguous,
  asArray,
  evidenceItem,
  gatedResult,
  listOf,
  notApplicableResult,
  numberField,
  passResult,
  plural,
  pointerAnchor,
  requirementOutcome,
  resourceAnchor,
  resourceExists,
  unknownResult,
} from "./shared";

const LLMS_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "llms", whenUnavailable: "UNKNOWN" },
];

interface LlmsFacts {
  readonly exists: boolean;
  readonly bytes: number | null;
  readonly headings: readonly string[];
  readonly headingCount: number;
  readonly linkCount: number;
  readonly bulletCount: number;
  readonly contentType: string | null;
  readonly status: number;
  readonly url: string;
}

function readLlms(snapshot: Readonly<ScanSnapshot>): LlmsFacts | null {
  const resource = snapshot.resources.llms;
  if (resource === null) return null;
  const parsed = resource.parsed;
  const headings = (asArray(parsed === null ? null : (parsed as { readonly headings?: JsonValue }).headings) ?? [])
    .filter((entry): entry is string => typeof entry === "string");
  return {
    exists: resourceExists(resource),
    bytes: numberField(parsed, "bytes") ?? resource.http.decodedBytes,
    headings,
    headingCount: numberField(parsed, "headingCount") ?? headings.length,
    linkCount: numberField(parsed, "linkCount") ?? 0,
    bulletCount: numberField(parsed, "bulletCount") ?? 0,
    contentType: resource.http.contentType,
    status: resource.http.status,
    url: resource.http.finalUrl,
  };
}

const CONVENTION_CAVEAT =
  "llms.txt is a community convention, not a standard. Nobody publishes a validator for it and no major assistant has committed to reading it, so this is an opportunity to describe your site clearly — never a requirement, and never a mark against you.";

/* ================================================================== *
 * LLMS-001 — presence (info, weight 0)
 * ================================================================== */

const LLMS_PRESENT_SHARED = {
  id: "aeo.llms-txt",
  catalogId: "LLMS-001",
  pillar: "aeo",
  severity: "info",
  title: "Whether you publish an llms.txt",
  whyItMatters:
    "Some site owners now publish a plain-text /llms.txt: a short, curated map of the site written for language models rather than for crawlers. It costs an afternoon and, where it is read, it means an assistant summarising you works from your own wording instead of scraping your nav.",
} as const;

function evaluateLlmsPresent(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const outcome = requirementOutcome(snapshot, LLMS_REQUIREMENTS);
  if (outcome.kind !== "OK") {
    return gatedResult(
      snapshot,
      { ...LLMS_PRESENT_SHARED, evidence: [], gatedSummary: "We could not look for an llms.txt." },
      outcome,
    );
  }

  const facts = readLlms(snapshot);
  const resource = snapshot.resources.llms;

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "url",
      "/llms.txt lookup",
      facts === null
        ? null
        : {
            url: facts.url,
            status: facts.status,
            exists: facts.exists,
            contentType: facts.contentType,
            bytes: facts.bytes,
          },
      "An inventory only — this check never penalises a site",
      resource === null
        ? pointerAnchor(snapshot, "/resources/llms", "/llms.txt")
        : resourceAnchor(resource, "/resources/llms", resource.http.finalUrl),
    ),
  ];

  if (facts === null) {
    return unknownResult(snapshot, {
      ...LLMS_PRESENT_SHARED,
      summary: `This scan has no record of an /llms.txt lookup, so we cannot say either way. ${CONVENTION_CAVEAT}`,
      evidence,
      gate: ambiguous(snapshot, "llms", "no /llms.txt observation was recorded for this scan"),
    });
  }

  if (!facts.exists) {
    return passResult(snapshot, {
      ...LLMS_PRESENT_SHARED,
      summary: `You do not publish an /llms.txt (we got HTTP ${facts.status}). Nothing is wrong: almost no sites do. If you want to try it, it is a markdown file at your domain root with a one-paragraph description of what you do and a short list of your most useful pages. ${CONVENTION_CAVEAT}`,
      evidence,
    });
  }

  const typeNote =
    facts.contentType !== null && !facts.contentType.toLowerCase().includes("text/")
      ? ` It is served as ${facts.contentType}; text/plain or text/markdown is what readers expect.`
      : "";

  return passResult(snapshot, {
    ...LLMS_PRESENT_SHARED,
    summary: `You publish an /llms.txt (${facts.bytes ?? 0} bytes, HTTP ${facts.status}).${typeNote} ${CONVENTION_CAVEAT}`,
    evidence,
  });
}

/* ================================================================== *
 * LLMS-002 — structure (info, weight 0)
 * ================================================================== */

const LLMS_STRUCTURE_SHARED = {
  id: "aeo.llms-txt-structure",
  catalogId: "LLMS-002",
  pillar: "aeo",
  severity: "info",
  title: "How your llms.txt is structured",
  whyItMatters:
    "The convention as proposed is markdown: an H1 with your site's name, a short summary, then H2 sections of linked pages with a line of description each. This is a description of what yours currently contains — there is no validator to be right or wrong against.",
} as const;

function evaluateLlmsStructure(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const outcome = requirementOutcome(snapshot, LLMS_REQUIREMENTS);
  if (outcome.kind !== "OK") {
    return gatedResult(
      snapshot,
      { ...LLMS_STRUCTURE_SHARED, evidence: [], gatedSummary: "We could not read your llms.txt." },
      outcome,
    );
  }

  const facts = readLlms(snapshot);
  const resource = snapshot.resources.llms;

  if (facts === null || !facts.exists) {
    return notApplicableResult(snapshot, {
      ...LLMS_STRUCTURE_SHARED,
      summary: `You do not publish an /llms.txt, so there is no structure to describe. That is not a gap you need to close. ${CONVENTION_CAVEAT}`,
      notApplicableReason: "No llms.txt is published, so there is nothing to describe.",
      evidence: [
        evidenceItem(
          "url",
          "/llms.txt",
          null,
          "An inventory only — this check never penalises a site",
          pointerAnchor(snapshot, "/resources/llms", "/llms.txt"),
        ),
      ],
    });
  }

  const observed: JsonValue = {
    bytes: facts.bytes,
    headings: facts.headings.slice(0, 12),
    headingCount: facts.headingCount,
    markdownLinkCount: facts.linkCount,
    bulletCount: facts.bulletCount,
    parseNotes: [...(resource?.parseErrors ?? [])],
  };

  const evidence = [
    evidenceItem(
      "text",
      "llms.txt structure",
      observed,
      "An inventory only — no threshold is applied",
      resource === null
        ? pointerAnchor(snapshot, "/resources/llms/parsed", "/llms.txt")
        : resourceAnchor(resource, "/resources/llms/parsed", resource.http.finalUrl),
    ),
  ];

  const observations: string[] = [];
  observations.push(
    facts.headingCount === 0
      ? "it has no markdown headings, so a reader has no section structure to work from"
      : `it has ${facts.headingCount} ${plural(facts.headingCount, "heading", "headings")} (${listOf(facts.headings, 4)})`,
  );
  observations.push(
    facts.linkCount === 0
      ? "and no markdown links, so it points at nothing"
      : `and ${facts.linkCount} markdown ${plural(facts.linkCount, "link", "links")}`,
  );

  const suggestion =
    facts.headingCount === 0 || facts.linkCount === 0
      ? " The convention as written suggests an H1 with your site name, a blockquote summary, then H2 sections of `- [Page](url): what it covers` lines. Following it is optional."
      : "";

  return passResult(snapshot, {
    ...LLMS_STRUCTURE_SHARED,
    summary: `Your llms.txt is ${facts.bytes ?? 0} bytes; ${observations.join(", ")}.${suggestion} ${CONVENTION_CAVEAT}`,
    evidence,
  });
}

/* ================================================================== *
 * Definitions
 * ================================================================== */

export const llmsChecks: readonly CheckDefinition[] = [
  {
    id: "aeo.llms-txt",
    version: 1,
    pillar: "aeo",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: LLMS_REQUIREMENTS,
    evaluate: evaluateLlmsPresent,
  },
  {
    id: "aeo.llms-txt-structure",
    version: 1,
    pillar: "aeo",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: LLMS_REQUIREMENTS,
    evaluate: evaluateLlmsStructure,
  },
];
