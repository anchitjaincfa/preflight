// tests/platform/compare.test.ts — comparison refuses more often than it agrees.
//
// The interesting assertions here are the refusals. If the ruleset moved, the
// difference between two scores is OUR change, and presenting it as the site
// improving or regressing would be the single most damaging lie this product
// could tell.
import { describe, expect, it } from "vitest";

import type { PillarScore } from "@/contracts/ruleset";
import { comparabilityRefusal, compareScans, type ComparableScan } from "@/lib/scoring";
import { result } from "./helpers";

function pillar(name: PillarScore["pillar"], score: number | null): PillarScore {
  return {
    pillar: name,
    score,
    coverage: 100,
    counts: { PASS: 1, FAIL: 0, UNKNOWN: 0, NOT_APPLICABLE: 0 },
    bySeverity: { blocker: 0, critical: 0, warning: 0, info: 0 },
  };
}

function scan(overrides: Partial<ComparableScan> = {}): ComparableScan {
  return {
    jobId: "11111111-1111-4111-8111-111111111111",
    url: "https://example.com",
    host: "example.com",
    status: "succeeded",
    finishedAt: "2026-01-01T00:00:00.000Z",
    rulesetHash: "hash-a",
    profile: "core",
    evidenceSchema: "scan-snapshot/1",
    score: 70,
    coverage: 90,
    headlineStatus: "NEARLY_READY",
    pillars: [pillar("seo", 70), pillar("security", 60)],
    results: [],
    ...overrides,
  };
}

const LATER = { jobId: "22222222-2222-4222-8222-222222222222" };

describe("refusals", () => {
  it("refuses a different ruleset hash and says why", () => {
    const a = scan();
    const b = scan({ ...LATER, rulesetHash: "hash-b", score: 90 });
    const refusal = comparabilityRefusal(a, b);
    expect(refusal?.code).toBe("RULESET_HASH_MISMATCH");
    const compared = compareScans(a, b);
    expect(compared.comparable).toBe(false);
    expect(compared.reason).toMatch(/scoring model changed/i);
    expect(compared.deltas).toEqual([]);
    expect(compared.resolved).toEqual([]);
    expect(compared.regressed).toEqual([]);
    // Both sides are still reported, so a UI can show what it has.
    expect(compared.a.jobId).toBe(a.jobId);
    expect(compared.b.jobId).toBe(b.jobId);
  });

  it("refuses a different profile", () => {
    const refusal = comparabilityRefusal(scan(), scan({ ...LATER, profile: "extended-psi" }));
    expect(refusal?.code).toBe("PROFILE_MISMATCH");
  });

  it("refuses a different evidence schema", () => {
    const refusal = comparabilityRefusal(
      scan(),
      scan({ ...LATER, evidenceSchema: "scan-snapshot/2" }),
    );
    expect(refusal?.code).toBe("EVIDENCE_SCHEMA_MISMATCH");
  });

  it("refuses an unfinished scan", () => {
    const refusal = comparabilityRefusal(scan(), scan({ ...LATER, status: "running" }));
    expect(refusal?.code).toBe("NOT_FINISHED");
  });

  it("refuses an unscored scan", () => {
    const refusal = comparabilityRefusal(scan(), scan({ ...LATER, score: null }));
    expect(refusal?.code).toBe("NOT_SCORED");
  });

  it("refuses two different hosts", () => {
    const refusal = comparabilityRefusal(
      scan(),
      scan({ ...LATER, host: "other.com", url: "https://other.com" }),
    );
    expect(refusal?.code).toBe("DIFFERENT_HOST");
    expect(refusal?.message).toContain("other.com");
  });

  it("refuses a scan against itself", () => {
    expect(comparabilityRefusal(scan(), scan())?.code).toBe("SAME_JOB");
  });

  it("names the most fundamental mismatch when several apply", () => {
    const refusal = comparabilityRefusal(
      scan(),
      scan({ ...LATER, host: "other.com", status: "running", rulesetHash: "hash-b" }),
    );
    expect(refusal?.code).toBe("DIFFERENT_HOST");
  });
});

describe("a legitimate comparison", () => {
  const earlier = scan({
    results: [
      result({ pillar: "seo", state: "FAIL", checkId: "seo.title" }),
      result({ pillar: "seo", state: "PASS", checkId: "seo.canonical" }),
      result({ pillar: "a11y", state: "UNKNOWN", checkId: "a11y.contrast" }),
      result({ pillar: "security", state: "PASS", checkId: "security.hsts" }),
    ],
  });
  const later = scan({
    ...LATER,
    score: 85,
    pillars: [pillar("seo", 90), pillar("security", 55)],
    results: [
      result({ pillar: "seo", state: "PASS", checkId: "seo.title" }),
      result({ pillar: "seo", state: "PASS", checkId: "seo.canonical" }),
      result({ pillar: "a11y", state: "PASS", checkId: "a11y.contrast" }),
      result({ pillar: "security", state: "FAIL", checkId: "security.hsts" }),
      result({ pillar: "seo", state: "PASS", checkId: "seo.brand-new" }),
    ],
  });

  it("is comparable", () => {
    expect(comparabilityRefusal(earlier, later)).toBeNull();
    expect(compareScans(earlier, later).comparable).toBe(true);
    expect(compareScans(earlier, later).reason).toBeNull();
  });

  it("reports resolved and regressed checks", () => {
    const compared = compareScans(earlier, later);
    expect(compared.resolved).toEqual(["seo.title"]);
    expect(compared.regressed).toEqual(["security.hsts"]);
  });

  it("does not call a move out of UNKNOWN a fix", () => {
    const compared = compareScans(earlier, later);
    // a11y.contrast went UNKNOWN -> PASS. We learned something; the site did not
    // change. It is neither resolved nor regressed.
    expect(compared.resolved).not.toContain("a11y.contrast");
    expect(compared.regressed).not.toContain("a11y.contrast");
  });

  it("ignores a check that only exists on one side", () => {
    const compared = compareScans(earlier, later);
    expect(compared.resolved).not.toContain("seo.brand-new");
    expect(compared.regressed).not.toContain("seo.brand-new");
  });

  it("computes per-pillar deltas and leaves absent pillars null", () => {
    const compared = compareScans(earlier, later);
    const seo = compared.deltas.find((delta) => delta.pillar === "seo");
    const security = compared.deltas.find((delta) => delta.pillar === "security");
    const mobile = compared.deltas.find((delta) => delta.pillar === "mobile");
    expect(seo).toEqual({ pillar: "seo", from: 70, to: 90, delta: 20 });
    expect(security).toEqual({ pillar: "security", from: 60, to: 55, delta: -5 });
    expect(mobile).toEqual({ pillar: "mobile", from: null, to: null, delta: null });
  });

  it("a null pillar on one side yields a null delta, never a swing from zero", () => {
    const nulled = scan({ ...LATER, pillars: [pillar("seo", null), pillar("security", 60)] });
    const compared = compareScans(earlier, nulled);
    const seo = compared.deltas.find((delta) => delta.pillar === "seo");
    expect(seo?.to).toBeNull();
    expect(seo?.delta).toBeNull();
  });

  it("covers every pillar exactly once", () => {
    const compared = compareScans(earlier, later);
    const pillars = compared.deltas.map((delta) => delta.pillar);
    expect(new Set(pillars).size).toBe(pillars.length);
    expect(pillars).toContain("stack");
  });
});
