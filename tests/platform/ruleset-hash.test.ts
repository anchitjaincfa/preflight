// tests/platform/ruleset-hash.test.ts — the identity of the scoring model.
import { describe, expect, it } from "vitest";

import { canonicalJson, computeRulesetHash, rulesetDescriptor } from "@/lib/scoring";
import { definition } from "./helpers";

const CHECKS = [
  definition({ id: "seo.title", pillar: "seo", severity: "critical" }),
  definition({ id: "security.hsts", pillar: "security", severity: "warning" }),
  definition({
    id: "a11y.alt-text",
    pillar: "a11y",
    severity: "blocker",
    requirements: [
      { capability: "dom.raw", whenUnavailable: "UNKNOWN" },
      { capability: "http.root", whenUnavailable: "UNKNOWN" },
    ],
  }),
];

describe("ruleset hash", () => {
  it("identical inputs produce an identical hash", () => {
    expect(computeRulesetHash(CHECKS)).toBe(computeRulesetHash(CHECKS));
  });

  it("registry ordering does not change the hash", () => {
    const reversed = [...CHECKS].reverse();
    expect(computeRulesetHash(reversed)).toBe(computeRulesetHash(CHECKS));
  });

  it("requirement ordering does not change the hash", () => {
    const swapped = CHECKS.map((check) =>
      check.id === "a11y.alt-text"
        ? { ...check, requirements: [...check.requirements].reverse() }
        : check,
    );
    expect(computeRulesetHash(swapped)).toBe(computeRulesetHash(CHECKS));
  });

  it("a version bump changes the hash", () => {
    const bumped = CHECKS.map((check) =>
      check.id === "seo.title" ? { ...check, version: 2 } : check,
    );
    expect(computeRulesetHash(bumped)).not.toBe(computeRulesetHash(CHECKS));
  });

  it("a severity change changes the hash", () => {
    const resevered = CHECKS.map((check) =>
      check.id === "security.hsts" ? { ...check, severity: "blocker" as const } : check,
    );
    expect(computeRulesetHash(resevered)).not.toBe(computeRulesetHash(CHECKS));
  });

  it("a weight change changes the hash", () => {
    const reweighted = CHECKS.map((check) =>
      check.id === "seo.title" ? { ...check, weight: 9 } : check,
    );
    expect(computeRulesetHash(reweighted)).not.toBe(computeRulesetHash(CHECKS));
  });

  it("removing a check changes the hash", () => {
    expect(computeRulesetHash(CHECKS.slice(1))).not.toBe(computeRulesetHash(CHECKS));
  });

  it("is a 64-character hex digest", () => {
    expect(computeRulesetHash(CHECKS)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("the descriptor serialises key-order independently", () => {
    const descriptor = rulesetDescriptor(CHECKS) as Record<string, unknown>;
    const shuffled = Object.fromEntries(Object.entries(descriptor).reverse());
    expect(canonicalJson(shuffled)).toBe(canonicalJson(descriptor));
  });

  it("uses the same canonical serializer as the collection layer", async () => {
    const collectors = await import("@/lib/collectors");
    expect(canonicalJson).toBe(collectors.canonicalJson);
  });
});
