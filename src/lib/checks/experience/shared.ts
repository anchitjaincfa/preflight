// src/lib/checks/experience/shared.ts
// Pure helpers shared by the experience check group (accessibility, mobile,
// conversion, trust, stack fingerprint and the optional provider checks).
//
// COMMANDMENT 13: a check is a deterministic pure function of ScanSnapshot.
// Nothing in this file may perform I/O, read a clock, or use randomness.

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
  JsonValue,
  LinkFact,
  MetaFact,
  PageObservation,
  Pillar,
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

export interface ResultInit {
  readonly id: `${Pillar}.${string}`;
  /** Catalog ID from docs/CHECK_CATALOG.md, surfaced as evidence. */
  readonly catalogId: string;
  readonly pillar: Pillar;
  readonly severity: Severity;
  readonly title: string;
  readonly summary: string;
  readonly whyItMatters: string;
  readonly evidence: readonly EvidenceItem[];
  readonly evidenceMode?: Exclude<EvidenceMode, "SAMPLED">;
  /** Only used where the catalog defines a fixed weight (diagnostic checks). */
  readonly weight?: number;
}

function catalogEvidence(snapshot: Readonly<ScanSnapshot>, init: ResultInit): EvidenceItem {
  return evidenceItem(
    "text",
    "Preflight catalog reference",
    { catalogId: init.catalogId, checkId: init.id, ruleset: snapshot.ruleset.id },
    `Reported against catalog check ${init.catalogId}`,
    pointerAnchor(snapshot, "/ruleset/id", init.catalogId),
  );
}

