/**
 * src/lib/fetcher/core.ts
 *
 * The decision engine. Every SSRF rule lives here, and everything it needs
 * from the outside world - DNS, sockets, the clock, the budget - arrives as a
 * constructor argument.
 *
 * That is deliberate. `index.ts` is the only module that binds this to undici
 * and `node:dns`, which means the entire test suite drives the real decision
 * code with fakes and never opens a socket. It also means this module cannot
 * reach the network even by accident: it has no way to.
 *
 * Order of operations for every hop, including redirects:
 *
 *   1. normalise + scheme/port/credentials/self/host gate   (no I/O yet)
 *   2. robots.txt                                            (no I/O yet)
 *   3. budget: bytes available? request token reserved?      (no I/O yet)
 *   4. resolve DNS ourselves, classify EVERY address, pin one
 *   5. dial the pinned address, verify the peer is that address
 *   6. redirect? tear down, go to 1. Otherwise read a bounded body.
 */
import type {
  BlockReason,
  FetchErrorClass,
  HostResolution,
  RedirectHop,
  SafeFetchBlocked,
  SafeFetchFailure,
  SafeFetchRequest,
  SafeFetchResult,
  SafeFetchSuccess,
  SafeFetcher,
} from "@/contracts/fetcher";
import { classifyAddress, sameAddress, type AddressClassification } from "./classify";
import { normalizeTarget, type NormalizedTarget } from "./normalize";
import { isAllowed, type RobotsRules } from "./robots";
import { readBody } from "./body";
import {
  RedirectChain,
  headersForNextHop,
  isRedirectStatus,
  methodForRedirect,
  resolveLocation,
} from "./redirect";
import type { BudgetLedgerLike } from "./budget";
import {
  TransportFailure,
  isPinnedAddressMismatch,
  type PinnedAddress,
  type Transport,
} from "./transport";

/** The frozen contract constants, injected so this module stays pure. */
export interface FetcherLimits {
  readonly allowedPorts: readonly number[];
  readonly maxRedirects: number;
  readonly defaultTimeoutMs: number;
  readonly connectTimeoutMs: number;
  readonly maxDecodedBytes: number;
  readonly maxDecompressionRatio: number;
  readonly userAgent: string;
}

export interface DnsResolver {
  resolve4(hostname: string): Promise<readonly string[]>;
  resolve6(hostname: string): Promise<readonly string[]>;
  resolveCname(hostname: string): Promise<readonly string[]>;
}

export interface RobotsPolicy {
  readonly rules: RobotsRules | null;
  /** When false we still parse robots for evidence, we just do not enforce. */
  readonly enforce: boolean;
}

export interface FetcherCoreOptions {
  readonly limits: FetcherLimits;
  readonly resolver: DnsResolver;
  readonly transport: Transport;
  readonly budget: BudgetLedgerLike;
  readonly selfHostnames?: readonly string[];
  readonly allowedHostnames?: readonly string[] | null;
  readonly robots?: RobotsPolicy;
  readonly clock?: () => number;
  readonly extraHeaders?: Readonly<Record<string, string>>;
  /** Test seam only: skip the real-clock timeout timer. */
  readonly timers?: boolean;
}

const DEFAULT_ACCEPT: Readonly<Record<string, string>> = {
  root: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  policies: "text/plain,text/html;q=0.8,*/*;q=0.5",
  discovery: "application/xml,text/xml,application/json,text/plain;q=0.8,*/*;q=0.5",
  pages: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  assets: "*/*",
  links: "text/html,*/*;q=0.8",
  verification: "*/*",
};

