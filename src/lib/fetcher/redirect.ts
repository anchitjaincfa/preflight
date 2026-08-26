/**
 * src/lib/fetcher/redirect.ts
 *
 * Redirect handling, done by hand.
 *
 * `maxRedirections` is left at 0 on the dispatcher and every hop is walked
 * here, because a redirect is a fresh SSRF attempt: hop 1 to a public address
 * grants nothing to hop 2. The caller re-runs normalisation, DNS resolution,
 * classification and pinning for every single hop, and the chain below only
 * enforces the counting, the loop detection and the header hygiene.
 *
 * Pure. No I/O.
 */

export const REDIRECT_STATUSES: readonly number[] = [301, 302, 303, 307, 308];

export type RedirectBlockReason = "TOO_MANY_REDIRECTS" | "REDIRECT_LOOP";

export interface RecordedHop {
  readonly url: string;
  readonly status: number;
  readonly location: string;
  readonly remoteAddress: string;
}

export function isRedirectStatus(status: number): boolean {
  return REDIRECT_STATUSES.includes(status);
}

/** Absolute URL for a `Location` value, or null if it is unusable. */
export function resolveLocation(baseUrl: string, location: string): string | null {
  const value = location.trim();
  if (value === "") return null;
  try {
    const resolved = new URL(value, baseUrl);
    resolved.hash = "";
    return resolved.toString();
  } catch {
    return null;
  }
}

export function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

export function isCrossOrigin(from: string, to: string): boolean {
  const a = originOf(from);
  const b = originOf(to);
  // Unparseable means "assume the worst": strip the credentials.
  if (a === null || b === null) return true;
  return a !== b;
}

/**
 * 303 always becomes GET. 301 and 302 historically become GET for anything
 * that is not GET/HEAD; we only ever issue GET and HEAD, so a HEAD stays a
 * HEAD and everything else is a GET.
 */
export function methodForRedirect(status: number, method: "GET" | "HEAD"): "GET" | "HEAD" {
  if (status === 303) return "GET";
  return method;
}

/** Headers that must never survive a hop to a different origin. */
const SENSITIVE_HEADERS: readonly string[] = [
  "authorization",
  "cookie",
  "proxy-authorization",
  "www-authenticate",
];

export function headersForNextHop(
  headers: Readonly<Record<string, string>>,
  from: string,
  to: string,
): Record<string, string> {
  const crossOrigin = isCrossOrigin(from, to);
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (crossOrigin && SENSITIVE_HEADERS.includes(name.toLowerCase())) continue;
    out[name] = value;
  }
  return out;
}

export type AdmitResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: RedirectBlockReason; readonly message: string };

/**
 * Counts hops, remembers where we have been, and holds the chain that ends up
 * in the evidence.
 */
export class RedirectChain {
  readonly maxHops: number;
  readonly #hops: RecordedHop[] = [];
  readonly #visited = new Set<string>();

  constructor(maxHops: number, startUrl: string) {
    this.maxHops = Math.max(0, Math.floor(maxHops));
    this.#visited.add(canonicalise(startUrl));
  }

  get hops(): readonly RecordedHop[] {
    return this.#hops;
  }

  get length(): number {
    return this.#hops.length;
  }

  /**
   * May we follow to `nextUrl`? Checked BEFORE the hop is recorded and before
   * any budget is spent on it.
   */
  admit(nextUrl: string): AdmitResult {
    if (this.#hops.length >= this.maxHops) {
      return {
        ok: false,
        reason: "TOO_MANY_REDIRECTS",
        message: `That address redirects more than ${this.maxHops} times.`,
      };
    }
    if (this.#visited.has(canonicalise(nextUrl))) {
      return {
        ok: false,
        reason: "REDIRECT_LOOP",
        message: "That address redirects in a loop.",
      };
    }
    return { ok: true };
  }

  record(hop: RecordedHop, nextUrl: string): void {
    this.#hops.push(hop);
    this.#visited.add(canonicalise(nextUrl));
  }
}

/**
 * Two URLs are the same stop on the chain when they differ only by fragment or
 * by a default port. Deliberately conservative: a query string difference is a
 * different stop, because a redirect that appends a tracking parameter each
 * time is caught by the hop limit rather than by loop detection.
 */
function canonicalise(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    if (
      (parsed.protocol === "http:" && parsed.port === "80") ||
      (parsed.protocol === "https:" && parsed.port === "443")
    ) {
      parsed.port = "";
    }
    return parsed.toString();
  } catch {
    return url;
  }
}
