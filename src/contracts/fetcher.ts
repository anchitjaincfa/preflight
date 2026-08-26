// src/contracts/fetcher.ts — foundation-owned.
// The ONLY sanctioned way to reach a scan target. COMMANDMENT 12: a target URL must
// never be handed to fetch/undici/axios/an SDK directly, anywhere, for any reason.
import "server-only";

export type FetchPurpose =
  | "root" | "policies" | "discovery" | "pages" | "assets" | "links" | "verification";

export interface SafeFetchRequest {
  readonly url: string;
  readonly method: "GET" | "HEAD";
  readonly purpose: FetchPurpose;
  readonly accept?: string;
  /** Hard ceiling on decoded bytes for THIS request. Always <= the step budget. */
  readonly maxDecodedBytes?: number;
  readonly timeoutMs?: number;
  /** Range GET fallback when a server rejects HEAD. */
  readonly rangeBytes?: number;
}

export type BlockReason =
  | "SCHEME_NOT_ALLOWED"
  | "PORT_NOT_ALLOWED"
  | "CREDENTIALS_IN_URL"
  | "DNS_RESOLUTION_FAILED"
  | "NO_PUBLIC_ADDRESS"
  | "PRIVATE_ADDRESS"
  | "SPECIAL_PURPOSE_ADDRESS"
  | "PINNED_ADDRESS_MISMATCH"
  | "SELF_TARGET"
  | "TOO_MANY_REDIRECTS"
  | "REDIRECT_LOOP"
  | "BUDGET_EXHAUSTED"
  | "ROBOTS_DISALLOWED"
  | "HOST_NOT_ALLOWED";

export type FetchErrorClass =
  | "TIMEOUT" | "CONNECTION_REFUSED" | "TLS_ERROR" | "DNS_ERROR"
  | "RESET" | "PROTOCOL_ERROR" | "BODY_TOO_LARGE" | "DECOMPRESSION_BOMB" | "UNKNOWN";

export interface RedirectHop {
  readonly url: string;
  readonly status: number;
  readonly location: string;
  readonly remoteAddress: string;
}

export interface SafeFetchSuccess {
  readonly outcome: "ok";
  readonly requestedUrl: string;
  readonly finalUrl: string;
  readonly method: "GET" | "HEAD";
  readonly status: number;
  readonly headers: Readonly<Record<string, readonly string[]>>;
  readonly redirects: readonly RedirectHop[];
  readonly remoteAddress: string;
  readonly ipVersion: 4 | 6;
  /** Decoded text body. null for HEAD, non-text, or when only bytes were counted. */
  readonly body: string | null;
  readonly wireBytes: number;
  readonly decodedBytes: number;
  readonly truncated: boolean;
  readonly contentType: string | null;
  readonly timings: {
    readonly dnsMs: number;
    readonly connectMs: number;
    readonly ttfbMs: number;
    readonly totalMs: number;
  };
  readonly tls: {
    readonly protocol: string | null;
    readonly validFrom: string | null;
    readonly validTo: string | null;
    readonly issuer: string | null;
    readonly subjectAltNameMatched: boolean;
    readonly authorized: boolean;
    readonly authorizationError: string | null;
  } | null;
}

export interface SafeFetchBlocked {
  readonly outcome: "blocked";
  readonly requestedUrl: string;
  readonly reason: BlockReason;
  /** Safe to show a user. Must never leak internal addresses. */
  readonly message: string;
}

export interface SafeFetchFailure {
  readonly outcome: "error";
  readonly requestedUrl: string;
  readonly errorClass: FetchErrorClass;
  readonly message: string;
  readonly elapsedMs: number;
}

export type SafeFetchResult = SafeFetchSuccess | SafeFetchBlocked | SafeFetchFailure;

/** Reserve BEFORE dialling. Reservation is atomic; a denied reserve must not dial. */
export interface BudgetLedger {
  reserveRequest(): boolean;
  reserveBytes(bytes: number): boolean;
  readonly requestsUsed: number;
  readonly decodedBytesUsed: number;
  readonly requestsLimit: number;
  readonly decodedBytesLimit: number;
}

export interface SafeFetcher {
  fetch(request: SafeFetchRequest): Promise<SafeFetchResult>;
  /** Resolve + classify without fetching. Used by DNS/TLS collection. */
  resolveHost(hostname: string): Promise<HostResolution>;
  readonly budget: BudgetLedger;
}

export interface HostResolution {
  readonly hostname: string;
  readonly asciiHostname: string;
  readonly allowed: boolean;
  readonly reason: BlockReason | null;
  readonly addresses: readonly {
    readonly address: string;
    readonly family: 4 | 6;
    readonly isPublic: boolean;
    readonly classification: string;
  }[];
  readonly cname: string | null;
  readonly resolveMs: number;
}

export const USER_AGENT =
  "PreflightBot/1.0 (+https://preflight.dev/bot; launch readiness scanner)";

export const ALLOWED_PORTS: readonly number[] = [80, 443];
export const MAX_REDIRECTS = 5;
export const DEFAULT_TIMEOUT_MS = 12_000;
export const CONNECT_TIMEOUT_MS = 5_000;
export const MAX_DECODED_BYTES = 2 * 1024 * 1024;
/** Abort when decoded/wire exceeds this — decompression bomb guard. */
export const MAX_DECOMPRESSION_RATIO = 50;
