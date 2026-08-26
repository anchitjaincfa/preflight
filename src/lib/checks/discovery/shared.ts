// src/lib/checks/discovery/shared.ts
// Pure helpers shared by the discovery check group (SEO, AEO, social/metadata,
// analytics, robots, sitemap, llms.txt, manifest and the sampled link checks).
//
// COMMANDMENT 13: a check is a deterministic pure function of ScanSnapshot.
// Nothing in this file may perform I/O, read a clock, or use randomness.
//
// House style is deliberately identical to src/lib/checks/experience/shared.ts
// (agent A5) — same builders, same gating helpers, same
// "Preflight catalog reference" evidence item — because every group renders in
// one report. This file is a copy of those patterns, never an import of them.
// It adds two things A5 did not need: SAMPLED result builders, and readers for
// the `resources.*` observations (robots / sitemap / llms / manifest).

import { resolveWeight } from "@/contracts/ruleset";
import type {
  Anchor,
  Capability,
  CapabilityRequirement,
  CapabilityStatus,
  CheckResult,
  DomFacts,
  EvidenceItem,
  EvidenceMode,
  FixPlan,
  Gate,
  HttpObservation,
  JsonValue,
  LinkFact,
  MetaFact,
  PageObservation,
  Pillar,
  ResourceObservation,
  SamplingMetadata,
  ScanSnapshot,
  Severity,
} from "@/contracts/scanner";

export const CHECK_VERSION = 1;

/** Evidence excerpt budgets, enforced defensively even though the collector caps them. */
const MAX_EXCERPT_BYTES = 1024;
const MAX_CHECK_EXCERPT_BYTES = 8192;

/** How many individual offenders we list before we switch to a count. */
export const MAX_LISTED_OFFENDERS = 5;

/* ------------------------------------------------------------------ *
 * UTF-8 helpers (no Buffer / TextEncoder dependency, fully deterministic)
 * ------------------------------------------------------------------ */

function codePointBytes(codePoint: number): number {
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint < 0x10000) return 3;
  return 4;
}

export function utf8Length(text: string): number {
  let total = 0;
  for (const char of text) total += codePointBytes(char.codePointAt(0) ?? 0);
  return total;
}

function truncateUtf8(text: string, limit: number): { text: string; truncated: boolean } {
  let used = 0;
  let out = "";
  for (const char of text) {
    const size = codePointBytes(char.codePointAt(0) ?? 0);
    if (used + size > limit) return { text: out, truncated: true };
    used += size;
    out += char;
  }
  return { text, truncated: false };
}

/** Enforce <= 1 KiB per excerpt and <= 8 KiB of excerpt bytes per check result. */
export function capEvidence(items: readonly EvidenceItem[]): readonly EvidenceItem[] {
  let used = 0;
  return items.map((item) => {
    const excerpt = item.source.excerpt;
    if (excerpt === null) return item;
    const remaining = MAX_CHECK_EXCERPT_BYTES - used;
    if (remaining <= 0) {
      return { ...item, source: { ...item.source, excerpt: null } };
    }
    const limit = Math.min(MAX_EXCERPT_BYTES, remaining);
    const cut = truncateUtf8(excerpt.text, limit);
    used += utf8Length(cut.text);
    if (!cut.truncated) return item;
    return {
      ...item,
      source: {
        ...item.source,
        excerpt: { text: cut.text, truncated: true, sourceSha256: excerpt.sourceSha256 },
      },
    };
  });
}

/* ------------------------------------------------------------------ *
 * Anchors and evidence
 * ------------------------------------------------------------------ */

/** Anchor for a fact we derived from the snapshot rather than a single element. */
export function pointerAnchor(
  snapshot: Readonly<ScanSnapshot>,
  jsonPointer: string,
  locator: string | null = null,
): Anchor {
  return {
    observationId: snapshot.root?.id ?? snapshot.job.id,
    jsonPointer,
    locator,
    excerpt: null,
  };
}

