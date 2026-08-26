/**
 * tests/collectors/blocked-is-evidence.test.ts
 *
 * The contract says `runCollector` never throws and that a blocked or failed
 * fetch is observed evidence, not an exception. In production both
 * `fetch_policies` and `sample_assets` surfaced as `error_class: INTERNAL`
 * with the message `blocked: <REASON>` — a refusal we had already recorded,
 * re-reported as a crash, and then retried twice more for the same answer.
 *
 * This is the audit: EVERY collector that reaches a scan target through the
 * SafeFetcher, run against a fetcher that refuses everything.
 */
import { describe, expect, it } from "vitest";

import { STEP_CAPABILITIES, runCollector } from "@/lib/collectors";
import { makePart } from "@/lib/collectors/util";
import type { SnapshotPart } from "@/lib/collectors";
import type { StepKey } from "@/contracts/jobs";
import { STEP_GRAPH } from "@/contracts/jobs";
import { makeCtx, makeFakeFetcher } from "./fake-fetcher";

const ORIGIN = "https://example.test";

const CAPTURE: SnapshotPart = makePart({
  stepKey: "capture_root",
  status: "succeeded",
  startedAt: "2026-06-01T00:00:00.000Z",
  finishedAt: "2026-06-01T00:00:01.000Z",
  target: {
    requestedUrl: `${ORIGIN}/`,
    normalizedUrl: `${ORIGIN}/`,
    origin: ORIGIN,
    asciiHostname: "example.test",
    unicodeHostname: "example.test",
    finalUrl: `${ORIGIN}/`,
  },
});

const DISCOVERY: SnapshotPart = makePart({
  stepKey: "fetch_discovery",
  status: "succeeded",
  startedAt: "2026-06-01T00:00:01.000Z",
  finishedAt: "2026-06-01T00:00:02.000Z",
  inventory: {
    internalUrls: [{ url: `${ORIGIN}/pricing`, source: "root_link", rank: 0 }],
    assets: [{ url: `${ORIGIN}/app.js`, kind: "script", rank: 0 }],
    truncated: false,
  },
});

/** Every step that actually dials the target through the SafeFetcher. */
const FETCHING_STEPS: readonly StepKey[] = [
  "capture_root",
  "fetch_policies",
  "fetch_discovery",
  "sample_pages",
  "sample_assets",
  "probe_links_trust",
];

function budgetFor(stepKey: StepKey) {
  return STEP_GRAPH.find((spec) => spec.key === stepKey)?.budget ?? null;
}

describe.each(FETCHING_STEPS)("%s against a target that refuses everything", (stepKey) => {
  it("records the refusal as evidence and never throws", async () => {
    const fetcher = makeFakeFetcher({}, { fallback: { outcome: "blocked" } });

    const part = await runCollector(
      makeCtx({
        stepKey,
        fetcher,
        prior: [CAPTURE, DISCOVERY],
        budget: budgetFor(stepKey),
      }),
    );

    // 1. A well-formed part came back rather than an exception.
    expect(part.schemaVersion).toBe("snapshot-part/1");
    expect(part.stepKey).toBe(stepKey);

    // 2. Every capability this step owns is accounted for explicitly — nothing
    //    is left for the assembler to guess at — and nothing that needed a
    //    response claims to have one. `target.normalized` and `dns.public` are
    //    the exceptions by design: parsing a url and resolving a name are not
    //    HTTP, and they legitimately still succeed when every fetch is refused.
    const declared = new Map(
      part.capabilities.map((entry) => [entry.capability, entry.status]),
    );
    for (const capability of STEP_CAPABILITIES[stepKey] ?? []) {
      const status = declared.get(capability);
      expect(status, `${stepKey}/${capability}`).toBeDefined();
      if (capability === "target.normalized" || capability === "dns.public") continue;
      expect(status?.state, `${stepKey}/${capability}`).not.toBe("AVAILABLE");
    }

    // 3. A deterministic refusal is not retryable, so the step lands terminal
    //    instead of burning three attempts on the same answer.
    expect(part.errors.every((error) => !error.retryable)).toBe(true);
    expect(part.status).toBe("succeeded");

    // 4. Nothing was invented.
    expect(part.resources).toHaveLength(0);
    expect(part.pages).toHaveLength(0);
    expect(part.trust404).toBeNull();
    expect(part.root).toBeNull();
  });
});

describe("a transient failure is still worth another attempt", () => {
  it("marks the part failed when the errors are retryable", async () => {
    const fetcher = makeFakeFetcher({}, { fallback: { outcome: "error" } });
    const part = await runCollector(
      makeCtx({
        stepKey: "sample_pages",
        fetcher,
        prior: [CAPTURE, DISCOVERY],
        budget: budgetFor("sample_pages"),
      }),
    );
    expect(part.errors.some((error) => error.retryable)).toBe(true);
    expect(part.status).toBe("failed");
  });
});
