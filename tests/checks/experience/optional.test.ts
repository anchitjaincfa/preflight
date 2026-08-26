import { describe, expect, it } from "vitest";
import { optionalChecks } from "@/lib/checks/experience";
import type { Capability, CapabilityStatus, CheckResult, ScanSnapshot } from "@/contracts/scanner";
import { makeCapabilities, makeLlm, makePsi, makeSnapshot } from "./fixtures";

const PSI_IDS = optionalChecks.filter((check) => check.id.includes("psi")).map((check) => check.id);
const LLM_IDS = optionalChecks.filter((check) => check.id.includes("llm-")).map((check) => check.id);

function run(id: string, snapshot: ScanSnapshot): CheckResult {
  const definition = optionalChecks.find((candidate) => candidate.id === id);
  if (definition === undefined) throw new Error(`no check ${id}`);
  return definition.evaluate(snapshot);
}

function withProvider(
  capability: Capability,
  status: CapabilityStatus,
): Record<Capability, CapabilityStatus> {
  return makeCapabilities({ [capability]: status });
}

const AVAILABLE: CapabilityStatus = { state: "AVAILABLE", sourceStep: "optional", observationIds: ["obs-psi"] };

describe("PSI checks when PageSpeed is unavailable", () => {
  it("returns UNKNOWN — never PASS, never a number — with an OPTIONAL evidence mode", () => {
    const snapshot = makeSnapshot();
    expect(PSI_IDS.length).toBe(11);
    for (const id of PSI_IDS) {
      const result = run(id, snapshot);
      expect(result.state, id).toBe("UNKNOWN");
      expect(result.evidenceMode, id).toBe("OPTIONAL");
      expect(result.gate?.unmet.map((entry) => entry.reason), id).toContain("OPTIONAL_KEY_MISSING");
      const serialised = JSON.stringify(result.evidence);
      expect(serialised, `${id} must not invent a metric`).not.toMatch(/"normalizedValue"/u);
    }
  });

  it("stays UNKNOWN when the provider call failed rather than being unconfigured", () => {
    const snapshot = makeSnapshot({
      capabilities: withProvider("psi", {
        state: "UNAVAILABLE",
        sourceStep: "psi",
        reason: "TIMEOUT",
        errorId: "err-psi",
      }),
    });
    for (const id of PSI_IDS) {
      const result = run(id, snapshot);
      expect(result.state, id).toBe("UNKNOWN");
      expect(result.gate?.unmet.map((entry) => entry.reason), id).toContain("TIMEOUT");
    }
  });

  it("is UNKNOWN when the capability says available but no payload came back", () => {
    const snapshot = makeSnapshot({ capabilities: withProvider("psi", AVAILABLE) });
    for (const id of PSI_IDS) expect(run(id, snapshot).state, id).toBe("UNKNOWN");
  });
});