/** Anchor onto a specific observation (a resource, a sampled page, a probe). */
export function observationAnchor(
  observationId: string,
  jsonPointer: string,
  locator: string | null = null,
  excerpt: Anchor["excerpt"] = null,
): Anchor {
  return { observationId, jsonPointer, locator, excerpt };
}

export function evidenceItem(
  kind: EvidenceItem["kind"],
  label: string,
  observed: JsonValue,
  expected: JsonValue,
  source: Anchor,
): EvidenceItem {
  return { kind, label, observed, expected, source };
}

/* ------------------------------------------------------------------ *
 * Result builders
 * ------------------------------------------------------------------ */

interface BaseInit {
  readonly id: `${Pillar}.${string}`;
  /** Catalog ID from docs/CHECK_CATALOG.md, surfaced as evidence. */
  readonly catalogId: string;
  readonly pillar: Pillar;
  readonly severity: Severity;
  readonly title: string;
  readonly summary: string;
  readonly whyItMatters: string;
  readonly evidence: readonly EvidenceItem[];
  /** Only used where the catalog defines a fixed weight (diagnostic checks). */
  readonly weight?: number;
}

export type ResultInit = BaseInit & {
  readonly evidenceMode?: Exclude<EvidenceMode, "SAMPLED">;
};

/**
 * A result whose evidence came from a bounded sample. COMMANDMENT 14: sampled
 * evidence must never look automated, so the sampling record travels with it and
 * the copy is required to say "in the N we sampled".
 */
export type SampledInit = BaseInit & {
  readonly sampling: SamplingMetadata;
};

function catalogEvidence(snapshot: Readonly<ScanSnapshot>, init: BaseInit): EvidenceItem {
  return evidenceItem(
    "text",
    "Preflight catalog reference",
    { catalogId: init.catalogId, checkId: init.id, ruleset: snapshot.ruleset.id },
    `Reported against catalog check ${init.catalogId}`,
    pointerAnchor(snapshot, "/ruleset/id", init.catalogId),
  );
}

function common(snapshot: Readonly<ScanSnapshot>, init: BaseInit) {
  return {
    schemaVersion: "check-result/1" as const,
    checkId: init.id,
    checkVersion: CHECK_VERSION,
    pillar: init.pillar,
    severity: init.severity,
    weight: init.weight ?? resolveWeight(init.severity),
    title: init.title,
    summary: init.summary,
    whyItMatters: init.whyItMatters,
    evidence: capEvidence([catalogEvidence(snapshot, init), ...init.evidence]),
    durationMs: 0,
  };
}

function assembled(snapshot: Readonly<ScanSnapshot>, init: ResultInit) {
  return {
    ...common(snapshot, init),
    evidenceMode: init.evidenceMode ?? ("AUTOMATED" as const),
    sampling: null,
  };
}

function assembledSampled(snapshot: Readonly<ScanSnapshot>, init: SampledInit) {
  return {
    ...common(snapshot, init),
    evidenceMode: "SAMPLED" as const,
    sampling: init.sampling,
  };
}

export function passResult(snapshot: Readonly<ScanSnapshot>, init: ResultInit): CheckResult {
  return {
    ...assembled(snapshot, init),
    state: "PASS",
    confirmation: null,
    gate: null,
    notApplicableReason: null,
    fix: null,
  };
}

export function failResult(
  snapshot: Readonly<ScanSnapshot>,
  init: ResultInit & { readonly confirmation: "CONFIRMED" | "INFERRED"; readonly fix: FixPlan },
): CheckResult {
  return {
    ...assembled(snapshot, init),
    state: "FAIL",
    confirmation: init.confirmation,
    gate: null,
    notApplicableReason: null,
    fix: init.fix,
  };
}

export function unknownResult(
  snapshot: Readonly<ScanSnapshot>,
  init: ResultInit & { readonly gate: Gate },
): CheckResult {
  return {
    ...assembled(snapshot, init),
    state: "UNKNOWN",
    confirmation: null,
    gate: init.gate,
    notApplicableReason: null,
    fix: null,
  };
}

