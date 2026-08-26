// src/lib/collectors/util.ts
//
// Pure helpers shared by the collection steps. Nothing in this file performs
// outbound I/O: every network call goes through the injected SafeFetcher
// (COMMANDMENT 12). Everything produced here is JSON-serializable.

import { createHash } from "node:crypto";
import { domainToUnicode } from "node:url";

import { EXCERPT_BYTES_LIMIT } from "@/contracts/jobs";
import type { StepKey } from "@/contracts/jobs";
import type {
  BudgetLedger,
  HostResolution,
  SafeFetchResult,
  SafeFetchSuccess,
} from "@/contracts/fetcher";
import type {
  Anchor,
  Capability,
  CapabilityStatus,
  CollectionError,
  DnsObservation,
  Excerpt,
  HeaderBag,
  HttpObservation,
  JsonValue,
  SamplingMetadata,
  TlsObservation,
} from "@/contracts/scanner";
import type {
  CapabilityEntry,
  Clock,
  CollectorContext,
  PartStatus,
  SnapshotPart,
  StepBudgetSpec,
} from "./types";
import { PART_SCHEMA_VERSION } from "./types";

/* ------------------------------------------------------------------ hashing */

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function shortHash(input: string, length = 12): string {
  return sha256Hex(input).slice(0, length);
}

/** Stable, content-derived observation id. Same inputs => same id, always. */
export function observationId(
  prefix: string,
  stepKey: string,
  key: string,
): string {
  return `${prefix}_${shortHash(`${stepKey}|${key}`)}`;
}

/* -------------------------------------------------------------------- text */

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function sanitizeText(value: string): string {
  return value.replace(/\r\n?/g, "\n").replace(CONTROL_CHARS, "");
}

export function collapseWhitespace(value: string): string {
  return sanitizeText(value).replace(/\s+/g, " ").trim();
}

export function wordCount(value: string): number {
  const collapsed = collapseWhitespace(value);
  if (collapsed.length === 0) return 0;
  return collapsed.split(" ").length;
}

function truncateUtf8(value: string, maxBytes: number): string {
  const buf = Buffer.from(value, "utf8");
  if (buf.byteLength <= maxBytes) return value;
  let out = buf.subarray(0, maxBytes).toString("utf8");
  // A split multi-byte sequence decodes to U+FFFD; drop the partial tail.
  while (out.length > 0 && out.charCodeAt(out.length - 1) === 0xfffd) {
    out = out.slice(0, -1);
  }
  return out;
}

/** Bounded, sanitized excerpt. `sourceSha256` hashes the sanitized source. */
export function makeExcerpt(source: string | null): Excerpt | null {
  if (source === null) return null;
  const sanitized = sanitizeText(source);
  const text = truncateUtf8(sanitized, EXCERPT_BYTES_LIMIT);
  return {
    text,
    truncated: text.length !== sanitized.length,
    sourceSha256: sha256Hex(sanitized),
  };
}

export function byteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

/* --------------------------------------------------------------- json value */

/**
 * Coerce arbitrary parsed input into the contracted `JsonValue`. Anything that
 * cannot be represented (functions, symbols, Date, Map, Set, BigInt, NaN,
 * Infinity, cycles) becomes `null` - never `undefined`.
 */
export function toJsonValue(
  input: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet<object>(),
): JsonValue {
  if (depth > 24) return null;
  if (input === null) return null;
  const t = typeof input;
  if (t === "boolean" || t === "string") return input as boolean | string;
  if (t === "number") {
    return Number.isFinite(input as number) ? (input as number) : null;
  }
  if (t !== "object") return null;
  const obj = input as object;
  if (seen.has(obj)) return null;
  seen.add(obj);
  if (Array.isArray(input)) {
    const out: JsonValue[] = [];
    for (const item of input) out.push(toJsonValue(item, depth + 1, seen));
    return out;
  }
  const proto: unknown = Object.getPrototypeOf(obj);
  if (proto !== Object.prototype && proto !== null) return null;
  const record: Record<string, JsonValue> = {};
  for (const key of Object.keys(obj as Record<string, unknown>).sort()) {
    const value = (obj as Record<string, unknown>)[key];
    if (value === undefined) continue;
    record[key] = toJsonValue(value, depth + 1, seen);
  }
  return record;
}

/**
 * Deterministic JSON: object keys sorted, `undefined` dropped, non-finite
 * numbers rejected. Two structurally identical values always stringify to the
 * same bytes, which is what makes snapshot hashing meaningful.
 */