describe("PSI thresholds", () => {
  const capabilities = withProvider("psi", AVAILABLE);

  it("passes an LCP inside 2.5 s and labels it as lab data", () => {
    const snapshot = makeSnapshot({ capabilities, psi: makePsi({ largestContentfulPaint: 1800 }) });
    const result = run("performance.psi-lab-lcp", snapshot);
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("lab measurement");
  });

  it("marks LCP over 4 s critical and over 2.5 s a warning", () => {
    const warn = run("performance.psi-lab-lcp", makeSnapshot({ capabilities, psi: makePsi({ largestContentfulPaint: 3200 }) }));
    expect(warn.state).toBe("FAIL");
    expect(warn.severity).toBe("warning");
    expect(warn.weight).toBe(2);

    const critical = run("performance.psi-lab-lcp", makeSnapshot({ capabilities, psi: makePsi({ largestContentfulPaint: 5200 }) }));
    expect(critical.severity).toBe("critical");
    expect(critical.weight).toBe(5);
  });

  it("reads LCP reported in seconds as well as milliseconds", () => {
    const result = run("performance.psi-lab-lcp", makeSnapshot({ capabilities, psi: makePsi({ lcp: 5.2 }) }));
    expect(result.state).toBe("FAIL");
    expect(result.severity).toBe("critical");
  });

  it("applies the CLS and TBT thresholds from the catalog", () => {
    const cls = run("performance.psi-lab-cls", makeSnapshot({ capabilities, psi: makePsi({ cumulativeLayoutShift: 0.31 }) }));
    expect(cls.severity).toBe("critical");
    const tbt = run("performance.psi-lab-tbt", makeSnapshot({ capabilities, psi: makePsi({ totalBlockingTime: 240 }) }));
    expect(tbt.state).toBe("FAIL");
    expect(tbt.severity).toBe("warning");
  });

  it("is UNKNOWN, not PASS, when PSI ran but omitted the metric", () => {
    const result = run("performance.psi-lab-cls", makeSnapshot({ capabilities, psi: makePsi({ largestContentfulPaint: 1200 }) }));
    expect(result.state).toBe("UNKNOWN");
  });

  it("treats field CWV as field data and separates it from the lab numbers", () => {
    const good = run("performance.psi-field-cwv", makeSnapshot({ capabilities, psi: makePsi({ fieldLcpMs: 2100, fieldInpMs: 120, fieldClsP75: 0.04 }) }));
    expect(good.state).toBe("PASS");
    expect(good.summary).toContain("Real visitors");

    const poor = run("performance.psi-field-cwv", makeSnapshot({ capabilities, psi: makePsi({ fieldLcpMs: 5200 }) }));
    expect(poor.state).toBe("FAIL");
    expect(poor.confirmation).toBe("CONFIRMED");
  });

  it("is UNKNOWN when CrUX has no data for the URL", () => {
    const result = run("performance.psi-field-cwv", makeSnapshot({ capabilities, psi: makePsi({ largestContentfulPaint: 1200 }) }));
    expect(result.state).toBe("UNKNOWN");
    expect(result.summary).toContain("normal for a site that has just launched");
  });

  it("keeps PSI-001, PSI-009 and PSI-010 at weight 0", () => {
    const snapshot = makeSnapshot({ capabilities, psi: makePsi({ accessibilityScore: 0.91, tapTargets: 1 }) });
    for (const id of ["performance.psi-lighthouse-score", "a11y.psi-accessibility-score", "mobile.psi-mobile-audits"]) {
      const result = run(id, snapshot);
      expect(result.weight, id).toBe(0);
      expect(result.severity, id).toBe("info");
    }
  });
});

describe("LLM checks", () => {
  const capabilities = withProvider("llm", AVAILABLE);

  it("never contributes non-zero weight in any state", () => {
    expect(LLM_IDS.length).toBe(5);
    const snapshots = [
      makeSnapshot(),
      makeSnapshot({ capabilities, llm: makeLlm(["entity.unclear", "cta.weak", "trust.no-address", "answer.missing-faq", "llms.thin"]) }),
      makeSnapshot({ capabilities, llm: makeLlm([]) }),
    ];
    for (const snapshot of snapshots) {
      for (const id of LLM_IDS) {
        const result = run(id, snapshot);
        expect(result.weight, id).toBe(0);
        expect(result.severity, id).toBe("info");
        expect(result.state, id).not.toBe("FAIL");
      }
    }
  });

  it("is UNKNOWN and OPTIONAL when no model was configured", () => {
    for (const id of LLM_IDS) {
      const result = run(id, makeSnapshot());
      expect(result.state, id).toBe("UNKNOWN");
      expect(result.evidenceMode, id).toBe("OPTIONAL");
      expect(result.gate?.unmet.map((entry) => entry.reason), id).toContain("OPTIONAL_KEY_MISSING");
    }
  });

  it("records the model and prompt hash alongside the commentary", () => {
    const snapshot = makeSnapshot({ capabilities, llm: makeLlm(["entity.value-proposition-vague"]) });
    const result = run("aeo.llm-entity-clarity", snapshot);
    expect(result.state).toBe("PASS");
    expect(JSON.stringify(result.evidence)).toContain("promptHash");
    expect(JSON.stringify(result.evidence)).toContain("test-model-1");
  });

  it("is NOT_APPLICABLE for the llms.txt critique when there is no llms.txt", () => {
    const snapshot = makeSnapshot({ capabilities, llm: makeLlm(["llms.thin"]) });
    expect(run("aeo.llm-llms-txt-critique", snapshot).state).toBe("NOT_APPLICABLE");
  });
});
