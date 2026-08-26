// tests/collectors/fake-fetcher.ts
//
// Deterministic test double for the SafeFetcher. No live network, no real
// clock, no randomness (COMMANDMENT 19). Collectors receive this by injection
// exactly as they receive A1's implementation in production.

import type {
  BudgetLedger,
  HostResolution,
  SafeFetchRequest,
  SafeFetchResult,
  SafeFetcher,
} from "@/contracts/fetcher";
import type { StepKey } from "@/contracts/jobs";
import type {
  Clock,
  CollectorContext,
  JobDescriptor,
  SnapshotPart,
  StepBudgetSpec,
} from "@/lib/collectors";

export interface Fixture {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, readonly string[]>>;
  readonly body?: string | null;
  readonly contentType?: string | null;
  readonly finalUrl?: string;
  readonly https?: boolean;
  /** Non-ok outcomes. */
  readonly outcome?: "error" | "blocked";
}

export interface FakeFetcher extends SafeFetcher {
  readonly calls: readonly { readonly url: string; readonly method: string }[];
}

export interface FakeOptions {
  readonly requestsLimit?: number;
  readonly decodedBytesLimit?: number;
  readonly resolution?: Partial<HostResolution>;
  /** Fallback for any URL not present in `routes`. Defaults to a 404. */
  readonly fallback?: Fixture;
}

const PUBLIC_RESOLUTION: HostResolution = {
  hostname: "example.test",
  asciiHostname: "example.test",
  allowed: true,
  reason: null,
  addresses: [
    { address: "203.0.113.10", family: 4, isPublic: true, classification: "public" },
  ],
  cname: null,
  resolveMs: 4,
};

export function makeLedger(requests = 40, bytes = 8 * 1024 * 1024): BudgetLedger {
  let requestsUsed = 0;
  let decodedBytesUsed = 0;
  return {
    reserveRequest(): boolean {
      if (requestsUsed >= requests) return false;
      requestsUsed += 1;
      return true;
    },
    reserveBytes(count: number): boolean {
      if (decodedBytesUsed + count > bytes) return false;
      decodedBytesUsed += count;
      return true;
    },
    get requestsUsed() {
      return requestsUsed;
    },
    get decodedBytesUsed() {
      return decodedBytesUsed;
    },
    get requestsLimit() {
      return requests;
    },
    get decodedBytesLimit() {
      return bytes;
    },
  };
}

