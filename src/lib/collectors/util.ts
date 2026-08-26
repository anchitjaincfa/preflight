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
  TargetFacts,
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

/**
 * The origin later steps should actually address.
 *
 * `capture_root` records BOTH the origin the user typed and the url the site
 * redirected us to. `target.origin` stays as-typed — it is what the report
 * shows and what `normalizedUrl` was built from — but addressing it again is
 * how `https://example.com/robots.txt` re-walks a redirect chain that
 * `capture_root` already paid for. Every hop costs a request token, which is
 * exactly how a two-request step budget vanishes before robots.txt is read.
 * Once we know where the site really lives, origin-relative resources are
 * fetched from there.
 */
export function effectiveOrigin(target: TargetFacts): string {
  const settled = target.finalUrl === null ? null : originOf(target.finalUrl);
  return settled ?? target.origin;
}

/** Hard cap on how far `sample_assets` may reach outside the target host. */
export const MAX_SUBRESOURCE_HOSTS = 10;

/**
 * Hostnames the pages we have ALREADY collected load subresources from.
 *
 * `allowedHostnames` is a SCOPE control — it stops a redirect walking the scan
 * onto an unrelated site — and it is not, and must never be mistaken for, the
 * SSRF control. Every hostname returned here is still resolved by us,
 * classified against the IANA special-purpose registries, pinned to one
 * verified address and re-validated on every hop. What this function does is
 * narrower: a CDN host that the site itself told us it loads scripts, styles,
 * images and fonts from is in scope for asset sampling, because otherwise asset
 * sampling is broken on every site with a CDN.
 *
 * Deterministic (inventory rank order, then root-document order), deduplicated,
 * and bounded by `cap`. Nothing is derived from anything but the snapshot.
 */