export function createFetcherCore(options: FetcherCoreOptions): SafeFetcher {
  const {
    limits,
    resolver,
    transport,
    budget,
    selfHostnames = [],
    allowedHostnames = null,
    robots,
    clock = () => Date.now(),
    extraHeaders = {},
  } = options;

  /* ---------------------------------------------------------------------
   * DNS resolution + classification
   * ------------------------------------------------------------------ */

  async function resolveHost(hostname: string): Promise<HostResolution> {
    const started = clock();

    // An address literal never touches the resolver.
    const literal = classifyAddress(hostname);
    if (literal.family !== null) {
      return {
        hostname,
        asciiHostname: literal.address,
        allowed: literal.isPublic,
        reason: literal.isPublic ? null : (literal.blockReason as BlockReason),
        addresses: [
          {
            address: literal.address,
            family: literal.family,
            isPublic: literal.isPublic,
            classification: literal.classification,
          },
        ],
        cname: null,
        resolveMs: clock() - started,
      };
    }

    // `resolve4`/`resolve6`, never `lookup`. `lookup` consults the OS, which
    // means /etc/hosts, mDNS, NIS and whatever else the host is configured to
    // trust - none of which we can classify, and all of which can point at
    // localhost.
    const [v4, v6, cnames] = await Promise.all([
      settle(() => resolver.resolve4(hostname)),
      settle(() => resolver.resolve6(hostname)),
      settle(() => resolver.resolveCname(hostname)),
    ]);

    const raw = [...v4, ...v6];
    const addresses = raw.map((address) => {
      const classification = classifyAddress(address);
      return {
        address: classification.address,
        family: (classification.family ?? 4) as 4 | 6,
        isPublic: classification.isPublic,
        classification: classification.classification,
        detail: classification,
      };
    });

    const resolveMs = clock() - started;
    const cname = cnames[0] ?? null;
    const contractAddresses = addresses.map((entry) => ({
      address: entry.address,
      family: entry.family,
      isPublic: entry.isPublic,
      classification: entry.classification,
    }));

    if (addresses.length === 0) {
      return {
        hostname,
        asciiHostname: hostname,
        allowed: false,
        reason: "DNS_RESOLUTION_FAILED",
        addresses: contractAddresses,
        cname,
        resolveMs,
      };
    }

    // Fail closed on mixed answers. A name that resolves to one public and one
    // private address is either misconfigured or is a rebinding attempt, and we
    // cannot tell which. Refusing the whole host is the only answer that is
    // still correct if the resolver reorders its answers next time.
    const offending = addresses.find((entry) => !entry.isPublic);
    if (offending !== undefined) {
      return {
        hostname,
        asciiHostname: hostname,
        allowed: false,
        reason: (offending.detail.blockReason ?? "NO_PUBLIC_ADDRESS") as BlockReason,
        addresses: contractAddresses,
        cname,
        resolveMs,
      };
    }

    return {
      hostname,
      asciiHostname: hostname,
      allowed: true,
      reason: null,
      addresses: contractAddresses,
      cname,
      resolveMs,
    };
  }

  /* ---------------------------------------------------------------------
   * One hop
   * ------------------------------------------------------------------ */

  interface HopOutcome {
    readonly kind: "response" | "blocked" | "error";
    readonly blocked?: SafeFetchBlocked;
    readonly failure?: { readonly errorClass: FetchErrorClass; readonly message: string };
    readonly success?: SafeFetchSuccess;
    readonly redirect?: { readonly nextUrl: string; readonly hop: RedirectHop; readonly method: "GET" | "HEAD" };
  }

  async function fetchImpl(request: SafeFetchRequest): Promise<SafeFetchResult> {
    const requestedUrl = request.url;
    const startedAt = clock();
    const timeoutMs = clampTimeout(request.timeoutMs ?? limits.defaultTimeoutMs);

    let currentUrl = requestedUrl;
    let method: "GET" | "HEAD" = request.method;
    let headers = baseHeaders(request);
    const chain = new RedirectChain(limits.maxRedirects, requestedUrl);

    // A hostile chain must not be able to outlive the caller's deadline by
    // spending it one hop at a time.
    const deadline = startedAt + timeoutMs;

    for (;;) {
      const remainingMs = Math.max(1, deadline - clock());
      const hop = await performHop({
        requestedUrl,
        url: currentUrl,
        method,
        headers,
        request,
        timeoutMs: remainingMs,
        chain,
        startedAt,
      });

      if (hop.kind === "blocked") {
        return hop.blocked ?? blocked(requestedUrl, "HOST_NOT_ALLOWED", "We could not fetch that address.");
      }
      if (hop.kind === "error") {
        return {
          outcome: "error",
          requestedUrl,
          errorClass: hop.failure?.errorClass ?? "UNKNOWN",
          message: hop.failure?.message ?? "The request failed.",
          elapsedMs: clock() - startedAt,
        } satisfies SafeFetchFailure;
      }
      if (hop.redirect === undefined) {
        return hop.success ?? blocked(requestedUrl, "HOST_NOT_ALLOWED", "We could not fetch that address.");
      }

      const admit = chain.admit(hop.redirect.nextUrl);
      if (!admit.ok) {
        return blocked(requestedUrl, admit.reason, admit.message);
      }
      chain.record(hop.redirect.hop, hop.redirect.nextUrl);
      headers = headersForNextHop(headers, currentUrl, hop.redirect.nextUrl);
      method = hop.redirect.method;
      currentUrl = hop.redirect.nextUrl;
    }
  }

  interface HopInput {
    readonly requestedUrl: string;
    readonly url: string;
    readonly method: "GET" | "HEAD";
    readonly headers: Readonly<Record<string, string>>;
    readonly request: SafeFetchRequest;
    readonly timeoutMs: number;
    readonly chain: RedirectChain;
    readonly startedAt: number;
  }

  async function performHop(input: HopInput): Promise<HopOutcome> {
    const { requestedUrl, request } = input;

    // 1. Normalisation gate. Cheap, and it rejects most attacks outright.
    const normalized = normalizeTarget(input.url, {
      allowedPorts: limits.allowedPorts,
      selfHostnames,
      allowedHostnames,
    });
    if (!normalized.ok) {
      return { kind: "blocked", blocked: blocked(requestedUrl, normalized.reason, normalized.message) };
    }
    const target = normalized.target;

    // 2. robots.txt. The user's own root URL is exempt: they asked us to look
    //    at it, and a site cannot use robots.txt to hide from its own owner.
    //    Everything we discover ourselves is subject to it.
    if (
      robots !== undefined &&
      robots.enforce &&
      request.purpose !== "root" &&
      !isAllowed(robots.rules, target.pathWithQuery, limits.userAgent)
    ) {
      return {
        kind: "blocked",
        blocked: blocked(
          requestedUrl,
          "ROBOTS_DISALLOWED",
          "The site's robots.txt asks crawlers not to fetch that path, so we did not.",
        ),
      };
    }

    // 3. Budget. Bytes first (a request we cannot read is a request we should
    //    not make), then the request token - reserved BEFORE any dialling.
    const perRequestCap = Math.max(
      0,
      Math.min(request.maxDecodedBytes ?? limits.maxDecodedBytes, limits.maxDecodedBytes),
    );
    const byteAllowance = Math.max(
      0,
      Math.min(perRequestCap, budget.decodedBytesLimit - budget.decodedBytesUsed),
    );
    // A caller that asked for NO body — every HEAD probe passes
    // `maxDecodedBytes: 0` — reads nothing and therefore costs no bytes.
    // Refusing it for want of byte budget refused a request that spends none,
    // which turned every HEAD in the scan into a BUDGET_EXHAUSTED block. Only
    // refuse when bytes were actually wanted and there are none left.
    if (perRequestCap > 0 && byteAllowance <= 0) {
      return { kind: "blocked", blocked: blocked(requestedUrl, "BUDGET_EXHAUSTED", BUDGET_MESSAGE) };
    }
    if (!budget.reserveRequest()) {
      return { kind: "blocked", blocked: blocked(requestedUrl, "BUDGET_EXHAUSTED", BUDGET_MESSAGE) };
    }
    let dialled = false;

    try {
      // 4. Resolve and pin. Redirect hops run this again from scratch, so a
      //    public hop 1 grants exactly nothing to hop 2.
      const pinResult = await pinAddress(target);
      if (pinResult.kind === "blocked") {
        return { kind: "blocked", blocked: blocked(requestedUrl, pinResult.reason, pinResult.message) };
      }
      const pinned = pinResult.pinned;
      const dnsMs = pinResult.resolveMs;

      if (!budget.reserveBytes(byteAllowance)) {
        return { kind: "blocked", blocked: blocked(requestedUrl, "BUDGET_EXHAUSTED", BUDGET_MESSAGE) };
      }

      const controller = new AbortController();
      const timer =
        options.timers === false
          ? null
          : setTimeout(() => controller.abort(), input.timeoutMs);
      if (timer !== null && typeof timer.unref === "function") timer.unref();

      dialled = true;
      let response;
      try {
        response = await transport({
          url: target.url,
          method: input.method,
          headers: input.headers,
          hostname: target.hostname,
          port: target.port,
          protocol: target.protocol,
          pinned,
          connectTimeoutMs: limits.connectTimeoutMs,
          timeoutMs: input.timeoutMs,
          signal: controller.signal,
        });
      } catch (error) {
        releaseBytes(byteAllowance);
        // The connector refused the socket because the peer was not the
        // address we pinned. That is a block, not a network hiccup.
        if (isPinnedAddressMismatch(error)) {
          return {
            kind: "blocked",
            blocked: blocked(
              requestedUrl,
              "PINNED_ADDRESS_MISMATCH",
              "The connection did not land on the address we verified, so we closed it.",
            ),
          };
        }
        return { kind: "error", failure: classifyTransportError(error) };
      } finally {
        if (timer !== null) clearTimeout(timer);
      }

      // 5. The peer must be the address we pinned. undici also checks this in
      //    the connector, but a dispatcher that reused a pooled socket, or a
      //    fallback path, would not - so we verify again with the response in
      //    hand and destroy everything if it does not line up.
      if (!sameAddress(response.remoteAddress, pinned.address)) {
        await safeDispose(response);
        releaseBytes(byteAllowance);
        return {
          kind: "blocked",
          blocked: blocked(
            requestedUrl,
            "PINNED_ADDRESS_MISMATCH",
            "The connection did not land on the address we verified, so we closed it.",
          ),
        };
      }

      const headers = normalizeHeaders(response.headers);
      const contentType = firstHeader(headers, "content-type");

      // 6a. Redirect: never read the body, never keep the connection. This
      //     applies to HEAD too - a HEAD that redirects into a private network
      //     is the same attack with a smaller response.
      if (isRedirectStatus(response.status)) {
        return await handleRedirect(input, response, headers, pinned, byteAllowance);
      }

      // 6b. Terminal response: read a bounded body.
      const bodyResult =
        input.method === "HEAD"
          ? {
              ok: true as const,
              errorClass: null,
              body: null,
              wireBytes: 0,
              decodedBytes: 0,
              truncated: false,
              aborted: false,
            }
          : await readBody(response.body, {
              limits: {
                maxDecodedBytes: byteAllowance,
                maxDecompressionRatio: limits.maxDecompressionRatio,
              },
              contentEncoding: firstHeader(headers, "content-encoding"),
              contentType,
              collectText: true,
            });

      await safeDispose(response);
      releaseBytes(byteAllowance - bodyResult.decodedBytes);

      if (!bodyResult.ok) {
        return {
          kind: "error",
          failure: {
            errorClass: bodyResult.errorClass ?? "UNKNOWN",
            message:
              bodyResult.errorClass === "DECOMPRESSION_BOMB"
                ? "That response expanded far beyond its transfer size, so we stopped reading it."
                : "We could not read that response.",
          },
        };
      }

      const totalMs = clock() - input.startedAt;
      const success: SafeFetchSuccess = {
        outcome: "ok",
        requestedUrl,
        finalUrl: target.url,
        method: input.method,
        status: response.status,
        headers,
        redirects: input.chain.hops,
        remoteAddress: pinned.address,
        ipVersion: pinned.family,
        body: bodyResult.body,
        wireBytes: bodyResult.wireBytes,
        decodedBytes: bodyResult.decodedBytes,
        truncated: bodyResult.truncated,
        contentType,
        timings: {
          dnsMs,
          connectMs: response.connectMs,
          ttfbMs: response.ttfbMs,
          totalMs,
        },
        tls: response.tls,
      };
      return { kind: "response", success };
    } finally {
      if (!dialled) releaseRequest();
    }
  }

  async function handleRedirect(
    input: HopInput,
    response: Awaited<ReturnType<Transport>>,
    headers: Readonly<Record<string, readonly string[]>>,
    pinned: PinnedAddress,
    byteAllowance: number,
  ): Promise<HopOutcome> {
    const location = firstHeader(headers, "location");
    await safeDispose(response);
    releaseBytes(byteAllowance);

    if (location === null) {
      // A 3xx with no Location is just a response. Report it as one rather
      // than inventing a destination.
      return {
        kind: "response",
        success: {
          outcome: "ok",
          requestedUrl: input.requestedUrl,
          finalUrl: input.url,
          method: input.method,
          status: response.status,
          headers,
          redirects: input.chain.hops,
          remoteAddress: pinned.address,
          ipVersion: pinned.family,
          body: null,
          wireBytes: 0,
          decodedBytes: 0,
          truncated: false,
          contentType: firstHeader(headers, "content-type"),
          timings: {
            dnsMs: 0,
            connectMs: response.connectMs,
            ttfbMs: response.ttfbMs,
            totalMs: clock() - input.startedAt,
          },
          tls: response.tls,
        },
      };
    }

    const nextUrl = resolveLocation(input.url, location);
    if (nextUrl === null) {
      return {
        kind: "blocked",
        blocked: blocked(
          input.requestedUrl,
          "HOST_NOT_ALLOWED",
          "That address redirected somewhere we could not interpret.",
        ),
      };
    }

    return {
      kind: "response",
      redirect: {
        nextUrl,
        method: methodForRedirect(response.status, input.method),
        hop: {
          url: input.url,
          status: response.status,
          location,
          remoteAddress: pinned.address,
        },
      },
    };
  }

  type PinResult =
    | { readonly kind: "ok"; readonly pinned: PinnedAddress; readonly resolveMs: number }
    | { readonly kind: "blocked"; readonly reason: BlockReason; readonly message: string };

  async function pinAddress(target: NormalizedTarget): Promise<PinResult> {
    if (target.literal !== null) {
      return {
        kind: "ok",
        pinned: {
          address: target.literal.address,
          family: (target.literal.family ?? 4) as 4 | 6,
          classification: target.literal.classification,
        },
        resolveMs: 0,
      };
    }

    let resolution: HostResolution;
    try {
      resolution = await resolveHost(target.hostname);
    } catch {
      return {
        kind: "blocked",
        reason: "DNS_RESOLUTION_FAILED",
        message: "We could not look up that hostname.",
      };
    }

    if (!resolution.allowed) {
      return {
        kind: "blocked",
        reason: resolution.reason ?? "NO_PUBLIC_ADDRESS",
        message: messageForResolutionFailure(resolution.reason),
      };
    }

    // Prefer IPv4: serverless egress is far more likely to have a working v4
    // path, and a v6-only attempt that fails wastes the whole timeout.
    const chosen =
      resolution.addresses.find((entry) => entry.family === 4 && entry.isPublic) ??
      resolution.addresses.find((entry) => entry.isPublic);
    if (chosen === undefined) {
      return {
        kind: "blocked",
        reason: "NO_PUBLIC_ADDRESS",
        message: "That hostname does not resolve to a public address.",
      };
    }

    // Belt and braces: re-classify the chosen address immediately before it is
    // handed to the connector, so nothing between resolution and dialling can
    // substitute it.
    const recheck: AddressClassification = classifyAddress(chosen.address);
    if (!recheck.isPublic) {
      return {
        kind: "blocked",
        reason: (recheck.blockReason ?? "PRIVATE_ADDRESS") as BlockReason,
        message: "That hostname resolves into a private or reserved network.",
      };
    }

    return {
      kind: "ok",
      pinned: {
        address: recheck.address,
        family: (recheck.family ?? 4) as 4 | 6,
        classification: recheck.classification,
      },
      resolveMs: resolution.resolveMs,
    };
  }

  /* ---------------------------------------------------------------------
   * Helpers
   * ------------------------------------------------------------------ */

  function baseHeaders(request: SafeFetchRequest): Record<string, string> {
    const headers: Record<string, string> = {
      "user-agent": limits.userAgent,
      accept: request.accept ?? DEFAULT_ACCEPT[request.purpose] ?? "*/*",
      // We ask for compression on purpose: the wire/decoded ratio is evidence
      // (and the bomb guard), and a site that only compresses when asked is a
      // finding we want to be able to make.
      "accept-encoding": "gzip, deflate, br",
      "accept-language": "en-US,en;q=0.9",
      ...extraHeaders,
    };
    if (request.rangeBytes !== undefined && request.rangeBytes > 0) {
      headers["range"] = `bytes=0-${Math.floor(request.rangeBytes) - 1}`;
    }
    return headers;
  }

  function releaseBytes(bytes: number): void {
    const ledger = budget as Partial<{ releaseBytes(value: number): void }>;
    if (typeof ledger.releaseBytes === "function" && bytes > 0) ledger.releaseBytes(bytes);
  }

  function releaseRequest(): void {
    const ledger = budget as Partial<{ releaseRequest(): void }>;
    if (typeof ledger.releaseRequest === "function") ledger.releaseRequest();
  }

  return {
    fetch: fetchImpl,
    resolveHost,
    budget,
  } satisfies SafeFetcher;
}