export function makeFakeFetcher(
  routes: Readonly<Record<string, Fixture>>,
  options: FakeOptions = {},
): FakeFetcher {
  const calls: { url: string; method: string }[] = [];
  const budget = makeLedger(
    options.requestsLimit ?? 40,
    options.decodedBytesLimit ?? 8 * 1024 * 1024,
  );

  const lookup = (url: string, method: string): Fixture | null =>
    routes[`${method} ${url}`] ?? routes[url] ?? options.fallback ?? null;

  return {
    calls,
    budget,
    async resolveHost(hostname: string): Promise<HostResolution> {
      return { ...PUBLIC_RESOLUTION, hostname, asciiHostname: hostname, ...options.resolution };
    },
    async fetch(request: SafeFetchRequest): Promise<SafeFetchResult> {
      // The real SafeFetcher charges the ledger itself, once per HOP, before it
      // dials — the collector's StepBudget only decides whether to ask. The fake
      // has to do the same or `part.budgetUsed` measures nothing.
      if (!budget.reserveRequest()) {
        return {
          outcome: "blocked",
          requestedUrl: request.url,
          reason: "BUDGET_EXHAUSTED",
          message: "budget exhausted",
        };
      }
      calls.push({ url: request.url, method: request.method });
      const fixture = lookup(request.url, request.method);
      if (fixture === null) {
        const notFoundBytes = request.method === "HEAD" ? 0 : 9;
        if (notFoundBytes > 0) budget.reserveBytes(notFoundBytes);
        return {
          outcome: "ok",
          requestedUrl: request.url,
          finalUrl: request.url,
          method: request.method,
          status: 404,
          headers: { "content-type": ["text/plain"] },
          redirects: [],
          remoteAddress: "203.0.113.10",
          ipVersion: 4,
          body: request.method === "HEAD" ? null : "not found",
          wireBytes: 9,
          decodedBytes: 9,
          truncated: false,
          contentType: "text/plain",
          timings: { dnsMs: 1, connectMs: 2, ttfbMs: 3, totalMs: 4 },
          tls: null,
        };
      }
      if (fixture.outcome === "error") {
        return {
          outcome: "error",
          requestedUrl: request.url,
          errorClass: "TIMEOUT",
          message: "timed out",
          elapsedMs: 12,
        };
      }
      if (fixture.outcome === "blocked") {
        return {
          outcome: "blocked",
          requestedUrl: request.url,
          reason: "HOST_NOT_ALLOWED",
          message: "blocked",
        };
      }

      const body = request.method === "HEAD" ? null : (fixture.body ?? "");
      const decoded = body === null ? 0 : Buffer.byteLength(body, "utf8");
      const charged = Math.min(decoded, request.maxDecodedBytes ?? decoded);
      if (charged > 0 && !budget.reserveBytes(charged)) {
        return {
          outcome: "blocked",
          requestedUrl: request.url,
          reason: "BUDGET_EXHAUSTED",
          message: "budget exhausted",
        };
      }
      const https = fixture.https ?? request.url.startsWith("https://");
      return {
        outcome: "ok",
        requestedUrl: request.url,
        finalUrl: fixture.finalUrl ?? request.url,
        method: request.method,
        status: fixture.status ?? 200,
        headers: fixture.headers ?? {
          "content-type": [fixture.contentType ?? "text/html; charset=utf-8"],
        },
        redirects: [],
        remoteAddress: "203.0.113.10",
        ipVersion: 4,
        body,
        wireBytes: decoded,
        decodedBytes: charged,
        truncated: false,
        contentType: fixture.contentType ?? "text/html; charset=utf-8",
        timings: { dnsMs: 1, connectMs: 2, ttfbMs: 3, totalMs: 4 },
        tls: https
          ? {
              protocol: "TLSv1.3",
              validFrom: "2026-01-01T00:00:00.000Z",
              validTo: "2026-12-31T00:00:00.000Z",
              issuer: "Test CA",
              subjectAltNameMatched: true,
              authorized: true,
              authorizationError: null,
            }
          : null,
      };
    },
  };
}

/** Frozen clock: the same part is produced byte-for-byte on every run. */
export function fixedClock(startMs = 1_780_000_000_000): Clock {
  return {
    nowMs: () => startMs,
    nowIso: () => new Date(startMs).toISOString(),
  };
}

export const TEST_JOB: JobDescriptor = {
  id: "job_0123456789abcdef",
  source: "public",
  profile: "core",
  requestedUrl: "https://example.test/",
  createdAt: "2026-06-01T00:00:00.000Z",
  startedAt: "2026-06-01T00:00:01.000Z",
};

export function makeCtx(params: {
  readonly stepKey: StepKey;
  readonly fetcher: SafeFetcher;
  readonly prior?: readonly SnapshotPart[];
  readonly budget?: StepBudgetSpec | null;
  readonly clock?: Clock;
  readonly deadlineMs?: number;
  readonly job?: JobDescriptor;
  readonly psiApiKey?: string | null;
  readonly aiGatewayApiKey?: string | null;
}): CollectorContext {
  const clock = params.clock ?? fixedClock();
  return {
    fetcher: params.fetcher,
    job: params.job ?? TEST_JOB,
    stepKey: params.stepKey,
    prior: params.prior ?? [],
    budget: params.budget === undefined ? { requests: 12, decodedBytes: 2 * 1024 * 1024 } : params.budget,
    deadlineAtMs: clock.nowMs() + (params.deadlineMs ?? 30_000),
    clock,
    secrets: {
      psiApiKey: params.psiApiKey ?? null,
      aiGatewayApiKey: params.aiGatewayApiKey ?? null,
    },
  };
}