export function canonicalJson(value: unknown): string {
  return stringify(value);
}

function stringify(value: unknown): string {
  if (value === null || value === undefined) return "null";
  const t = typeof value;
  if (t === "boolean") return value === true ? "true" : "false";
  if (t === "number") {
    const n = value as number;
    return Number.isFinite(n) ? JSON.stringify(n) : "null";
  }
  if (t === "string") return JSON.stringify(value as string);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stringify(item)).join(",")}]`;
  }
  if (t === "object") {
    const obj = value as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of Object.keys(obj).sort()) {
      const child = obj[key];
      if (child === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${stringify(child)}`);
    }
    return `{${parts.join(",")}}`;
  }
  return "null";
}

export function canonicalHash(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

/* --------------------------------------------------------------------- urls */

export interface NormalizedTarget {
  readonly normalizedUrl: string;
  readonly origin: string;
  readonly asciiHostname: string;
  readonly unicodeHostname: string;
}

export type NormalizeResult =
  | { readonly ok: true; readonly value: NormalizedTarget }
  | { readonly ok: false; readonly reason: string };

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/**
 * WHATWG normalization with an https:// default. Returns strings only - a
 * `URL` instance must never reach a snapshot part.
 */
export function normalizeTarget(raw: string): NormalizeResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: false, reason: "empty url" };
  const withScheme = SCHEME_RE.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, reason: "url could not be parsed" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: `scheme ${url.protocol} is not allowed` };
  }
  if (url.username !== "" || url.password !== "") {
    return { ok: false, reason: "credentials in url are not allowed" };
  }
  if (url.hostname === "") return { ok: false, reason: "url has no hostname" };
  url.hash = "";
  if (url.pathname === "") url.pathname = "/";
  const ascii = url.hostname;
  let unicode = ascii;
  try {
    unicode = domainToUnicode(ascii) || ascii;
  } catch {
    unicode = ascii;
  }
  return {
    ok: true,
    value: {
      normalizedUrl: url.toString(),
      origin: url.origin,
      asciiHostname: ascii,
      unicodeHostname: unicode,
    },
  };
}

