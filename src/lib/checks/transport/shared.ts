// src/lib/checks/transport/shared.ts
// Pure helpers shared by the transport check group (A3): the root HTTP response,
// response headers, performance signals readable from markup, DNS, TLS and the
// bounded asset sample.
//
// COMMANDMENT 13: a check is a deterministic pure function of ScanSnapshot.
// Nothing in this file may perform I/O, read a clock, or use randomness.
// The style here deliberately mirrors src/lib/checks/experience/shared.ts so the
// two groups render as one report; it does not import from it.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  Anchor,
  AssetObservation,
  Capability,
  CapabilityRequirement,
  CapabilityStatus,
  CheckResult,
  DnsObservation,
  DomFacts,
  EvidenceItem,
  EvidenceMode,
  FixPlan,
  Gate,
  HttpObservation,
  JsonValue,
  PageObservation,
  Pillar,
  SamplingMetadata,
  ScanSnapshot,
  Severity,
  TlsObservation,
} from "@/contracts/scanner";

export const CHECK_VERSION = 1;

/** Evidence excerpt budgets, enforced defensively even though the collector caps them. */
const MAX_EXCERPT_BYTES = 1024;
const MAX_CHECK_EXCERPT_BYTES = 8192;

/** How many individual offenders we list before we switch to a count. */
export const MAX_LISTED_OFFENDERS = 5;

export const KIB = 1024;
export const MIB = 1024 * 1024;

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

/** Anchor tied to a specific observation id (asset, DNS, TLS, 404 probe). */
export function observationAnchor(
  observationId: string,
  jsonPointer: string,
  locator: string | null = null,
): Anchor {
  return { observationId, jsonPointer, locator, excerpt: null };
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

export type EvidenceScope =
  | { readonly evidenceMode: Exclude<EvidenceMode, "SAMPLED">; readonly sampling: null }
  | { readonly evidenceMode: "SAMPLED"; readonly sampling: SamplingMetadata };

export const AUTOMATED_SCOPE: EvidenceScope = { evidenceMode: "AUTOMATED", sampling: null };

export function sampledScope(sampling: SamplingMetadata): EvidenceScope {
  return { evidenceMode: "SAMPLED", sampling };
}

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
  /** Defaults to AUTOMATED with no sampling metadata. */
  readonly scope?: EvidenceScope;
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
  const scope = init.scope ?? AUTOMATED_SCOPE;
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
    ...scope,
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

/** Turn a failed requirement outcome into a result. Always AUTOMATED evidence. */
export function gatedResult(
  snapshot: Readonly<ScanSnapshot>,
  init: Omit<ResultInit, "summary" | "scope"> & { readonly gatedSummary: string },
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
 * Shared requirement sets
 * ------------------------------------------------------------------ */

export const ROOT_HTTP_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "http.root", whenUnavailable: "UNKNOWN" },
];

export const HEAD_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "http.root", whenUnavailable: "UNKNOWN" },
  { capability: "dom.raw", whenUnavailable: "UNKNOWN" },
];

export const BODY_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "http.root", whenUnavailable: "UNKNOWN" },
  { capability: "dom.raw", whenUnavailable: "UNKNOWN" },
  { capability: "html.meaningful", whenUnavailable: "UNKNOWN" },
];

export const DNS_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "dns.public", whenUnavailable: "UNKNOWN" },
];

export const TLS_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "tls.observed", whenUnavailable: "UNKNOWN" },
];

export const ASSET_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "assets.sample", whenUnavailable: "UNKNOWN" },
];

/* ------------------------------------------------------------------ *
 * Root HTTP context: the gate every header-reading check runs first
 * ------------------------------------------------------------------ */

export type HttpContext =
  | { readonly ok: true; readonly page: PageObservation; readonly http: HttpObservation }
  | { readonly ok: false; readonly outcome: Exclude<RequirementOutcome, { kind: "OK" }> };