export function notApplicableResult(
  snapshot: Readonly<ScanSnapshot>,
  init: ResultInit & { readonly notApplicableReason: string },
): CheckResult {
  return {
    ...assembled(snapshot, init),
    state: "NOT_APPLICABLE",
    confirmation: null,
    gate: null,
    notApplicableReason: init.notApplicableReason,
    fix: null,
  };
}

export function sampledPass(snapshot: Readonly<ScanSnapshot>, init: SampledInit): CheckResult {
  return {
    ...assembledSampled(snapshot, init),
    state: "PASS",
    confirmation: null,
    gate: null,
    notApplicableReason: null,
    fix: null,
  };
}

export function sampledFail(
  snapshot: Readonly<ScanSnapshot>,
  init: SampledInit & { readonly confirmation: "CONFIRMED" | "INFERRED"; readonly fix: FixPlan },
): CheckResult {
  return {
    ...assembledSampled(snapshot, init),
    state: "FAIL",
    confirmation: init.confirmation,
    gate: null,
    notApplicableReason: null,
    fix: init.fix,
  };
}

/* ------------------------------------------------------------------ *
 * Capability gating
 * ------------------------------------------------------------------ */

export type UnmetCapability = Gate["unmet"][number];

export function describeStatus(status: CapabilityStatus): string {
  return status.state === "AVAILABLE" ? "available" : status.reason;
}

export function unmetCapability(
  snapshot: Readonly<ScanSnapshot>,
  capability: Capability,
  reasonOverride?: string,
): UnmetCapability {
  const status = snapshot.capabilities[capability];
  return {
    capability,
    state: status.state,
    reason: reasonOverride ?? describeStatus(status),
  };
}

export type RequirementOutcome =
  | { readonly kind: "OK" }
  | { readonly kind: "UNKNOWN"; readonly gate: Gate }
  | { readonly kind: "NOT_APPLICABLE"; readonly reason: string };

/**
 * A required capability that is UNAVAILABLE yields UNKNOWN with a populated gate
 * — never a FAIL. A capability the collector itself marked NOT_APPLICABLE (for
 * example "this site declares no manifest") yields NOT_APPLICABLE with the
 * collector's own reason, because that is a fact about the site rather than a
 * hole in our evidence.
 */
export function requirementOutcome(
  snapshot: Readonly<ScanSnapshot>,
  requirements: readonly CapabilityRequirement[],
): RequirementOutcome {
  const unmet: UnmetCapability[] = [];
  for (const requirement of requirements) {
    const status = snapshot.capabilities[requirement.capability];
    if (status.state === "AVAILABLE") continue;
    if (status.state === "NOT_APPLICABLE") {
      return {
        kind: "NOT_APPLICABLE",
        reason: `This check does not apply to this site: ${status.reason}.`,
      };
    }
    if (requirement.whenUnavailable === "NOT_APPLICABLE") {
      return {
        kind: "NOT_APPLICABLE",
        reason: `We did not collect ${requirement.capability} for this site (${describeStatus(status)}), so this check does not apply.`,
      };
    }
    unmet.push(unmetCapability(snapshot, requirement.capability));
  }
  if (unmet.length > 0) return { kind: "UNKNOWN", gate: { reason: "PREREQUISITE", unmet } };
  return { kind: "OK" };
}

export function ambiguousGate(unmet: readonly UnmetCapability[]): Gate {
  return { reason: "AMBIGUOUS_EVIDENCE", unmet };
}

export function prerequisiteGate(unmet: readonly UnmetCapability[]): Gate {
  return { reason: "PREREQUISITE", unmet };
}

/** A gate for "we hold the capability, but this particular evidence is missing". */
export function ambiguous(
  snapshot: Readonly<ScanSnapshot>,
  capability: Capability,
  reason: string,
): Gate {
  return ambiguousGate([unmetCapability(snapshot, capability, reason)]);
}

