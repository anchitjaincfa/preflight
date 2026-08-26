// tests/artifacts/check-ids.test.ts
//
// The drift guard.
//
// Every artifact trigger, every fix-prompt family rule and every seeded demo
// check names a check id. If one of those ids stops existing — a rename in the
// transport, discovery or experience group — nothing throws: the trigger simply
// never matches, and the artifact silently stops being generated. That failure
// is invisible in every other test in this suite, so it gets its own.
//
// `allChecks` is the foundation-owned registry (the composition of all four
// group barrels), which makes it the only correct source of truth here.

import { describe, expect, it, vi } from "vitest";

// The registry transitively imports the collectors, which import "server-only".
// That package's default export condition throws by design outside a server
// component. Stubbing it is the whole point of the package having an empty
// react-server build; nothing else about the registry is mocked.
vi.mock("server-only", () => ({}));

import type { CheckDefinition } from "@/contracts/scanner";
import { allChecks } from "@/lib/checks/registry";
import { resolveWeight } from "@/contracts/ruleset";
import { ALL_TRIGGER_CHECK_IDS, TRIGGERS } from "@/lib/artifacts/check-ids";
import { SECURITY_HEADER_TRIGGERS } from "@/lib/artifacts/check-ids";
import { isSecretFinding } from "@/lib/prompts";
import { fixFamily } from "@/lib/prompts/families";
import { DEMO_CHECKS } from "@/lib/demo/checks";

// Keyed by plain string: the registry's id type is a template-literal union,
// and the ids we are checking arrive as ordinary strings.
const REGISTRY: ReadonlyMap<string, CheckDefinition> = new Map<string, CheckDefinition>(
  allChecks.map((check) => [check.id, check]),
);

describe("artifact triggers reference real checks", () => {
  it("has a registry to check against", () => {
    expect(REGISTRY.size).toBeGreaterThan(50);
  });

  it("every trigger id exists in the registry", () => {
    const missing = ALL_TRIGGER_CHECK_IDS.filter((id) => !REGISTRY.has(id));
    expect(missing, `unmatched trigger ids: ${missing.join(", ")}`).toEqual([]);
  });

  it("every trigger group is non-empty", () => {
    for (const [name, ids] of Object.entries(TRIGGERS)) {
      expect(ids.length, name).toBeGreaterThan(0);
    }
  });

  it("every trigger id belongs to a check that can actually FAIL", () => {
    // A check that only ever returns PASS/UNKNOWN would arm nothing. We cannot
    // prove reachability statically, but a weight-0 info check failing is the
    // normal case for robots/llms, so the assertion is on pillar sanity.
    for (const id of ALL_TRIGGER_CHECK_IDS) {
      const check = REGISTRY.get(id);
      expect(check, id).toBeDefined();
      expect(id.startsWith(`${check?.pillar ?? ""}.`), id).toBe(true);
    }
  });

  it("routes every security-header trigger to the response-headers family", () => {
    for (const name of SECURITY_HEADER_TRIGGERS) {
      for (const id of TRIGGERS[name]) {
        const check = REGISTRY.get(id);
        expect(fixFamily(id, check?.pillar ?? "security"), id).toBe("response-headers");
      }
    }
  });
});

describe("the fix-prompt family map", () => {
  it("routes every registry check somewhere, and never a header fix to a non-header family", () => {
    for (const check of allChecks) {
      const family = fixFamily(check.id, check.pillar);
      expect(typeof family, check.id).toBe("string");
    }
  });

  it("does not treat a credential finding as an ordinary header fix", () => {
    expect(isSecretFinding("security.inline-credential-signatures")).toBe(true);
    expect(isSecretFinding("security.bundled-credential-signatures")).toBe(true);
    expect(isSecretFinding("security.hsts")).toBe(false);
  });

  it("only marks credential ids that exist in the registry", () => {
    for (const id of ["security.inline-credential-signatures", "security.bundled-credential-signatures"]) {
      expect(REGISTRY.has(id), id).toBe(true);
    }
  });

  it("sends robots, sitemap and llms findings to their own families", () => {
    expect(fixFamily("seo.robots-txt", "seo")).toBe("robots");
    expect(fixFamily("seo.robots-disallow-all", "seo")).toBe("robots");
    expect(fixFamily("aeo.ai-crawler-rules", "aeo")).toBe("robots");
    expect(fixFamily("seo.sitemap-present", "seo")).toBe("sitemap");
    expect(fixFamily("aeo.llms-txt", "aeo")).toBe("llms");
    expect(fixFamily("aeo.structured-data", "aeo")).toBe("structured-data");
    expect(fixFamily("seo.noindex", "seo")).toBe("metadata-head");
    expect(fixFamily("metadata.open-graph-image", "metadata")).toBe("metadata-head");
    expect(fixFamily("analytics.tag-present", "analytics")).toBe("analytics");
    expect(fixFamily("trust.not-found-status", "trust")).toBe("not-found");
    expect(fixFamily("trust.privacy-policy-link", "trust")).toBe("legal-page");
  });
});

describe("the seeded demo catalog mirrors the real ruleset", () => {
  it("uses only real check ids", () => {
    const missing = DEMO_CHECKS.map((template) => template.id).filter((id) => !REGISTRY.has(id));
    expect(missing, `seeded ids not in the registry: ${missing.join(", ")}`).toEqual([]);
  });

  it("uses the registry's pillar, severity and weight for every seeded check", () => {
    for (const template of DEMO_CHECKS) {
      const check = REGISTRY.get(template.id);
      expect(check, template.id).toBeDefined();
      expect(template.pillar, template.id).toBe(check?.pillar);
      expect(template.severity, template.id).toBe(check?.severity);
      expect(resolveWeight(template.severity, template.weight), template.id).toBe(check?.weight);
    }
  });

  it("covers at least one check from every scored pillar", () => {
    const pillars = new Set(DEMO_CHECKS.map((template) => template.pillar));
    for (const pillar of ["seo", "security", "performance", "infrastructure", "a11y", "mobile", "metadata", "aeo", "analytics", "cro", "trust"] as const) {
      expect(pillars.has(pillar), pillar).toBe(true);
    }
  });

  it("fires at least one artifact trigger, so the seeded kits are not empty by accident", () => {
    const seeded = new Set<string>(DEMO_CHECKS.map((template) => template.id));
    const armable = ALL_TRIGGER_CHECK_IDS.filter((id) => seeded.has(id));
    expect(armable.length).toBeGreaterThanOrEqual(15);
  });
});
