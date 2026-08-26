// tests/platform/dependencies.test.ts — step eligibility, without a database.
//
// `isEligible` mirrors the SQL predicate in the lease statement. The database
// is authoritative at runtime; this suite is what lets the RULE be tested
// deterministically, including the case that matters most: a FAILED dependency
// still unblocks its dependents, so a failed acquisition degrades coverage
// instead of deadlocking the scan.
import { describe, expect, it } from "vitest";

import { STEP_GRAPH, STEP_KEYS, TERMINAL_STEP_STATUSES, MAX_ATTEMPTS } from "@/contracts/jobs";
import type { StepKey, StepStatus } from "@/contracts/jobs";
import { isEligible, nextEligible, type StepStateView } from "@/lib/jobs";
import { STEP_COUNT, graphIsSound, transitiveDeps } from "@/lib/jobs";

const NOW = 1_700_000_000_000;

function graph(overrides: Partial<Record<StepKey, Partial<StepStateView>>> = {}): StepStateView[] {
  return STEP_GRAPH.map((spec) => ({
    key: spec.key,
    seq: spec.seq,
    status: "pending" as StepStatus,
    deps: spec.deps,
    attempt: 0,
    maxAttempts: MAX_ATTEMPTS,
    availableAt: NOW - 1,
    leaseUntil: null,
    ...(overrides[spec.key] ?? {}),
  }));
}

function markTerminal(
  steps: StepStateView[],
  keys: readonly StepKey[],
  status: StepStatus = "succeeded",
): StepStateView[] {
  return steps.map((step) => (keys.includes(step.key) ? { ...step, status } : step));
}

describe("the frozen graph", () => {
  it("has all 14 steps and no dangling or backwards dependency", () => {
    expect(STEP_COUNT).toBe(14);
    expect(STEP_KEYS).toHaveLength(14);
    expect(graphIsSound()).toEqual({ sound: true, problems: [] });
  });

  it("finalize transitively depends on everything that can produce evidence", () => {
    const deps = transitiveDeps("finalize");
    expect(deps).toContain("capture_root");
    expect(deps).toContain("build_deliverables");
    expect(deps).toContain("checks_experience");
  });
});

describe("eligibility", () => {
  it("only the first step is eligible on a fresh job", () => {
    const steps = graph();
    const eligible = steps.filter((step) => isEligible(step, steps, NOW));
    expect(eligible.map((step) => step.key)).toEqual(["capture_root"]);
    expect(nextEligible(steps, NOW)?.key).toBe("capture_root");
  });

  it("picks the lowest seq among several eligible steps", () => {
    // Both sample_assets (seq 50) and optional_psi (seq 70) unblock once
    // capture_root and fetch_policies are done.
    const steps = markTerminal(graph(), ["capture_root", "fetch_policies"]);
    const eligible = steps.filter((step) => isEligible(step, steps, NOW)).map((s) => s.key);
    expect(eligible).toContain("sample_assets");
    expect(eligible).toContain("optional_psi");
    expect(nextEligible(steps, NOW)?.key).toBe("fetch_discovery");
  });

  it("a FAILED dependency still unblocks its dependents", () => {
    // This is the whole failure policy: sampling died, the checks still run and
    // gate themselves to UNKNOWN.
    const steps = markTerminal(
      markTerminal(
        graph(),
        ["capture_root", "fetch_policies", "fetch_discovery", "sample_assets", "optional_psi", "optional_llm", "probe_links_trust"],
      ),
      ["sample_pages"],
      "failed",
    );
    expect(nextEligible(steps, NOW)?.key).toBe("checks_transport");
  });

  it("a SKIPPED dependency also unblocks its dependents", () => {
    const done: StepKey[] = [
      "capture_root",
      "fetch_policies",
      "fetch_discovery",
      "sample_pages",
      "sample_assets",
      "probe_links_trust",
      "optional_llm",
    ];
    const steps = markTerminal(markTerminal(graph(), done), ["optional_psi"], "skipped");
    expect(nextEligible(steps, NOW)?.key).toBe("checks_transport");
    expect(TERMINAL_STEP_STATUSES).toContain("skipped");
  });

  it("a non-terminal dependency blocks", () => {
    const steps = markTerminal(graph(), ["capture_root"], "running").map((step) =>
      step.key === "capture_root" ? { ...step, leaseUntil: NOW + 60_000 } : step,
    );
    expect(steps.some((step) => step.key === "fetch_policies" && isEligible(step, steps, NOW))).toBe(
      false,
    );
  });

  it("a missing dependency makes a step permanently ineligible", () => {
    const steps = graph().filter((step) => step.key !== "capture_root");
    const policies = steps.find((step) => step.key === "fetch_policies");
    expect(policies).toBeDefined();
    expect(isEligible(policies as StepStateView, steps, NOW)).toBe(false);
  });
});