const BUDGET_MESSAGE =
  "This scan reached its request budget, so we stopped fetching. The result is partial.";

function clampTimeout(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1_000;
  return Math.min(60_000, Math.floor(value));
}

async function settle(fn: () => Promise<readonly string[]>): Promise<readonly string[]> {
  try {
    return await fn();
  } catch {
    return [];
  }
}

function blocked(requestedUrl: string, reason: BlockReason, message: string): SafeFetchBlocked {
  return { outcome: "blocked", requestedUrl, reason, message: redactAddresses(message) };
}

function messageForResolutionFailure(reason: BlockReason | null): string {
  switch (reason) {
    case "DNS_RESOLUTION_FAILED":
      return "That hostname does not resolve.";
    case "PRIVATE_ADDRESS":
      return "That hostname resolves into a private network, so we will not fetch it.";
    case "SPECIAL_PURPOSE_ADDRESS":
      return "That hostname resolves to a reserved address, so we will not fetch it.";
    default:
      return "That hostname does not resolve to a public address.";
  }
}

/**
 * Nothing we hand back to a user may contain an address we resolved. Telling
 * an anonymous visitor "we refused to connect to 10.0.3.17" turns a blocked
 * fetch into an internal network map.
 */
export function redactAddresses(message: string): string {
  return message
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "an internal address")
    .replace(/\b(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}\b/g, "an internal address");
}