/* ------------------------------------------------------------------ *
 * HTML context: the gate every markup-reading check runs first
 * ------------------------------------------------------------------ */

export const HEAD_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "http.root", whenUnavailable: "UNKNOWN" },
  { capability: "dom.raw", whenUnavailable: "UNKNOWN" },
];

export const BODY_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "http.root", whenUnavailable: "UNKNOWN" },
  { capability: "dom.raw", whenUnavailable: "UNKNOWN" },
  { capability: "html.meaningful", whenUnavailable: "UNKNOWN" },
];

export const ROOT_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "http.root", whenUnavailable: "UNKNOWN" },
];

export type HtmlContext =
  | { readonly ok: true; readonly page: PageObservation; readonly dom: DomFacts }
  | { readonly ok: false; readonly outcome: Exclude<RequirementOutcome, { kind: "OK" }> };

const SPA_REASON =
  "the page builds its content in the browser with JavaScript, so the HTML we were served does not contain it";

/**
 * `needsBody: true` means the check reads page content (headings, links,
 * structured data). On a JavaScript-rendered shell that content does not exist
 * in the HTML we received, so the honest answer is UNKNOWN, never FAIL.
 * `needsBody: false` is for facts that live in the served document itself
 * (meta tags, <title>) and are complete enough to read even on a shell.
 */
export function htmlContext(
  snapshot: Readonly<ScanSnapshot>,
  options: { readonly needsBody: boolean },
): HtmlContext {
  const requirements = options.needsBody ? BODY_REQUIREMENTS : HEAD_REQUIREMENTS;
  const outcome = requirementOutcome(snapshot, requirements);
  if (outcome.kind !== "OK") return { ok: false, outcome };

  const page = snapshot.root;
  if (page === null) {
    return {
      ok: false,
      outcome: {
        kind: "UNKNOWN",
        gate: prerequisiteGate([
          unmetCapability(snapshot, "http.root", "we never got a response body for the home page"),
        ]),
      },
    };
  }

  const dom = page.dom;
  if (dom === null) {
    return {
      ok: false,
      outcome: {
        kind: "UNKNOWN",
        gate: prerequisiteGate([
          unmetCapability(snapshot, "dom.raw", "the response could not be parsed as HTML"),
        ]),
      },
    };
  }

  if (dom.documentKind === "non_html") {
    return {
      ok: false,
      outcome: {
        kind: "NOT_APPLICABLE",
        reason: "The home page did not return an HTML document, so there is no markup to check.",
      },
    };
  }

  if (options.needsBody && dom.documentKind === "spa_shell") {
    return {
      ok: false,
      outcome: {
        kind: "UNKNOWN",
        gate: prerequisiteGate([
          unmetCapability(snapshot, "html.meaningful", SPA_REASON),
          unmetCapability(
            snapshot,
            "dom.rendered",
            "we do not run a browser, so we never see the rendered page",
          ),
        ]),
      },
    };
  }

  return { ok: true, page, dom };
}

export type GatedInit = Omit<ResultInit, "summary"> & { readonly gatedSummary: string };

/** Turn a failed HtmlContext (or any RequirementOutcome) into a result. */
export function gatedResult(
  snapshot: Readonly<ScanSnapshot>,
  init: GatedInit,
  outcome: Exclude<RequirementOutcome, { kind: "OK" }>,
): CheckResult {
  if (outcome.kind === "NOT_APPLICABLE") {
    return notApplicableResult(snapshot, {
      ...init,
      summary: outcome.reason,
      notApplicableReason: outcome.reason,
    });
  }
  const unmetJson: JsonValue = outcome.gate.unmet.map((entry) => ({
    capability: entry.capability,
    state: entry.state,
    reason: entry.reason,
  }));
  return unknownResult(snapshot, {
    ...init,
    summary: `${init.gatedSummary} ${outcome.gate.unmet.map((entry) => entry.reason).join("; ")}.`,
    evidence: [
      ...init.evidence,
      evidenceItem(
        "collection_error",
        "Evidence we could not collect",
        unmetJson,
        "Enough evidence to answer this check without guessing",
        pointerAnchor(snapshot, "/capabilities"),
      ),
    ],
    gate: outcome.gate,
  });
}