export function httpContext(snapshot: Readonly<ScanSnapshot>): HttpContext {
  const outcome = requirementOutcome(snapshot, ROOT_HTTP_REQUIREMENTS);
  if (outcome.kind !== "OK") return { ok: false, outcome };

  const page = snapshot.root;
  if (page === null) {
    return {
      ok: false,
      outcome: {
        kind: "UNKNOWN",
        gate: prerequisiteGate([
          unmetCapability(snapshot, "http.root", "we never got a response from the home page"),
        ]),
      },
    };
  }
  return { ok: true, page, http: page.http };
}

const SPA_REASON =
  "the page builds its content in the browser with JavaScript, so the HTML we were served does not contain it";

export type HtmlContext =
  | { readonly ok: true; readonly page: PageObservation; readonly dom: DomFacts }
  | { readonly ok: false; readonly outcome: Exclude<RequirementOutcome, { kind: "OK" }> };

/**
 * `needsBody: true` means the check reads page content (images, scripts, links).
 * On a JavaScript-rendered shell that content does not exist in the HTML we were
 * served, so the honest answer is UNKNOWN, never FAIL.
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

/* ------------------------------------------------------------------ *
 * Header helpers
 * ------------------------------------------------------------------ */

export function headerValues(
  headers: Readonly<Record<string, readonly string[]>> | null,
  name: string,
): readonly string[] {
  if (headers === null) return [];
  const wanted = name.toLowerCase();
  for (const [key, values] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return values;
  }
  return [];
}

export function rootHeader(page: PageObservation | null, name: string): string | null {
  if (page === null) return null;
  const values = headerValues(page.http.headers, name);
  const first = values[0];
  return first === undefined ? null : first;
}

export function rootHeaders(page: PageObservation | null, name: string): readonly string[] {
  return page === null ? [] : headerValues(page.http.headers, name);
}

/** Case-insensitive directive map for CSP / Permissions-Policy style headers. */
export function parseDirectives(value: string): ReadonlyMap<string, readonly string[]> {
  const map = new Map<string, readonly string[]>();
  for (const raw of value.split(";")) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    const parts = trimmed.split(/\s+/u);
    const name = (parts[0] ?? "").toLowerCase();
    if (name.length === 0) continue;
    if (!map.has(name)) map.set(name, parts.slice(1));
  }
  return map;
}

/** `key=value` pairs from a header such as Strict-Transport-Security or Set-Cookie. */
export function parseHeaderAttributes(value: string): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const raw of value.split(";")) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) {
      map.set(trimmed.toLowerCase(), "");
      continue;
    }
    const key = trimmed.slice(0, eq).trim().toLowerCase();
    if (!map.has(key)) map.set(key, trimmed.slice(eq + 1).trim());
  }
  return map;
}

/* ------------------------------------------------------------------ *
 * Text, URL and formatting helpers
 * ------------------------------------------------------------------ */

export function normText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/gu, " ").trim().toLowerCase();
}

export function containsAny(haystack: string, needles: readonly string[]): boolean {
  return needles.some((needle) => haystack.includes(needle));
}

export function matchedNeedles(haystack: string, needles: readonly string[]): readonly string[] {
  return needles.filter((needle) => haystack.includes(needle));
}

export function parseUrl(value: string | null | undefined): URL | null {
  if (value === null || value === undefined || value.length === 0) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function hostOf(value: string | null | undefined): string | null {
  return parseUrl(value)?.hostname.toLowerCase() ?? null;
}

export function isHttps(value: string | null | undefined): boolean {
  return parseUrl(value)?.protocol === "https:";
}

/** Strip a leading `www.` so apex and www variants compare equal. */
export function apexOf(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./u, "");
}

