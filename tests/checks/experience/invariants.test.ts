import { describe, expect, it } from "vitest";
import { experienceChecks, optionalChecks } from "@/lib/checks/experience";
import { resolveWeight } from "@/contracts/ruleset";
import type { CheckResult, ScanSnapshot } from "@/contracts/scanner";
import {
  allCapabilitiesUnavailable,
  control,
  form,
  image,
  link,
  makeCapabilities,
  makeDom,
  makeLlm,
  makePsi,
  makeSnapshot,
  makeTrust404,
} from "./fixtures";

const ALL = [...experienceChecks, ...optionalChecks];

const SNAPSHOTS: readonly ScanSnapshot[] = [
  makeSnapshot(),
  makeSnapshot({ capabilities: allCapabilitiesUnavailable(), root: null }),
  makeSnapshot({ dom: null }),
  makeSnapshot({ dom: makeDom({ documentKind: "spa_shell", links: [], images: [], forms: [] }) }),
  makeSnapshot({ dom: makeDom({ documentKind: "non_html" }) }),
  makeSnapshot({
    dom: makeDom({
      images: [image({ alt: null })],
      forms: [form({ controls: [control({ labelText: null, accessibleName: null })] })],
      links: [link({ text: "Get started", hrefRaw: "#", hrefResolved: null })],
      landmarks: {},
    }),
    trust404: makeTrust404(200),
  }),
  makeSnapshot({
    capabilities: makeCapabilities({
      psi: { state: "AVAILABLE", sourceStep: "psi", observationIds: ["obs-psi"] },
      llm: { state: "AVAILABLE", sourceStep: "llm", observationIds: ["obs-llm"] },
    }),
    psi: makePsi({ largestContentfulPaint: 6100, cumulativeLayoutShift: 0.4, totalBlockingTime: 900, fieldLcpMs: 4400 }),
    llm: makeLlm(["entity.vague", "cta.weak", "trust.thin", "answer.gap", "llms.missing"]),
  }),
];

function everyResult(): readonly { id: string; result: CheckResult }[] {
  return SNAPSHOTS.flatMap((snapshot) =>
    ALL.map((definition) => ({ id: definition.id, result: definition.evaluate(snapshot) })),
  );
}

describe("check contract invariants", () => {
  it("uses unique check ids across the group", () => {
    const ids = ALL.map((definition) => definition.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("covers every catalog id owned by this agent exactly once", () => {
    const catalogIds = ALL.flatMap((definition) => {
      const result = definition.evaluate(makeSnapshot());
      const item = result.evidence.find((entry) => entry.label === "Preflight catalog reference");
      const observed = item?.observed as { catalogId?: string } | undefined;
      return observed?.catalogId === undefined ? [] : [observed.catalogId];
    });
    expect(new Set(catalogIds).size).toBe(catalogIds.length);
    expect(catalogIds.sort()).toEqual(
      [
        "A11Y-001", "A11Y-002", "A11Y-003", "A11Y-004", "A11Y-005", "A11Y-006",
        "CRO-001", "CRO-002", "CRO-003",
        "LLM-001", "LLM-002", "LLM-003", "LLM-004", "LLM-005",
        "MOB-001",
        "PSI-001", "PSI-002", "PSI-003", "PSI-004", "PSI-005", "PSI-006",
        "PSI-007", "PSI-008", "PSI-009", "PSI-010", "PSI-011",
        "STACK-001",
        "TRUST-001", "TRUST-002", "TRUST-003", "TRUST-004", "TRUST-404",
      ].sort(),
    );
  });

  it("returns a well-formed result in every state", () => {
    for (const { id, result } of everyResult()) {
      expect(result.schemaVersion, id).toBe("check-result/1");
      expect(result.durationMs, id).toBe(0);
      expect(result.weight, id).toBe(resolveWeight(result.severity));
      expect(result.title.length, id).toBeGreaterThan(3);
      expect(result.summary.length, id).toBeGreaterThan(20);
      expect(result.whyItMatters.length, id).toBeGreaterThan(40);
      expect(result.sampling, id).toBeNull();
      expect(result.evidence.length, id).toBeGreaterThan(0);

      if (result.state === "FAIL") {
        expect(result.fix, id).not.toBeNull();
        expect(result.confirmation, id).not.toBeNull();
        expect(result.fix.precheck.length, id).toBeGreaterThan(0);
        expect(result.fix.apply.length, id).toBeGreaterThan(0);
        expect(result.fix.verify.length, id).toBeGreaterThan(0);
        expect(result.fix.rollback.length, id).toBeGreaterThan(0);
      } else {
        expect(result.fix, id).toBeNull();
      }

      if (result.state === "UNKNOWN") expect(result.gate.unmet.length, id).toBeGreaterThan(0);
      if (result.state === "NOT_APPLICABLE") expect(result.notApplicableReason?.length, id).toBeGreaterThan(5);
    }
  });

  it("keeps every excerpt within 1 KiB and every check within 8 KiB", () => {
    for (const { id, result } of everyResult()) {
      let total = 0;
      for (const item of result.evidence) {
        const text = item.source.excerpt?.text ?? "";
        const bytes = new TextEncoder().encode(text).length;
        expect(bytes, id).toBeLessThanOrEqual(1024);
        total += bytes;
      }
      expect(total, id).toBeLessThanOrEqual(8192);
    }
  });

  it("gives info-severity checks zero weight so they cannot move the score", () => {
    for (const { id, result } of everyResult()) {
      if (result.severity === "info") expect(result.weight, id).toBe(0);
    }
  });

  it("marks every optional-provider result as OPTIONAL evidence", () => {
    for (const snapshot of SNAPSHOTS) {
      for (const definition of optionalChecks) {
        expect(definition.evaluate(snapshot).evidenceMode, definition.id).toBe("OPTIONAL");
      }
    }
  });

  it("marks every deterministic HTML result as AUTOMATED evidence", () => {
    for (const snapshot of SNAPSHOTS) {
      for (const definition of experienceChecks) {
        expect(definition.evaluate(snapshot).evidenceMode, definition.id).toBe("AUTOMATED");
      }
    }
  });

  it("never claims compliance anywhere in the group's copy", () => {
    for (const { id, result } of everyResult()) {
      const prose = `${result.title} ${result.summary} ${result.whyItMatters}`.toLowerCase();
      for (const banned of ["gdpr", "ccpa", "is compliant", "compliance verdict", "guaranteed"]) {
        expect(prose, `${id} must not say "${banned}"`).not.toContain(banned);
      }
    }
  });
});