/** Shorthand: UNKNOWN because we hold the capability but not this evidence. */
export function ambiguousResult(
  snapshot: Readonly<ScanSnapshot>,
  init: GatedInit,
  capability: Capability,
  reason: string,
): CheckResult {
  return gatedResult(snapshot, init, {
    kind: "UNKNOWN",
    gate: ambiguous(snapshot, capability, reason),
  });
}

/* ------------------------------------------------------------------ *
 * Text and DOM helpers
 * ------------------------------------------------------------------ */

export function normText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/gu, " ").trim().toLowerCase();
}

export function collapse(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/gu, " ").trim();
}

export function isBlank(value: string | null | undefined): boolean {
  return normText(value).length === 0;
}

export function containsAny(haystack: string, needles: readonly string[]): boolean {
  return needles.some((needle) => haystack.includes(needle));
}

export function matchedNeedles(haystack: string, needles: readonly string[]): readonly string[] {
  return needles.filter((needle) => haystack.includes(needle));
}

export function findMeta(
  dom: DomFacts,
  attribute: MetaFact["attribute"],
  key: string,
): MetaFact | null {
  const wanted = key.toLowerCase();
  return (
    dom.metas.find((meta) => meta.attribute === attribute && meta.key.toLowerCase() === wanted) ??
    null
  );
}

/** og:*, twitter:* and friends land on either `name` or `property` in the wild. */
export function findMetaAnyAttribute(dom: DomFacts, key: string): MetaFact | null {
  const wanted = key.toLowerCase();
  return dom.metas.find((meta) => meta.key.toLowerCase() === wanted) ?? null;
}

export function metaContent(dom: DomFacts, key: string): string | null {
  const meta = findMetaAnyAttribute(dom, key);
  if (meta === null) return null;
  const value = collapse(meta.content);
  return value === "" ? null : value;
}

export function allMetas(dom: DomFacts, key: string): readonly MetaFact[] {
  const wanted = key.toLowerCase();
  return dom.metas.filter((meta) => meta.key.toLowerCase() === wanted);
}

/**
 * Where in the document a captured element sat.
 *
 * The collector writes the containing region into `anchor.locator` as a
 * `head > ` / `body > ` / `> ` prefix. Next.js streams metadata into `<body>`,
 * so "not in <head>" is a position we report, never a reason to call a tag
 * absent. When the prefix is missing we say "unknown" rather than guess.
 */
export type Region = "head" | "body" | "unknown";

export function regionOf(anchor: Anchor): Region {
  const locator = anchor.locator;
  if (locator === null) return "unknown";
  if (locator.startsWith("head > ")) return "head";
  if (locator.startsWith("body > ")) return "body";
  return "unknown";
}

export function describeRegion(region: Region): string {
  if (region === "head") return "in <head>";
  if (region === "body") return "in <body>, outside <head>";
  return "at a position we could not determine";
}

/** `<link>` elements are carried in `dom.links` alongside `<a>` anchors. */
export function linksWithRel(dom: DomFacts, rel: string): readonly LinkFact[] {
  const wanted = rel.toLowerCase();
  return dom.links.filter((link) => link.rel.some((token) => token.toLowerCase() === wanted));
}

export function linkHref(link: LinkFact): string {
  return collapse(link.hrefResolved ?? link.hrefRaw);
}

export function headerValues(page: PageObservation | null, name: string): readonly string[] {
  if (page === null) return [];
  return headerValuesOf(page.http, name);
}

export function headerValuesOf(http: HttpObservation, name: string): readonly string[] {
  const wanted = name.toLowerCase();
  for (const [key, values] of Object.entries(http.headers)) {
    if (key.toLowerCase() === wanted) return values;
  }
  return [];
}

