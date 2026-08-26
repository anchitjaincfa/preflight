/**
 * tests/collectors/budget-accounting.test.ts
 *
 * Regression cover for the budget bug that took `fetch_policies` out on
 * anthropic.com, and for the honesty rule it violated.
 *
 * What happened in production: `fetch_policies` has a two-request allocation
 * and failed BUDGET_EXHAUSTED on all three attempts. Two independent faults
 * added up. `StepBudget` charged the shared ledger for a request and then the
 * fetcher charged the SAME ledger again for the same request, once per hop; and
 * the step re-addressed the origin the user typed, so `robots.txt` re-walked
 * the apex -> www redirect that `capture_root` had already resolved. Two
 * tokens for the first hop, a third for the second, against a limit of two.
 *
 * These tests drive the real fetcher (fake DNS, fake socket), because the
 * accounting only exists at the point where the ledger and the redirect chain
 * meet.
 */
import { describe, expect, it } from "vitest";

import { collectPolicies } from "@/lib/collectors/fetch-policies";
import { makePart, sumPartBudgets } from "@/lib/collectors/util";
import type { SnapshotPart } from "@/lib/collectors";
import { createFetcherCore } from "../../src/lib/fetcher/core";
import { BudgetLedgerImpl } from "../../src/lib/fetcher/budget";
import { TEST_LIMITS, fakeResolver, fakeTransport } from "../fetcher/helpers";
import type { ScriptedResponse, } from "../fetcher/helpers";
import type { TransportRequest } from "../../src/lib/fetcher/transport";
import { makeCtx } from "./fake-fetcher";

const APEX = "site.example.org";
const WWW = "www.site.example.org";

const ZONES = {
  [APEX]: { v4: ["203.0.114.10"] },
  [WWW]: { v4: ["203.0.114.11"] },
};

/** The frozen STEP_GRAPH allocation for fetch_policies. */
const POLICIES_BUDGET = { requests: 2, decodedBytes: 256 * 1024 };

const ROBOTS_BODY = [
  "User-agent: *",
  "Disallow: /private",
  `Sitemap: https://${WWW}/sitemap.xml`,
  "",
].join("\n");

function capturePart(finalUrl: string | null): SnapshotPart {
  return makePart({
    stepKey: "capture_root",
    status: "succeeded",
    startedAt: "2026-06-01T00:00:00.000Z",
    finishedAt: "2026-06-01T00:00:01.000Z",
    target: {
      requestedUrl: `https://${APEX}/`,
      normalizedUrl: `https://${APEX}/`,
      // As typed. `capture_root` deliberately keeps this: it is what the report
      // shows. Where we FETCH from is the final url.
      origin: `https://${APEX}`,
      asciiHostname: APEX,
      unicodeHostname: APEX,
      finalUrl,
    },
    budgetUsed: { requests: 2, decodedBytes: 4_096 },
  });
}

interface Harness {
  readonly fetcher: ReturnType<typeof createFetcherCore>;
  readonly ledger: BudgetLedgerImpl;
  readonly dials: TransportRequest[];
}

function harness(
  script: (request: TransportRequest) => ScriptedResponse,
  requests = POLICIES_BUDGET.requests,
): Harness {
  const ledger = new BudgetLedgerImpl({
    requests,
    decodedBytes: POLICIES_BUDGET.decodedBytes,
  });
  const transport = fakeTransport((request) => script(request));
  const fetcher = createFetcherCore({
    limits: TEST_LIMITS,
    resolver: fakeResolver(ZONES),
    transport: transport.transport,
    budget: ledger,
    selfHostnames: ["preflight.dev"],
    // Both the apex and www are in scope, as production would have them.
    allowedHostnames: [APEX],
    timers: false,
  });
  return { fetcher, ledger, dials: transport.dials };
}

const NOT_FOUND: ScriptedResponse = {
  status: 404,
  headers: { "content-type": "text/plain" },
  body: "no",
};

function policiesScript(request: TransportRequest): ScriptedResponse {
  if (request.url === `https://${WWW}/robots.txt`) {
    return { status: 200, headers: { "content-type": "text/plain" }, body: ROBOTS_BODY };
  }
  if (request.url === `https://${APEX}/robots.txt`) {
    return { status: 301, headers: { location: `https://${WWW}/robots.txt` } };
  }
  if (request.url === `https://${APEX}/.well-known/security.txt`) {
    return { status: 301, headers: { location: `https://${WWW}/.well-known/security.txt` } };
  }
  return NOT_FOUND;
}