export function subresourceHostnames(
  parts: readonly SnapshotPart[],
  baseHostnames: readonly string[],
  cap: number = MAX_SUBRESOURCE_HOSTS,
): string[] {
  const covered = baseHostnames
    .map((entry) => entry.trim().toLowerCase().replace(/\.$/, ""))
    .filter((entry) => entry !== "");
  const seen = new Set<string>();
  const out: string[] = [];

  const consider = (raw: string | null, base: string | null): void => {
    if (raw === null || out.length >= cap) return;
    const absolute = base === null ? raw : resolveUrl(base, raw);
    if (absolute === null) return;
    let host: string;
    try {
      host = new URL(absolute).hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    } catch {
      return;
    }
    if (host === "" || seen.has(host)) return;
    seen.add(host);
    if (covered.some((entry) => host === entry || host.endsWith(`.${entry}`))) return;
    out.push(host);
  };

  const ordered = [...parts].sort((a, b) => compareStrings(a.stepKey, b.stepKey));
  // The discovery inventory is already absolute and already rank-ordered.
  for (const part of ordered) {
    for (const asset of part.inventory?.assets ?? []) consider(asset.url, null);
  }
  // Fall back to the root document itself, in document order.
  for (const part of ordered) {
    const dom = part.root?.dom ?? null;
    if (dom === null) continue;
    const base = part.root?.http.finalUrl ?? null;
    for (const script of dom.scripts) consider(script.src, base);
    for (const sheet of dom.stylesheets) consider(sheet.href, base);
    for (const image of dom.images) consider(image.src, base);
  }
  return out;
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
 * Step-local view of the scan ledger.
 *
 * IMPORTANT — this class does NOT charge the ledger. It used to, and that was a
 * bug: the SafeFetcher charges the same ledger again inside `fetch()`, once per
 * HOP, so every logical request was billed at least twice and a single redirect
 * on a 2-request step wiped the whole allocation out before the first byte
 * arrived. The ledger reservation in `src/lib/fetcher/core.ts` is the ONE
 * atomic charge, taken before any dialling, and it is the only place that can
 * see redirect hops at all.
 *
 * What is left here is admission control and reporting:
 *   * `reserveRequest` / `reserveBytes` answer "will the ledger still allow a
 *     request of this size, inside this step's slice of STEP_GRAPH?" — a peek,
 *     not a claim. That is sound because a collector issues its fetches
 *     sequentially (one `await` at a time), and because the authoritative
 *     reservation downstream still fails closed if it were ever wrong.
 *   * `used` reports what the ledger ACTUALLY charged this step, redirect hops
 *     included, so `part.budgetUsed` — and therefore `snapshot.budgets` and
 *     `scan_jobs.requests_used` — is the truth rather than a lower bound.
 */
export class StepBudget {
  readonly #ledger: BudgetLedger;
  readonly #specRequests: number;
  readonly #specBytes: number;
  readonly #baseRequests: number;
  readonly #baseBytes: number;
  #exhausted = false;

  constructor(ledger: BudgetLedger, spec: StepBudgetSpec | null) {
    this.#ledger = ledger;
    this.#specRequests = spec === null ? 0 : Math.max(0, Math.floor(spec.requests));
    this.#specBytes = spec === null ? 0 : Math.max(0, Math.floor(spec.decodedBytes));
    this.#baseRequests = ledger.requestsUsed;
    this.#baseBytes = ledger.decodedBytesUsed;
  }

  get exhausted(): boolean {
    return this.#exhausted;
  }

  /** Real consumption charged to this step by the fetcher, hops included. */
  get used(): { readonly requests: number; readonly decodedBytes: number } {
    return {
      requests: Math.max(0, this.#ledger.requestsUsed - this.#baseRequests),
      decodedBytes: Math.max(0, this.#ledger.decodedBytesUsed - this.#baseBytes),
    };
  }

  get requestsRemaining(): number {
    const bySpec = this.#specRequests - this.used.requests;
    const byLedger = this.#ledger.requestsLimit - this.#ledger.requestsUsed;
    return Math.max(0, Math.min(bySpec, byLedger));
  }

  get bytesRemaining(): number {
    const bySpec = this.#specBytes - this.used.decodedBytes;
    const byLedger = this.#ledger.decodedBytesLimit - this.#ledger.decodedBytesUsed;
    return Math.max(0, Math.min(bySpec, byLedger));
  }

  /** True when one more request still fits. The fetcher does the reserving. */
  reserveRequest(): boolean {
    if (this.requestsRemaining <= 0) {
      this.#exhausted = true;
      return false;
    }
    return true;
  }

  /** The ceiling to hand to `SafeFetchRequest.maxDecodedBytes`, or 0. */
  reserveBytes(planned: number): number {
    const grant = Math.max(0, Math.min(Math.floor(planned), this.bytesRemaining));
    if (grant <= 0) {
      this.#exhausted = true;
      return 0;
    }
    return grant;
  }

  /**
   * Kept for call-site symmetry. Settlement happens in the ledger itself: the
   * fetcher releases the unread remainder of every optimistic byte reservation,
   * so there is nothing left here to reconcile.
   */
  settleBytes(granted: number, actual: number): void {
    void granted;
    void actual;
  }
}

/* ------------------------------------------------------------ part outcome */

/**
 * The status a finished collection part should land on.
 *
 * A blocked or errored fetch is EVIDENCE about the site, not a failure of the
 * step: `runCollector` never throws, and a site that refuses us, a robots rule,
 * an exhausted budget or an address we will not dial are all things we OBSERVED
 * and must record. So a part is only `failed` when it produced nothing AND at
 * least one recorded error is retryable — i.e. when running the step again
 * could plausibly yield different evidence. A deterministic refusal is recorded
 * once, the owned capabilities go UNAVAILABLE with the accurate reason, and the
 * step lands `succeeded` instead of burning three attempts on the same answer.
 */
export function partStatusFor(
  produced: boolean,
  errors: readonly CollectionError[],
): PartStatus {
  if (produced) return "succeeded";
  return errors.some((error) => error.retryable) ? "failed" : "succeeded";
}

/** Sum the recorded spend of a set of parts. Pure; used for scan-wide totals. */
export function sumPartBudgets(
  parts: readonly SnapshotPart[],
): { readonly requests: number; readonly decodedBytes: number } {
  let requests = 0;
  let decodedBytes = 0;
  for (const part of parts) {
    requests += Math.max(0, part.budgetUsed.requests);
    decodedBytes += Math.max(0, part.budgetUsed.decodedBytes);
  }
  return { requests, decodedBytes };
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