/** Resolve `href` against `base`, dropping the fragment. Null when unusable. */
export function resolveUrl(base: string, href: string): string | null {
  const trimmed = href.trim();
  if (trimmed.length === 0) return null;
  try {
    const url = new URL(trimmed, base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

export function isSameOrigin(url: string, origin: string): boolean {
  return originOf(url) === origin;
}

/** Origin-relative absolute URL, e.g. https://x.test/robots.txt */
export function originUrl(origin: string, path: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

/* ------------------------------------------------------------------ headers */

export function normalizeHeaders(
  headers: Readonly<Record<string, readonly string[]>>,
): HeaderBag {
  const out: Record<string, string[]> = {};
  for (const key of Object.keys(headers).sort()) {
    const lower = key.toLowerCase();
    const values = headers[key] ?? [];
    const bucket = out[lower];
    if (bucket) bucket.push(...values);
    else out[lower] = [...values];
  }
  return out;
}

export function headerValue(bag: HeaderBag, name: string): string | null {
  const values = bag[name.toLowerCase()];
  if (!values || values.length === 0) return null;
  return values[0] ?? null;
}

export function isHtmlContentType(contentType: string | null): boolean {
  if (contentType === null) return false;
  const base = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return base === "text/html" || base === "application/xhtml+xml";
}

/* ------------------------------------------------------------- observations */

export function toHttpObservation(params: {
  readonly id: string;
  readonly requestedUrl: string;
  readonly result: SafeFetchSuccess;
  readonly observedAt: string;
}): HttpObservation {
  const { id, requestedUrl, result, observedAt } = params;
  const headers = normalizeHeaders(result.headers);
  const hops = result.redirects;
  const redirects = hops.map((hop, index) => {
    const next = hops[index + 1];
    const to = next?.url ?? resolveUrl(hop.url, hop.location) ?? result.finalUrl;
    return { from: hop.url, status: hop.status, location: hop.location, to };
  });
  return {
    id,
    requestedUrl,
    finalUrl: result.finalUrl,
    method: result.method,
    status: result.status,
    headers,
    remoteAddress: result.remoteAddress,
    contentType: result.contentType,
    contentEncoding: headerValue(headers, "content-encoding"),
    wireBytes: result.wireBytes,
    decodedBytes: result.decodedBytes,
    bodySha256: sha256Hex(result.body ?? ""),
    truncated: result.truncated,
    redirects,
    timingMs: {
      dns: result.timings.dnsMs,
      connect: result.timings.connectMs,
      // SafeFetchSuccess.timings exposes no separate TLS handshake figure.
      tls: null,
      ttfb: result.timings.ttfbMs,
      total: result.timings.totalMs,
    },
    observedAt,
  };
}

export function toDnsObservation(params: {
  readonly id: string;
  readonly resolution: HostResolution;
  readonly observedAt: string;
}): DnsObservation {
  const { id, resolution, observedAt } = params;
  return {
    id,
    hostname: resolution.asciiHostname || resolution.hostname,
    answers: resolution.addresses.map((a) => ({
      address: a.address,
      family: a.family,
      allowed: a.isPublic,
      classification: a.classification,
    })),
    allAnswersAllowed:
      resolution.allowed &&
      resolution.addresses.length > 0 &&
      resolution.addresses.every((a) => a.isPublic),
    durationMs: resolution.resolveMs,
    observedAt,
  };
}

/**
 * TLS facts observable through the SafeFetcher. `cipher`, `alpn`, `subject`,
 * `sanNames` and `fingerprint256` are not exposed by `SafeFetchSuccess.tls`, so
 * they stay null/empty rather than being guessed. A SAN mismatch is surfaced
 * through `authorizationError`, the only contracted sink for it.
 */
export function toTlsObservation(params: {
  readonly id: string;
  readonly hostname: string;
  readonly result: SafeFetchSuccess;
}): TlsObservation | null {
  const { id, hostname, result } = params;
  const tls = result.tls;
  if (tls === null) return null;
  const authorizationError =
    tls.authorizationError ??
    (tls.subjectAltNameMatched ? null : "SUBJECT_ALT_NAME_MISMATCH");
  return {
    id,
    hostname,
    address: result.remoteAddress,
    authorized: tls.authorized,
    authorizationError,
    protocol: tls.protocol,
    cipher: null,
    alpn: null,
    subject: null,
    issuer: tls.issuer,
    validFrom: tls.validFrom,
    validTo: tls.validTo,
    sanNames: [],
    fingerprint256: null,
  };
}

/* ------------------------------------------------------------------- errors */

export function collectionError(params: {
  readonly stepKey: StepKey;
  readonly capability: Capability;
  readonly cls: CollectionError["class"];
  readonly safeMessage: string;
  readonly url: string | null;
  readonly retryable: boolean;
}): CollectionError {
  const { stepKey, capability, cls, safeMessage, url, retryable } = params;
  return {
    id: observationId(
      "err",
      stepKey,
      `${capability}|${cls}|${url ?? ""}|${safeMessage}`,
    ),
    stepKey,
    capability,
    class: cls,
    safeMessage,
    url,
    retryable,
  };
}

/** Map a non-success SafeFetchResult onto a CollectionError class. */
export function classifyFetchFailure(
  result: SafeFetchResult,
): CollectionError["class"] {
  if (result.outcome === "blocked") {
    switch (result.reason) {
      case "SCHEME_NOT_ALLOWED":
      case "PORT_NOT_ALLOWED":
      case "CREDENTIALS_IN_URL":
        return "VALIDATION";
      case "DNS_RESOLUTION_FAILED":
        return "DNS";
      case "BUDGET_EXHAUSTED":
        return "INTERNAL";
      default:
        return "SSRF_DENIED";
    }
  }
  if (result.outcome === "error") {
    switch (result.errorClass) {
      case "TIMEOUT":
        return "TOTAL_TIMEOUT";
      case "DNS_ERROR":
        return "DNS";
      case "BODY_TOO_LARGE":
        return "BODY_LIMIT";
      case "DECOMPRESSION_BOMB":
        return "DECOMPRESSION_LIMIT";
      case "CONNECTION_REFUSED":
      case "RESET":
      case "TLS_ERROR":
      case "PROTOCOL_ERROR":
        return "HTTP";
      default:
        return "INTERNAL";
    }
  }
  return "INTERNAL";
}

export function fetchFailureMessage(result: SafeFetchResult): string {
  if (result.outcome === "blocked") return `blocked: ${result.reason}`;
  if (result.outcome === "error") return `fetch error: ${result.errorClass}`;
  return "unexpected result";
}

/** Reason a capability is unavailable, derived from a failed fetch. */
export function fetchUnavailableReason(
  result: SafeFetchResult,
): Extract<CapabilityStatus, { state: "UNAVAILABLE" }>["reason"] {
  if (result.outcome === "error" && result.errorClass === "TIMEOUT") {
    return "TIMEOUT";
  }
  if (result.outcome === "blocked" && result.reason === "BUDGET_EXHAUSTED") {
    return "BUDGET_EXHAUSTED";
  }
  return "FETCH_FAILED";
}

/* ---------------------------------------------------------------- anchoring */

export function anchor(params: {
  readonly observationId: string;
  readonly jsonPointer: string;
  readonly locator: string | null;
  readonly excerpt: Excerpt | null;
}): Anchor {
  return {
    observationId: params.observationId,
    jsonPointer: params.jsonPointer,
    locator: params.locator,
    excerpt: params.excerpt,
  };
}

/** RFC 6901 escaping for a single reference token. */
export function pointerToken(token: string): string {
  return token.replace(/~/g, "~0").replace(/\//g, "~1");
}

/* ------------------------------------------------------------- determinism */

/** Stable rank for `(seed, key)`. Never uses Math.random or the clock. */
export function deterministicRank(seed: string, key: string): string {
  return sha256Hex(`${seed} ${key}`);
}

export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortByDeterministicRank<T>(
  seed: string,
  items: readonly T[],
  keyFn: (item: T) => string,
): T[] {
  return items
    .map((item) => {
      const key = keyFn(item);
      return { item, key, rank: deterministicRank(seed, key) };
    })
    .sort((a, b) =>
      a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : compareStrings(a.key, b.key),
    )
    .map((entry) => entry.item);
}

/** Deterministic, seeded, definitely-nonexistent path for the 404 probe. */
export function nonexistentProbePath(seed: string): string {
  return `/preflight-404-probe-${shortHash(`404|${seed}`, 16)}`;
}

/* ------------------------------------------------------------------ budgets */

/**
 * Step-local view of the global ledger. Reservation happens BEFORE dialling
 * (`SafeFetchRequest.maxDecodedBytes` is a hard ceiling, so a reservation can
 * only ever over-count). `settleBytes` returns the unused remainder as local
 * credit which the next reservation spends first - the ledger is never
 * double-charged and never permanently over-charged.
 */
export class StepBudget {
  readonly #ledger: BudgetLedger;
  #requestsRemaining: number;
  #bytesRemaining: number;
  #credit = 0;
  #requestsUsed = 0;
  #bytesUsed = 0;
  #exhausted = false;

  constructor(ledger: BudgetLedger, spec: StepBudgetSpec | null) {
    this.#ledger = ledger;
    this.#requestsRemaining = spec === null ? 0 : spec.requests;
    this.#bytesRemaining = spec === null ? 0 : spec.decodedBytes;
  }

  get exhausted(): boolean {
    return this.#exhausted;
  }

  get requestsRemaining(): number {
    return this.#requestsRemaining;
  }

  get bytesRemaining(): number {
    return this.#bytesRemaining;
  }

  get used(): { readonly requests: number; readonly decodedBytes: number } {
    return { requests: this.#requestsUsed, decodedBytes: this.#bytesUsed };
  }

  reserveRequest(): boolean {
    if (this.#requestsRemaining <= 0) {
      this.#exhausted = true;
      return false;
    }
    if (!this.#ledger.reserveRequest()) {
      this.#exhausted = true;
      return false;
    }
    this.#requestsRemaining -= 1;
    this.#requestsUsed += 1;
    return true;
  }

  /** Returns the granted ceiling in bytes, or 0 when nothing was reserved. */
  reserveBytes(planned: number): number {
    const want = Math.max(0, Math.min(planned, this.#bytesRemaining));
    if (want <= 0) {
      this.#exhausted = true;
      return 0;
    }
    const fromCredit = Math.min(this.#credit, want);
    const need = want - fromCredit;
    if (need > 0 && !this.#ledger.reserveBytes(need)) {
      this.#exhausted = true;
      return 0;
    }
    this.#credit -= fromCredit;
    this.#bytesRemaining -= want;
    return want;
  }

  /** Record actual consumption and hand back the unused reservation. */
  settleBytes(granted: number, actual: number): void {
    const used = Math.max(0, Math.min(actual, granted));
    this.#bytesUsed += used;
    const unused = granted - used;
    if (unused > 0) {
      this.#credit += unused;
      this.#bytesRemaining += unused;
    }
  }
}

/* ----------------------------------------------------------------- deadline */

export const MIN_REQUEST_SLICE_MS = 1_200;

export function remainingMs(ctx: CollectorContext): number {
  return ctx.deadlineAtMs - ctx.clock.nowMs();
}

export function hasTimeForRequest(ctx: CollectorContext): boolean {
  return remainingMs(ctx) >= MIN_REQUEST_SLICE_MS;
}

/** Per-request timeout that always lands inside the step deadline. */
export function requestTimeoutMs(
  ctx: CollectorContext,
  ceiling: number,
): number {
  const slack = remainingMs(ctx) - 400;
  return Math.max(1_000, Math.min(ceiling, slack));
}

/* -------------------------------------------------------------- part making */

export const systemClock: Clock = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

export function capabilityEntries(
  entries: readonly (readonly [Capability, CapabilityStatus])[],
): CapabilityEntry[] {
  return entries
    .map(([capability, status]) => ({ capability, status }))
    .sort((a, b) => compareStrings(a.capability, b.capability));
}

export interface PartDraft {
  readonly stepKey: StepKey;
  readonly status: PartStatus;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly capabilities?: readonly CapabilityEntry[];
  readonly target?: SnapshotPart["target"];
  readonly dns?: SnapshotPart["dns"];
  readonly tls?: SnapshotPart["tls"];
  readonly root?: SnapshotPart["root"];
  readonly resources?: SnapshotPart["resources"];
  readonly pages?: SnapshotPart["pages"];
  readonly assets?: SnapshotPart["assets"];
  readonly links?: SnapshotPart["links"];
  readonly trust404?: SnapshotPart["trust404"];
  readonly psi?: SnapshotPart["psi"];
  readonly llm?: SnapshotPart["llm"];
  readonly sampling?: readonly SamplingMetadata[];
  readonly errors?: readonly CollectionError[];
  readonly budgetUsed?: SnapshotPart["budgetUsed"];
  readonly inventory?: SnapshotPart["inventory"];
  readonly notes?: readonly string[];
  readonly partTruncated?: boolean;
}

export function makePart(draft: PartDraft): SnapshotPart {
  return {
    schemaVersion: PART_SCHEMA_VERSION,
    stepKey: draft.stepKey,
    status: draft.status,
    startedAt: draft.startedAt,
    finishedAt: draft.finishedAt,
    capabilities: draft.capabilities ?? [],
    target: draft.target ?? null,
    dns: draft.dns ?? [],
    tls: draft.tls ?? [],
    root: draft.root ?? null,
    resources: draft.resources ?? [],
    pages: draft.pages ?? [],
    assets: draft.assets ?? [],
    links: draft.links ?? [],
    trust404: draft.trust404 ?? null,
    psi: draft.psi ?? null,
    llm: draft.llm ?? null,
    sampling: draft.sampling ?? [],
    errors: draft.errors ?? [],
    budgetUsed: draft.budgetUsed ?? { requests: 0, decodedBytes: 0 },
    inventory: draft.inventory ?? null,
    notes: draft.notes ?? [],
    partTruncated: draft.partTruncated ?? false,
  };
}

/* --------------------------------------------------------- prior-part reads */

export function findPart(
  prior: readonly SnapshotPart[],
  stepKey: StepKey,
): SnapshotPart | null {
  for (const part of prior) if (part.stepKey === stepKey) return part;
  return null;
}

export function priorTarget(
  prior: readonly SnapshotPart[],
): SnapshotPart["target"] {
  return findPart(prior, "capture_root")?.target ?? null;
}

export function priorInventory(
  prior: readonly SnapshotPart[],
): SnapshotPart["inventory"] {
  return findPart(prior, "fetch_discovery")?.inventory ?? null;
}

export function priorRoot(
  prior: readonly SnapshotPart[],
): SnapshotPart["root"] {
  return findPart(prior, "capture_root")?.root ?? null;
}

/** Latest known status for a capability across the parts we already have. */
export function priorCapability(
  prior: readonly SnapshotPart[],
  capability: Capability,
): CapabilityStatus | null {
  let found: CapabilityStatus | null = null;
  for (const part of prior) {
    for (const entry of part.capabilities) {
      if (entry.capability === capability) found = entry.status;
    }
  }
  return found;
}
