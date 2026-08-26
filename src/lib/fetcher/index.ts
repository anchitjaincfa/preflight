/**
 * src/lib/fetcher/index.ts
 *
 * The public entrypoint. COMMANDMENT 12: this is the only sanctioned way to
 * reach a scan target. Collectors and checks import from here and nowhere
 * deeper.
 *
 * This module is the *only* place where the fetcher is bound to the real
 * world - the frozen contract constants, `node:dns`, undici, and
 * `process.env`. Everything above it (`core.ts` and friends) takes those as
 * arguments, which is what lets the whole SSRF decision path be tested with
 * fakes and no network.
 */
import "server-only";
import {
  ALLOWED_PORTS,
  CONNECT_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  MAX_DECODED_BYTES,
  MAX_DECOMPRESSION_RATIO,
  MAX_REDIRECTS,
  USER_AGENT,
} from "@/contracts/fetcher";
import type { BudgetLedger, SafeFetcher } from "@/contracts/fetcher";
import { createFetcherCore, type DnsResolver, type FetcherLimits, type RobotsPolicy } from "./core";
import { BudgetLedgerImpl, type BudgetLimits } from "./budget";
import { computeSelfHostnames } from "./normalize";
import { createNodeResolver } from "./dns";
import { defaultTransport } from "./agent";
import type { Transport } from "./transport";

/** The frozen contract values, in the shape `core.ts` consumes. */
export const CONTRACT_LIMITS: FetcherLimits = {
  allowedPorts: ALLOWED_PORTS,
  maxRedirects: MAX_REDIRECTS,
  defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
  connectTimeoutMs: CONNECT_TIMEOUT_MS,
  maxDecodedBytes: MAX_DECODED_BYTES,
  maxDecompressionRatio: MAX_DECOMPRESSION_RATIO,
  userAgent: USER_AGENT,
};

export interface SafeFetcherOptions {
  /** A ledger, or the limits to build one from. Required in practice. */
  readonly budget?: BudgetLedger | BudgetLimits;
  /** robots.txt for the target site, once A2 has fetched it. */
  readonly robots?: RobotsPolicy;
  /**
   * Restrict every fetch to these hostnames (and their subdomains). Set this
   * to the scan target so a redirect cannot walk us onto another site.
   */
  readonly allowedHostnames?: readonly string[] | null;
  /** Additional self-hostnames beyond the ones read from the environment. */
  readonly selfHostnames?: readonly string[];
  /** Test seam. Defaults to the `node:dns` resolver. */
  readonly resolver?: DnsResolver;
  /** Test seam. Defaults to the pinned undici transport. */
  readonly transport?: Transport;
  readonly limits?: Partial<FetcherLimits>;
}

/**
 * Build a fetcher. Every request it makes is normalised, robots-checked,
 * budgeted, resolved by us, classified against the IANA special-purpose
 * registries, pinned to a single validated address, and read under a hard byte
 * cap with a decompression-ratio guard.
 */
export function createSafeFetcher(options: SafeFetcherOptions = {}): SafeFetcher {
  const budget = toLedger(options.budget);
  const limits: FetcherLimits = { ...CONTRACT_LIMITS, ...options.limits };

  return createFetcherCore({
    limits,
    resolver: options.resolver ?? createNodeResolver({ timeoutMs: limits.connectTimeoutMs }),
    transport: options.transport ?? defaultTransport,
    budget,
    // `NEXT_PUBLIC_APP_URL` / `VERCEL_URL` / `VERCEL_PROJECT_PRODUCTION_URL` /
    // `VERCEL_BRANCH_URL`, plus localhost. Scanning ourselves is an SSRF into
    // our own app, so it is refused as SELF_TARGET.
    selfHostnames: [...computeSelfHostnames(process.env), ...(options.selfHostnames ?? [])],
    allowedHostnames: options.allowedHostnames ?? null,
    ...(options.robots === undefined ? {} : { robots: options.robots }),
  });
}

function toLedger(budget: SafeFetcherOptions["budget"]): BudgetLedgerImpl | BudgetLedger {
  if (budget === undefined) {
    // No budget supplied is a programming error, not a licence to fetch
    // forever. One request, one page.
    return new BudgetLedgerImpl({ requests: 1, decodedBytes: MAX_DECODED_BYTES });
  }
  if ("reserveRequest" in budget) return budget;
  return new BudgetLedgerImpl(budget);
}

/* -------------------------------------------------------------------------
 * Re-exports. A2 and the SEO checks consume robots parsing from here so there
 * is exactly one implementation of "may we crawl this".
 * ---------------------------------------------------------------------- */

export {
  parseRobots,
  isAllowed,
  matchGroup,
  crawlDelayFor,
  productToken,
  EMPTY_ROBOTS,
} from "./robots";
export type { RobotsRules, RobotsGroup, RobotsRule, RobotsRuleType } from "./robots";

export { classifyAddress, isPublicAddress, sameAddress } from "./classify";
export type { AddressClassification } from "./classify";

export { normalizeTarget, computeSelfHostnames } from "./normalize";
export type { NormalizedTarget, NormalizeResult } from "./normalize";

export { BudgetLedgerImpl, createStepLedger } from "./budget";
export type { BudgetLedgerLike, BudgetLimits } from "./budget";

export { isTextualContentType, charsetOf } from "./body";

export { IPV4_SPECIAL_RANGES, IPV6_SPECIAL_RANGES } from "./ipRanges";

export type { DnsResolver, FetcherLimits, RobotsPolicy } from "./core";
export type { Transport, TransportRequest, TransportResponse, TlsObservation } from "./transport";