function normalizeHeaders(
  raw: Readonly<Record<string, string | readonly string[] | undefined>>,
): Readonly<Record<string, readonly string[]>> {
  const out: Record<string, string[]> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    const key = name.toLowerCase();
    const values = Array.isArray(value) ? [...value] : [String(value)];
    const existing = out[key];
    if (existing === undefined) {
      out[key] = values;
    } else {
      existing.push(...values);
    }
  }
  return out;
}

function firstHeader(
  headers: Readonly<Record<string, readonly string[]>>,
  name: string,
): string | null {
  return headers[name]?.[0] ?? null;
}

async function safeDispose(response: { dispose(): Promise<void> }): Promise<void> {
  try {
    await response.dispose();
  } catch {
    // Disposal is best-effort; a dispatcher that is already gone is fine.
  }
}

function classifyTransportError(error: unknown): {
  errorClass: FetchErrorClass;
  message: string;
} {
  if (error instanceof TransportFailure) {
    return { errorClass: error.errorClass, message: messageForErrorClass(error.errorClass) };
  }
  const code = readCode(error);
  const errorClass = errorClassForCode(code, error);
  return { errorClass, message: messageForErrorClass(errorClass) };
}

function readCode(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const candidate = error as { code?: unknown; name?: unknown; cause?: unknown };
    if (typeof candidate.code === "string") return candidate.code;
    if (typeof candidate.name === "string" && candidate.name !== "Error") return candidate.name;
    if (candidate.cause !== undefined) return readCode(candidate.cause);
  }
  return "";
}