/** `landmarks` is keyed by tag name AND by `role=<name>`; sum whichever we ask for. */
export function landmarkCount(dom: DomFacts, names: readonly string[]): number {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  let total = 0;
  for (const [key, count] of Object.entries(dom.landmarks)) {
    if (wanted.has(key.toLowerCase())) total += count;
  }
  return total;
}

export function scriptSources(dom: DomFacts): readonly string[] {
  return dom.scripts.map((script) => normText(script.src)).filter((src) => src.length > 0);
}

/**
 * Every static URL the served HTML points at: script sources, stylesheet hrefs
 * and `<link rel="preconnect"|"dns-prefetch">` targets. This is the surface a
 * signature scan can honestly see — an inline snippet's body is hashed, not
 * kept, and a tag manager can inject anything after load.
 */
export function staticResourceUrls(dom: DomFacts): readonly string[] {
  const urls: string[] = [...scriptSources(dom)];
  for (const sheet of dom.stylesheets) {
    const href = normText(sheet.href);
    if (href !== "") urls.push(href);
  }
  for (const link of dom.links) {
    if (link.rel.some((rel) => rel === "preconnect" || rel === "dns-prefetch")) {
      const href = normText(link.hrefResolved ?? link.hrefRaw);
      if (href !== "") urls.push(href);
    }
  }
  return urls;
}

export function hasInlineScripts(dom: DomFacts): boolean {
  return dom.scripts.some((script) => script.inlineSha256 !== null);
}

/* ------------------------------------------------------------------ *
 * URL helpers
 * ------------------------------------------------------------------ */

export function parseUrl(value: string | null | undefined): URL | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  try {
    return new URL(trimmed);
  } catch {
    return null;
  }
}

export function sameOrigin(a: string | null, b: string | null): boolean {
  const left = parseUrl(a);
  const right = parseUrl(b);
  if (left === null || right === null) return false;
  return left.origin.toLowerCase() === right.origin.toLowerCase();
}

/** Compare two URLs ignoring a trailing slash and the fragment. */
export function sameUrl(a: string | null, b: string | null): boolean {
  const left = parseUrl(a);
  const right = parseUrl(b);
  if (left === null || right === null) return false;
  const norm = (url: URL): string => {
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/u, "") : url.pathname;
    return `${url.origin.toLowerCase()}${path}${url.search}`;
  };
  return norm(left) === norm(right);
}

export function pathAndQuery(value: string | null): string {
  const url = parseUrl(value);
  if (url === null) return "/";
  return `${url.pathname}${url.search}`;
}

/* ------------------------------------------------------------------ *
 * JSON readers for `resources.*.parsed`
 *
 * `ResourceObservation<JsonValue>.parsed` is contract-typed as an opaque
 * JsonValue: the collector chooses the shape. Everything below is defensive —
 * a shape we do not recognise becomes `null` and the calling check returns
 * UNKNOWN, never a fabricated FAIL.
 * ------------------------------------------------------------------ */

export type JsonObject = { readonly [key: string]: JsonValue };

export function asObject(value: JsonValue | null | undefined): JsonObject | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  return value as JsonObject;
}

export function asArray(value: JsonValue | null | undefined): readonly JsonValue[] | null {
  return Array.isArray(value) ? value : null;
}

export function fieldOf(value: JsonValue | null | undefined, key: string): JsonValue | null {
  const object = asObject(value);
  if (object === null) return null;
  return object[key] ?? null;
}

export function stringField(value: JsonValue | null | undefined, key: string): string | null {
  const field = fieldOf(value, key);
  return typeof field === "string" ? field : null;
}

export function numberField(value: JsonValue | null | undefined, key: string): number | null {
  const field = fieldOf(value, key);
  return typeof field === "number" && Number.isFinite(field) ? field : null;
}

export function booleanField(value: JsonValue | null | undefined, key: string): boolean | null {
  const field = fieldOf(value, key);
  return typeof field === "boolean" ? field : null;
}

export function stringArrayField(
  value: JsonValue | null | undefined,
  key: string,
): readonly string[] {
  const field = asArray(fieldOf(value, key));
  if (field === null) return [];
  return field.filter((item): item is string => typeof item === "string");
}