describe("fetch_policies inside its two-request allocation", () => {
  it("reads robots.txt from where capture_root already landed", async () => {
    const { fetcher, ledger, dials } = harness(policiesScript);

    const part = await collectPolicies(
      makeCtx({
        stepKey: "fetch_policies",
        fetcher,
        prior: [capturePart(`https://${WWW}/`)],
        budget: POLICIES_BUDGET,
      }),
    );

    // The redirect capture_root already followed is not walked a second time.
    expect(dials.map((dial) => dial.url)).toEqual([
      `https://${WWW}/robots.txt`,
      `https://${WWW}/.well-known/security.txt`,
    ]);

    const robots = part.resources.find((entry) => entry.slot === "robots");
    expect(robots?.observation.http.status).toBe(200);
    expect(part.capabilities).toContainEqual(
      expect.objectContaining({
        capability: "robots",
        status: expect.objectContaining({ state: "AVAILABLE" }),
      }),
    );

    // security.txt fitted too: one logical request now costs ONE token, not two.
    expect(part.resources.map((entry) => entry.slot).sort()).toEqual([
      "robots",
      "securityTxt",
    ]);
    expect(ledger.requestsUsed).toBe(2);
    expect(part.budgetUsed.requests).toBe(2);
    expect(part.status).toBe("succeeded");
    expect(part.errors).toHaveLength(0);
  });

  it("spends one token per hop when a chain really must be walked, and says so", async () => {
    // capture_root recorded no final url, so the apex is all we know. The
    // robots fetch legitimately costs two hops, which is the whole allocation.
    const { fetcher, ledger, dials } = harness(policiesScript);

    const part = await collectPolicies(
      makeCtx({
        stepKey: "fetch_policies",
        fetcher,
        prior: [capturePart(null)],
        budget: POLICIES_BUDGET,
      }),
    );

    expect(dials.map((dial) => dial.url)).toEqual([
      `https://${APEX}/robots.txt`,
      `https://${WWW}/robots.txt`,
    ]);

    // robots was still read. That is the part that broke in production.
    expect(part.resources.map((entry) => entry.slot)).toEqual(["robots"]);
    expect(ledger.requestsUsed).toBe(2);
    expect(part.budgetUsed.requests).toBe(2);

    // security.txt honestly could not be reached, and says exactly why...
    expect(part.capabilities).toContainEqual({
      capability: "security_txt",
      status: expect.objectContaining({
        state: "UNAVAILABLE",
        reason: "BUDGET_EXHAUSTED",
      }),
    });
    // ...and running the step again could only reach the same answer, so it
    // does not burn two more attempts finding that out.
    expect(part.status).toBe("succeeded");
    expect(part.errors.every((error) => !error.retryable)).toBe(true);
  });

  it("records UNAVAILABLE and does not throw when the budget is already gone", async () => {
    const { fetcher, dials } = harness(policiesScript, 0);

    const part = await collectPolicies(
      makeCtx({
        stepKey: "fetch_policies",
        fetcher,
        prior: [capturePart(`https://${WWW}/`)],
        budget: POLICIES_BUDGET,
      }),
    );

    expect(dials).toHaveLength(0);
    expect(part.resources).toHaveLength(0);
    for (const capability of ["robots", "security_txt"] as const) {
      expect(part.capabilities).toContainEqual({
        capability,
        status: expect.objectContaining({
          state: "UNAVAILABLE",
          reason: "BUDGET_EXHAUSTED",
        }),
      });
    }
    // An exhausted budget is evidence, not an exception and not a failed step.
    expect(part.status).toBe("succeeded");
    expect(part.errors.every((error) => !error.retryable)).toBe(true);
    expect(part.budgetUsed).toEqual({ requests: 0, decodedBytes: 0 });
  });

  it("reports the bytes the ledger actually charged, not the reservation", async () => {
    const { fetcher } = harness(policiesScript);
    const part = await collectPolicies(
      makeCtx({
        stepKey: "fetch_policies",
        fetcher,
        prior: [capturePart(`https://${WWW}/`)],
        budget: POLICIES_BUDGET,
      }),
    );
    // robots + a 2-byte 404 body, nowhere near the 192 KiB we reserved.
    expect(part.budgetUsed.decodedBytes).toBe(
      Buffer.byteLength(ROBOTS_BODY, "utf8") + 2,
    );
    expect(part.budgetUsed.decodedBytes).toBeLessThan(POLICIES_BUDGET.decodedBytes);
  });
});

describe("scan-wide spend", () => {
  it("sums what the parts recorded", () => {
    const parts = [
      makePart({
        stepKey: "capture_root",
        status: "succeeded",
        startedAt: "a",
        finishedAt: "b",
        budgetUsed: { requests: 3, decodedBytes: 1_000 },
      }),
      makePart({
        stepKey: "fetch_policies",
        status: "succeeded",
        startedAt: "a",
        finishedAt: "b",
        budgetUsed: { requests: 2, decodedBytes: 500 },
      }),
    ];
    expect(sumPartBudgets(parts)).toEqual({ requests: 5, decodedBytes: 1_500 });
  });

  it("a retry does not inherit the failed attempt's spend", () => {
    // What `runCollection` computes: everything EXCEPT the step being retried,
    // whose part is about to be overwritten by this attempt.
    const parts = [
      makePart({
        stepKey: "capture_root",
        status: "succeeded",
        startedAt: "a",
        finishedAt: "b",
        budgetUsed: { requests: 3, decodedBytes: 1_000 },
      }),
      makePart({
        stepKey: "fetch_policies",
        status: "failed",
        startedAt: "a",
        finishedAt: "b",
        budgetUsed: { requests: 2, decodedBytes: 500 },
      }),
    ];
    const elsewhere = sumPartBudgets(
      parts.filter((part) => part.stepKey !== "fetch_policies"),
    );
    expect(elsewhere).toEqual({ requests: 3, decodedBytes: 1_000 });
  });
});