function errorClassForCode(code: string, error: unknown): FetchErrorClass {
  switch (code) {
    case "AbortError":
    case "ABORT_ERR":
    case "UND_ERR_HEADERS_TIMEOUT":
    case "UND_ERR_BODY_TIMEOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
    case "ETIMEDOUT":
      return "TIMEOUT";
    case "ECONNREFUSED":
      return "CONNECTION_REFUSED";
    case "ECONNRESET":
    case "EPIPE":
    case "UND_ERR_SOCKET":
      return "RESET";
    case "ENOTFOUND":
    case "EAI_AGAIN":
    case "ESERVFAIL":
    case "ENODATA":
      return "DNS_ERROR";
    case "UND_ERR_RESPONSE_STATUS_CODE":
    case "HPE_INVALID_CONSTANT":
    case "UND_ERR_INVALID_ARG":
      return "PROTOCOL_ERROR";
    default:
      break;
  }
  if (code.startsWith("ERR_TLS") || code.startsWith("ERR_SSL") || code.includes("CERT")) {
    return "TLS_ERROR";
  }
  if (code.startsWith("HPE_")) return "PROTOCOL_ERROR";
  if (error instanceof Error && /timeout/i.test(error.message)) return "TIMEOUT";
  return "UNKNOWN";
}

function messageForErrorClass(errorClass: FetchErrorClass): string {
  switch (errorClass) {
    case "TIMEOUT":
      return "That address did not respond in time.";
    case "CONNECTION_REFUSED":
      return "That address refused the connection.";
    case "TLS_ERROR":
      return "We could not complete a secure connection to that address.";
    case "DNS_ERROR":
      return "That hostname does not resolve.";
    case "RESET":
      return "The connection was reset before we finished reading.";
    case "PROTOCOL_ERROR":
      return "That server sent a response we could not parse.";
    case "BODY_TOO_LARGE":
      return "That response was larger than we will read.";
    case "DECOMPRESSION_BOMB":
      return "That response expanded far beyond its transfer size, so we stopped reading it.";
    default:
      return "We could not fetch that address.";
  }
}