export function formatBytes(bytes: number): string {
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(1)} MiB`;
  if (bytes >= KIB) return `${Math.round(bytes / KIB)} KiB`;
  return `${bytes} bytes`;
}

export function plural(count: number, singular: string, pluralForm?: string): string {
  return count === 1 ? singular : (pluralForm ?? `${singular}s`);
}

export function listOffenders(values: readonly string[]): string {
  const shown = values.slice(0, MAX_LISTED_OFFENDERS);
  const extra = values.length - shown.length;
  return extra > 0 ? `${shown.join(", ")} and ${extra} more` : shown.join(", ");
}

/* ------------------------------------------------------------------ *
 * Sampling metadata
 * ------------------------------------------------------------------ */

export function findSampling(
  snapshot: Readonly<ScanSnapshot>,
  unit: SamplingMetadata["unit"],
): SamplingMetadata | null {
  return snapshot.sampling.find((entry) => entry.unit === unit) ?? null;
}

export function describeSample(sampling: SamplingMetadata): string {
  const population =
    sampling.populationKnown && sampling.populationTotal !== null
      ? ` out of the ${sampling.populationTotal} we found`
      : "";
  return `the ${sampling.completed} ${plural(sampling.completed, sampling.unit)}${population} that we sampled`;
}

export function samplingEvidence(
  snapshot: Readonly<ScanSnapshot>,
  sampling: SamplingMetadata,
): EvidenceItem {
  return evidenceItem(
    "text",
    "How this sample was drawn",
    {
      id: sampling.id,
      unit: sampling.unit,
      strategy: sampling.strategy,
      selected: sampling.selected,
      completed: sampling.completed,
      failed: sampling.failed,
      limit: sampling.limit,
      truncated: sampling.truncated,
      populationKnown: sampling.populationKnown,
      populationTotal: sampling.populationTotal,
      note: sampling.selectionNote,
    },
    "A bounded sample — this result describes the sampled items, never the whole site",
    pointerAnchor(snapshot, "/sampling", sampling.id),
  );
}

/* ------------------------------------------------------------------ *
 * Asset sample context
 * ------------------------------------------------------------------ */

export interface AssetSample {
  readonly assets: readonly AssetObservation[];
  readonly sampling: SamplingMetadata;
}

export type AssetContext =
  | { readonly ok: true; readonly sample: AssetSample }
  | { readonly ok: false; readonly outcome: Exclude<RequirementOutcome, { kind: "OK" }> };

/**
 * Sampled asset checks need two things: the observations themselves and the
 * sampling record that describes how they were chosen. Without the record we
 * cannot describe the sample honestly, so the answer is UNKNOWN.
 */
export function assetContext(snapshot: Readonly<ScanSnapshot>): AssetContext {
  const outcome = requirementOutcome(snapshot, ASSET_REQUIREMENTS);
  if (outcome.kind !== "OK") return { ok: false, outcome };

  const sampling = findSampling(snapshot, "asset");
  if (sampling === null) {
    return {
      ok: false,
      outcome: {
        kind: "UNKNOWN",
        gate: ambiguousGate([
          unmetCapability(
            snapshot,
            "assets.sample",
            "we have no record of how the asset sample was drawn, so we cannot say what it represents",
          ),
        ]),
      },
    };
  }

  if (snapshot.samples.assets.length === 0) {
    return {
      ok: false,
      outcome: {
        kind: "NOT_APPLICABLE",
        reason:
          "The page did not reference any stylesheets, scripts, images or fonts that we could sample, so there is nothing here to measure.",
      },
    };
  }

  return { ok: true, sample: { assets: snapshot.samples.assets, sampling } };
}

export interface FetchedAsset {
  readonly asset: AssetObservation;
  readonly http: HttpObservation;
  readonly index: number;
}

/** Assets whose request actually completed; the rest are reachability evidence. */
export function fetchedAssets(assets: readonly AssetObservation[]): readonly FetchedAsset[] {
  const out: FetchedAsset[] = [];
  assets.forEach((asset, index) => {
    const http = asset.http;
    if (http !== null) out.push({ asset, http, index });
  });
  return out;
}

export function assetAnchor(asset: AssetObservation, index: number): Anchor {
  return observationAnchor(asset.id, `/samples/assets/${index}`, asset.url);
}

/** A build-hashed or versioned URL is safe to cache forever; a bare one is not. */
export function looksImmutable(url: string): boolean {
  const lower = url.toLowerCase();
  if (lower.includes("/_next/static/")) return true;
  if (lower.includes("/_nuxt/")) return true;
  if (lower.includes("/_astro/")) return true;
  if (/[.-][0-9a-f]{8,}\.(?:js|mjs|css|woff2?|ttf|otf|png|jpe?g|webp|avif|svg)(?:$|\?)/u.test(lower)) {
    return true;
  }
  return /[?&](?:v|ver|version|rev|hash)=/u.test(lower);
}

/* ------------------------------------------------------------------ *
 * DNS and TLS helpers
 * ------------------------------------------------------------------ */

export interface Indexed<T> {
  readonly observation: T;
  readonly index: number;
}

export function dnsFor(
  snapshot: Readonly<ScanSnapshot>,
  hostname: string,
): Indexed<DnsObservation> | null {
  const wanted = hostname.toLowerCase();
  const index = snapshot.network.dns.findIndex((entry) => entry.hostname.toLowerCase() === wanted);
  const observation = snapshot.network.dns[index];
  if (index === -1 || observation === undefined) return null;
  return { observation, index };
}

export function primaryDns(snapshot: Readonly<ScanSnapshot>): Indexed<DnsObservation> | null {
  const direct = dnsFor(snapshot, snapshot.target.asciiHostname);
  if (direct !== null) return direct;
  const first = snapshot.network.dns[0];
  return first === undefined ? null : { observation: first, index: 0 };
}

export function primaryTls(snapshot: Readonly<ScanSnapshot>): Indexed<TlsObservation> | null {
  const wanted = snapshot.target.asciiHostname.toLowerCase();
  const matchIndex = snapshot.network.tls.findIndex(
    (entry) => entry.hostname.toLowerCase() === wanted,
  );
  const match = snapshot.network.tls[matchIndex];
  if (matchIndex !== -1 && match !== undefined) return { observation: match, index: matchIndex };
  const first = snapshot.network.tls[0];
  return first === undefined ? null : { observation: first, index: 0 };
}

/** Wildcard-aware certificate name match, RFC 6125 style (single leftmost label). */
export function certNameMatches(hostname: string, sanName: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/u, "");
  const name = sanName.toLowerCase().replace(/\.$/u, "");
  if (name === host) return true;
  if (!name.startsWith("*.")) return false;
  const suffix = name.slice(1); // ".example.com"
  if (!host.endsWith(suffix)) return false;
  const left = host.slice(0, host.length - suffix.length);
  return left.length > 0 && !left.includes(".");
}

/**
 * Whole days between two ISO timestamps, floored. Both come from the snapshot —
 * we never read the wall clock, so re-running over the same snapshot is identical.
 */
export function daysBetween(fromIso: string, toIso: string): number | null {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.floor((to - from) / 86_400_000);
}

/** TLS protocol ordering, so "at least 1.2" is a comparison and not a string test. */
export function tlsProtocolRank(protocol: string | null): number | null {
  if (protocol === null) return null;
  const trimmed = protocol.trim();
  const match = /^tls\s*v?\s*(\d)(?:\.(\d))?$/iu.exec(trimmed);
  if (match === null) {
    if (/^ssl/iu.test(trimmed)) return 0;
    return null;
  }
  const major = Number.parseInt(match[1] ?? "", 10);
  const minorRaw = match[2];
  const minor = minorRaw === undefined ? 0 : Number.parseInt(minorRaw, 10);
  if (!Number.isFinite(major)) return null;
  return major * 10 + (Number.isFinite(minor) ? minor : 0);
}

/* ------------------------------------------------------------------ *
 * Deterministic, non-cryptographic fingerprint used for redaction
 * ------------------------------------------------------------------ */

/**
 * FNV-1a over UTF-16 code units. This exists only so two occurrences of the same
 * redacted string can be recognised as the same string; it is NOT a security
 * primitive, and we never store or display the value it was computed from.
 */
export function fingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    hash ^= code & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    hash ^= (code >> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Never emit a candidate credential. Prefix plus fingerprint is enough to act on. */
export function redact(value: string, prefixLength = 8): JsonValue {
  return {
    prefix: `${value.slice(0, prefixLength)}…`,
    length: value.length,
    fingerprint: `fnv1a:${fingerprint(value)}`,
    note: "Redacted. Preflight stores a prefix and a non-cryptographic fingerprint, never the value.",
  };
}