function assembled(snapshot: Readonly<ScanSnapshot>, init: ResultInit) {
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
    evidenceMode: init.evidenceMode ?? ("AUTOMATED" as const),
    sampling: null,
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

export function requirementOutcome(
  snapshot: Readonly<ScanSnapshot>,
  requirements: readonly CapabilityRequirement[],
): RequirementOutcome {
  const unmet: UnmetCapability[] = [];
  for (const requirement of requirements) {
    const status = snapshot.capabilities[requirement.capability];
    if (status.state === "AVAILABLE") continue;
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

export type HtmlContext =
  | { readonly ok: true; readonly page: PageObservation; readonly dom: DomFacts }
  | { readonly ok: false; readonly outcome: Exclude<RequirementOutcome, { kind: "OK" }> };

const SPA_REASON =
  "the page builds its content in the browser with JavaScript, so the HTML we were served does not contain it";

/**
 * `needsBody: true` means the check reads page content (images, links, forms,
 * landmarks). On a JavaScript-rendered shell that content does not exist in the
 * HTML we received, so the honest answer is UNKNOWN, never FAIL.
 * `needsBody: false` is for facts that live in the served document itself
 * (the `<html lang>` attribute, `<head>` meta tags) and are complete even on a shell.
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
          unmetCapability(snapshot, "dom.rendered", "we do not run a browser, so we never see the rendered page"),
        ]),
      },
    };
  }

  return { ok: true, page, dom };
}

/** Turn a failed HtmlContext (or any RequirementOutcome) into a result. */
export function gatedResult(
  snapshot: Readonly<ScanSnapshot>,
  init: Omit<ResultInit, "summary"> & { readonly gatedSummary: string },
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

/* ------------------------------------------------------------------ *
 * Text and DOM helpers
 * ------------------------------------------------------------------ */

export function normText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/gu, " ").trim().toLowerCase();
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

export function linkHref(link: LinkFact): string {
  return normText(link.hrefResolved ?? link.hrefRaw);
}

export function linkHaystack(link: LinkFact): string {
  return `${normText(link.text)} ${linkHref(link)}`;
}

export function landmarkCount(dom: DomFacts, names: readonly string[]): number {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  let total = 0;
  for (const [key, count] of Object.entries(dom.landmarks)) {
    if (wanted.has(key.toLowerCase())) total += count;
  }
  return total;
}

/** Every anchor we hold for the document, used for attribute-level scanning. */
export function collectAnchors(dom: DomFacts): readonly Anchor[] {
  const anchors: Anchor[] = [dom.htmlLang.anchor];
  for (const title of dom.titles) anchors.push(title.anchor);
  for (const meta of dom.metas) anchors.push(meta.anchor);
  for (const heading of dom.headings) anchors.push(heading.anchor);
  for (const link of dom.links) anchors.push(link.anchor);
  for (const image of dom.images) anchors.push(image.anchor);
  for (const script of dom.scripts) anchors.push(script.anchor);
  for (const sheet of dom.stylesheets) anchors.push(sheet.anchor);
  for (const form of dom.forms) {
    anchors.push(form.anchor);
    for (const control of form.controls) anchors.push(control.anchor);
  }
  for (const node of dom.jsonLd) anchors.push(node.anchor);
  return anchors;
}

export function excerptText(anchor: Anchor): string | null {
  return anchor.excerpt === null ? null : anchor.excerpt.text;
}

/** Read an HTML attribute value out of a captured element excerpt. */
export function attributeFromExcerpt(markup: string, attribute: string): string | null {
  const pattern = new RegExp(`\\b${attribute}\\s*=\\s*("([^"]*)"|'([^']*)')`, "iu");
  const match = pattern.exec(markup);
  if (match === null) return null;
  return match[2] ?? match[3] ?? null;
}

/** All values of a repeated attribute across one excerpt. */
export function allAttributesFromExcerpt(markup: string, attribute: string): readonly string[] {
  const pattern = new RegExp(`\\b${attribute}\\s*=\\s*("([^"]*)"|'([^']*)')`, "giu");
  const values: string[] = [];
  let match = pattern.exec(markup);
  while (match !== null) {
    const value = match[2] ?? match[3] ?? "";
    values.push(value);
    match = pattern.exec(markup);
  }
  return values;
}

export function headerValues(page: PageObservation | null, name: string): readonly string[] {
  if (page === null) return [];
  const wanted = name.toLowerCase();
  for (const [key, values] of Object.entries(page.http.headers)) {
    if (key.toLowerCase() === wanted) return values;
  }
  return [];
}

export function hasHeader(page: PageObservation | null, name: string): boolean {
  return headerValues(page, name).length > 0;
}

/* ------------------------------------------------------------------ *
 * Shared signature tables
 * ------------------------------------------------------------------ */

/** Static analytics / tag signatures. Presence in markup, never proof of firing. */
export const ANALYTICS_SIGNATURES: readonly string[] = [
  "googletagmanager.com",
  "google-analytics.com",
  "gtag/js",
  "plausible.io",
  "posthog.com",
  "/_vercel/insights",
  "vercel-insights",
  "cdn.segment.com",
  "static.hotjar.com",
  "cdn.amplitude.com",
  "js.hs-scripts.com",
  "mixpanel",
  "clarity.ms",
  "matomo",
  "umami",
  "fathom",
  "cdn.heapanalytics.com",
];

export const AD_PIXEL_SIGNATURES: readonly string[] = [
  "connect.facebook.net",
  "fbevents.js",
  "ads.linkedin.com",
  "snap.licdn.com",
  "static.ads-twitter.com",
  "analytics.tiktok.com",
  "googleadservices.com",
  "doubleclick.net",
  "bat.bing.com",
  "reddit.com/pixel",
];

export const COOKIE_BANNER_SIGNATURES: readonly string[] = [
  "cookiebot",
  "cookieconsent",
  "cookie-consent",
  "onetrust",
  "cookieyes",
  "termly",
  "iubenda",
  "usercentrics",
  "klaro",
  "osano",
  "civicuk",
  "cookiescript",
];

export function scriptSources(dom: DomFacts): readonly string[] {
  return dom.scripts.map((script) => normText(script.src)).filter((src) => src.length > 0);
}

/** Static signatures only — a tag manager can inject anything we cannot see. */
export function hasTrackingSignature(dom: DomFacts): boolean {
  const sources = scriptSources(dom).join(" ");
  return (
    containsAny(sources, ANALYTICS_SIGNATURES) || containsAny(sources, AD_PIXEL_SIGNATURES)
  );
}

export function hasCookieBannerSignature(dom: DomFacts): boolean {
  const sources = scriptSources(dom).join(" ");
  return containsAny(sources, COOKIE_BANNER_SIGNATURES);
}