/* ------------------------------------------------------------------ *
 * Resource observations
 * ------------------------------------------------------------------ */

export type ResourceSlot = keyof ScanSnapshot["resources"];

export function resourceOf(
  snapshot: Readonly<ScanSnapshot>,
  slot: ResourceSlot,
): ResourceObservation<JsonValue> | null {
  return snapshot.resources[slot];
}

/** True when we fetched the resource and the server actually served it. */
export function resourceExists(resource: ResourceObservation<JsonValue> | null): boolean {
  if (resource === null) return false;
  if (!resource.exists) return false;
  const status = resource.http.status;
  return status >= 200 && status < 300;
}

export function resourceAnchor(
  resource: ResourceObservation<JsonValue>,
  jsonPointer: string,
  locator: string | null = null,
): Anchor {
  return {
    observationId: resource.id,
    jsonPointer,
    locator: locator ?? resource.http.finalUrl,
    excerpt: resource.excerpt,
  };
}

export function resourcePointer(slot: ResourceSlot): string {
  return slot === "securityTxt" ? "/resources/securityTxt" : `/resources/${slot}`;
}

/* ------------------------------------------------------------------ *
 * Sampling
 * ------------------------------------------------------------------ */

/**
 * The sampling record the collector registered for a unit. We never invent one:
 * a sampled check with no record is UNKNOWN, because without the record we
 * cannot say how much of the site the sample represents.
 */
export function samplingForUnit(
  snapshot: Readonly<ScanSnapshot>,
  unit: SamplingMetadata["unit"],
): SamplingMetadata | null {
  return snapshot.sampling.find((entry) => entry.unit === unit) ?? null;
}

export function samplingById(
  snapshot: Readonly<ScanSnapshot>,
  id: string | null,
): SamplingMetadata | null {
  if (id === null) return null;
  return snapshot.sampling.find((entry) => entry.id === id) ?? null;
}

/**
 * The one sentence every sampled check must be able to produce. Never
 * "sitewide", never "no broken links" — always "among the N we sampled".
 */
export function sampleScope(sampling: SamplingMetadata, noun: string, pluralNoun: string): string {
  const n = sampling.completed > 0 ? sampling.completed : sampling.selected;
  const unit = n === 1 ? noun : pluralNoun;
  if (sampling.populationKnown && sampling.populationTotal !== null) {
    if (sampling.populationTotal <= n) {
      return `all ${n} ${unit} we sampled, which was every one we found`;
    }
    return `the ${n} ${unit} we sampled out of ${sampling.populationTotal} we found`;
  }
  return `the ${n} ${unit} we sampled`;
}

export function samplingEvidence(
  snapshot: Readonly<ScanSnapshot>,
  sampling: SamplingMetadata,
): EvidenceItem {
  return evidenceItem(
    "metric",
    "What this sample covered",
    {
      unit: sampling.unit,
      strategy: sampling.strategy,
      eligible: sampling.eligible,
      selected: sampling.selected,
      completed: sampling.completed,
      failed: sampling.failed,
      limit: sampling.limit,
      truncated: sampling.truncated,
      populationKnown: sampling.populationKnown,
      populationTotal: sampling.populationTotal,
      selectionNote: sampling.selectionNote,
    },
    "A bounded, seeded sample — this result describes the sample, not the whole site",
    pointerAnchor(snapshot, "/sampling", sampling.id),
  );
}

/* ------------------------------------------------------------------ *
 * Formatting
 * ------------------------------------------------------------------ */

export function listOf(values: readonly string[], limit = MAX_LISTED_OFFENDERS): string {
  const shown = values.slice(0, limit);
  const rest = values.length - shown.length;
  const joined = shown.join(", ");
  return rest > 0 ? `${joined} and ${rest} more` : joined;
}

export function plural(count: number, singular: string, pluralWord: string): string {
  return count === 1 ? singular : pluralWord;
}