describe("retries and leases", () => {
  it("a pending step is not eligible before available_at", () => {
    const steps = graph({ capture_root: { availableAt: NOW + 5_000 } });
    expect(nextEligible(steps, NOW)).toBeNull();
    expect(nextEligible(steps, NOW + 5_000)?.key).toBe("capture_root");
  });

  it("a running step with a LIVE lease is not eligible", () => {
    const steps = graph({
      capture_root: { status: "running", attempt: 1, leaseUntil: NOW + 70_000 },
    });
    expect(nextEligible(steps, NOW)).toBeNull();
  });

  it("a running step with an EXPIRED lease is eligible again", () => {
    const steps = graph({
      capture_root: { status: "running", attempt: 1, leaseUntil: NOW - 1 },
    });
    expect(nextEligible(steps, NOW)?.key).toBe("capture_root");
  });

  it("a step at max_attempts can never be leased again", () => {
    const steps = graph({
      capture_root: { status: "running", attempt: MAX_ATTEMPTS, leaseUntil: NOW - 1 },
    });
    expect(nextEligible(steps, NOW)).toBeNull();
  });

  it("a terminal step is never eligible", () => {
    for (const status of TERMINAL_STEP_STATUSES) {
      const steps = graph({ capture_root: { status } });
      expect(steps.some((step) => step.key === "capture_root" && isEligible(step, steps, NOW))).toBe(
        false,
      );
    }
  });
});

describe("the graph drains", () => {
  it("succeeding every eligible step in turn reaches finalize and stops", () => {
    let steps = graph();
    const order: StepKey[] = [];
    for (let guard = 0; guard < 100; guard += 1) {
      const next = nextEligible(steps, NOW);
      if (next === null) break;
      order.push(next.key);
      steps = markTerminal(steps, [next.key]);
    }
    expect(order).toHaveLength(STEP_COUNT);
    expect(order[0]).toBe("capture_root");
    expect(order[order.length - 1]).toBe("finalize");
    expect(new Set(order).size).toBe(STEP_COUNT);
  });

  it("drains even when every collection step fails", () => {
    let steps = graph();
    const order: StepKey[] = [];
    for (let guard = 0; guard < 100; guard += 1) {
      const next = nextEligible(steps, NOW);
      if (next === null) break;
      order.push(next.key);
      const spec = STEP_GRAPH.find((entry) => entry.key === next.key);
      steps = markTerminal(steps, [next.key], spec?.kind === "collect" ? "failed" : "succeeded");
    }
    // Nothing deadlocks: the checks still run, and finalize still scores.
    expect(order).toHaveLength(STEP_COUNT);
    expect(order[order.length - 1]).toBe("finalize");
  });
});

describe("timing margins", () => {
  it("the lease outlives the work deadline plus the persist reserve", async () => {
    const { LEASE_SECONDS, PERSIST_RESERVE_MS, WORK_DEADLINE_MS } = await import(
      "@/contracts/jobs"
    );
    expect(LEASE_SECONDS * 1000).toBeGreaterThan(WORK_DEADLINE_MS + PERSIST_RESERVE_MS);
  });

  it("backoff grows and is capped", async () => {
    const { backoffMs } = await import("@/lib/jobs");
    expect(backoffMs(1)).toBe(2000);
    expect(backoffMs(2)).toBe(4000);
    expect(backoffMs(3)).toBe(8000);
    expect(backoffMs(20)).toBe(30_000);
  });
});
