/**
 * src/lib/fetcher/transport.ts
 *
 * The seam between "decide whether this request is allowed" (core.ts, pure,
 * heavily tested) and "actually open a socket" (agent.ts, undici).
 *
 * Types only - no imports with side effects - so tests can supply a fake
 * transport and exercise every SSRF decision without a network stack, and so
 * `core.ts` can never accidentally reach the network on its own.
 */
import type { FetchErrorClass } from "@/contracts/fetcher";

export interface PinnedAddress {
  /** The exact address we will connect to. Nothing else may be dialled. */
  readonly address: string;
  readonly family: 4 | 6;
  readonly classification: string;
}

export interface TransportRequest {
  /** Full URL, unmodified. The Host header and SNI derive from this. */
  readonly url: string;
  readonly method: "GET" | "HEAD";
  readonly headers: Readonly<Record<string, string>>;
  /** Hostname as written in the URL (no brackets). Used for TLS servername. */
  readonly hostname: string;
  readonly port: number;
  readonly protocol: "http:" | "https:";
  /** The validated address. `agent.ts` connects here and nowhere else. */
  readonly pinned: PinnedAddress;
  readonly connectTimeoutMs: number;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export interface TlsObservation {
  readonly protocol: string | null;
  readonly validFrom: string | null;
  readonly validTo: string | null;
  readonly issuer: string | null;
  readonly subjectAltNameMatched: boolean;
  readonly authorized: boolean;
  readonly authorizationError: string | null;
}

export interface TransportResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly body: AsyncIterable<Uint8Array>;
  /** Observed peer address. Core verifies it against `pinned.address`. */
  readonly remoteAddress: string;
  readonly tls: TlsObservation | null;
  readonly connectMs: number;
  readonly ttfbMs: number;
  /**
   * Drain-and-release. MUST destroy the per-request dispatcher: a leaked
   * dispatcher is a leaked connection pool, and a pool that outlives its DNS
   * pin is a rebinding window.
   */
  dispose(): Promise<void>;
}

export type Transport = (request: TransportRequest) => Promise<TransportResponse>;

/**
 * Thrown from inside the connector when the socket did not land on the address
 * we pinned. It is a security event, not a network error, so it is a distinct
 * class: core turns it into a `PINNED_ADDRESS_MISMATCH` block rather than a
 * retryable failure.
 */
export class PinnedAddressMismatchError extends Error {
  constructor() {
    super("Connected socket did not match the pinned address");
    this.name = "PinnedAddressMismatchError";
  }
}

/** True if `error`, or anything it wraps, is a pinned-address mismatch. */
export function isPinnedAddressMismatch(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current !== undefined && current !== null; depth += 1) {
    if (current instanceof PinnedAddressMismatchError) return true;
    if (typeof current === "object" && (current as { name?: unknown }).name === "PinnedAddressMismatchError") {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** Thrown by a transport so core can classify without string-matching. */
export class TransportFailure extends Error {
  readonly errorClass: FetchErrorClass;

  constructor(errorClass: FetchErrorClass, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "TransportFailure";
    this.errorClass = errorClass;
  }
}
