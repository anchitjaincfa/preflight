// tests/checks/discovery/invariants.test.ts
// The contract-level guarantees, asserted across every check in the group and
// every shape of snapshot we can construct — including the two that break naive
// checks: all capabilities UNAVAILABLE, and `root: null`.

import { describe, expect, it } from "vitest";
import { resolveWeight } from "@/contracts/ruleset";
import { discoveryChecks } from "@/lib/checks/discovery";
import type { CheckResult, ScanSnapshot } from "@/contracts/scanner";
import {
  ORIGIN,
  allCapabilitiesNotApplicable,
  allCapabilitiesUnavailable,
  jsonLd,
  llmsResource,
  makeAsset,
  makeCapabilities,
  makeDom,
  makeFullSnapshot,
  makeProbe,
  makeSamplePage,
  makeSnapshot,
  manifestResource,
  meta,
  relLink,
  robotsResource,
  sitemapResource,
} from "./fixtures";

const CATALOG_IDS = [
  "AEO-001", "AEO-002", "AEO-003", "AEO-004", "AEO-005",
  "ANA-001", "ANA-002", "ANA-003",
  "LINK-001", "LINK-002", "LINK-003", "LINK-004",
  "LLMS-001", "LLMS-002",
  "MANIFEST-001", "MANIFEST-002",
  "ROBOTS-001", "ROBOTS-002", "ROBOTS-003",
  "SEO-001", "SEO-002", "SEO-003", "SEO-004", "SEO-005",
  "SEO-006", "SEO-007", "SEO-008", "SEO-009",
  "SITEMAP-001", "SITEMAP-002", "SITEMAP-003",
  "SOC-001", "SOC-002", "SOC-003", "SOC-004", "SOC-005",
  "SOCIAL-001",
];

/** Deliberately hostile snapshots. Nothing here may produce a FAIL from absence. */
const EMPTY_EVIDENCE_SNAPSHOTS: readonly ScanSnapshot[] = [
  makeSnapshot({ capabilities: allCapabilitiesUnavailable(), root: null }),
  makeSnapshot({ capabilities: allCapabilitiesUnavailable() }),
  makeSnapshot({ root: null }),
  makeSnapshot({ capabilities: allCapabilitiesNotApplicable(), root: null }),
];

const ALL_SNAPSHOTS: readonly ScanSnapshot[] = [
  ...EMPTY_EVIDENCE_SNAPSHOTS,
  makeSnapshot(),
  makeFullSnapshot(),
  makeSnapshot({ dom: null }),
  makeSnapshot({ dom: makeDom({ documentKind: "spa_shell", links: [], headings: [], jsonLd: [] }) }),
  makeSnapshot({ dom: makeDom({ documentKind: "non_html" }) }),
  // A site that gets a lot wrong at once.
  makeFullSnapshot({
    dom: makeDom({
      titles: [],
      metas: [meta("robots", "noindex")],
      headings: [{ level: 3, text: "", anchor: { observationId: "obs-root", jsonPointer: "/root/dom/headings/0", locator: "body > h3", excerpt: null } }],
      links: [relLink(["canonical"], "https://other.example.org/"), relLink(["canonical"], `${ORIGIN}/x`)],
      scripts: [],
      jsonLd: [jsonLd(null, [], "Unexpected token }"), jsonLd({ "@type": "Product" }, ["Product"])],
      landmarks: {},
    }),
    robots: robotsResource("User-agent: *\nDisallow: /\n"),
    sitemap: sitemapResource(["https://elsewhere.example.net/a"], { parseErrors: ["urlset declared no usable <loc> entries"] }),
    llms: llmsResource({ status: 404 }),
    manifest: manifestResource(null),
    pages: [
      makeSamplePage({ id: "obs-p1", url: `${ORIGIN}/a`, title: "Same", canonical: `${ORIGIN}/`, robotsMeta: "noindex" }),
      makeSamplePage({ id: "obs-p2", url: `${ORIGIN}/b`, title: "Same", canonical: `${ORIGIN}/` }),
    ],
    links: [makeProbe({ id: "obs-l1", targetUrl: `${ORIGIN}/dead`, status: 500 })],
    assets: [makeAsset({ url: `${ORIGIN}/og.png`, status: 404, contentType: "text/html" })],
  }),
  // A manifest that is declared and healthy.
  makeFullSnapshot({
    dom: makeDom({ links: [...makeDom().links, relLink(["manifest"], "/manifest.webmanifest")] }),
    manifest: manifestResource({
      name: "Acme",
      short_name: "Acme",
      start_url: "/",
      display: "standalone",
      icons: [
        { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
    }),
  }),
  // Only some capabilities present.
  makeSnapshot({
    capabilities: makeCapabilities({
      robots: { state: "UNAVAILABLE", sourceStep: "fetch_policies", reason: "TIMEOUT", errorId: "e1" },
      sitemap: { state: "UNAVAILABLE", sourceStep: "fetch_discovery", reason: "UPSTREAM_STEP_FAILED", errorId: "e2" },
      llms: { state: "NOT_APPLICABLE", reason: "no llms.txt lookup was attempted" },
      manifest: { state: "NOT_APPLICABLE", reason: "the page declares no manifest" },
      "pages.sample": { state: "NOT_APPLICABLE", reason: "no internal pages beyond the root were discovered" },
      "links.sample": { state: "NOT_APPLICABLE", reason: "no internal links were discovered" },
      "assets.sample": { state: "UNAVAILABLE", sourceStep: "sample_assets", reason: "BUDGET_EXHAUSTED", errorId: "e3" },
    }),
  }),
];

function everyResult(): readonly { id: string; snapshotIndex: number; result: CheckResult }[] {
  return ALL_SNAPSHOTS.flatMap((snapshot, snapshotIndex) =>
    discoveryChecks.map((definition) => ({
      id: definition.id,
      snapshotIndex,
      result: definition.evaluate(snapshot),
    })),
  );
}

describe("discovery check registry", () => {
  it("exports one definition per catalog check, with unique ids", () => {
    const ids = discoveryChecks.map((definition) => definition.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(CATALOG_IDS.length);
  });

  it("covers every catalog id owned by this agent exactly once", () => {
    const snapshot = makeFullSnapshot();
    const catalogIds = discoveryChecks.flatMap((definition) => {
      const result = definition.evaluate(snapshot);
      const item = result.evidence.find((entry) => entry.label === "Preflight catalog reference");
      const observed = item?.observed as { catalogId?: string } | undefined;
      return observed?.catalogId === undefined ? [] : [observed.catalogId];
    });
    expect(new Set(catalogIds).size).toBe(catalogIds.length);
    expect([...catalogIds].sort()).toEqual([...CATALOG_IDS].sort());
  });

  it("declares a weight matching resolveWeight(severity)", () => {
    for (const definition of discoveryChecks) {
      expect(definition.weight, definition.id).toBe(resolveWeight(definition.severity));
    }
  });

  it("gives every info check weight 0, so the registry will load it", () => {
    for (const definition of discoveryChecks) {
      if (definition.severity === "info") expect(definition.weight, definition.id).toBe(0);
    }
  });

  it("declares at least one capability requirement per check", () => {
    for (const definition of discoveryChecks) {
      expect(definition.requirements.length, definition.id).toBeGreaterThan(0);
    }
  });
});

describe("check contract invariants", () => {
  it("returns a well-formed result in every state", () => {
    for (const { id, snapshotIndex, result } of everyResult()) {
      const label = `${id} @ snapshot ${snapshotIndex}`;
      expect(result.schemaVersion, label).toBe("check-result/1");
      expect(result.durationMs, label).toBe(0);
      expect(result.weight, label).toBe(resolveWeight(result.severity));
      expect(result.title.length, label).toBeGreaterThan(3);
      expect(result.summary.length, label).toBeGreaterThan(20);
      expect(result.whyItMatters.length, label).toBeGreaterThan(40);
      expect(result.evidence.length, label).toBeGreaterThan(0);
      expect(result.evidence[0]?.label, label).toBe("Preflight catalog reference");

      if (result.state === "FAIL") {
        expect(result.fix, label).not.toBeNull();
        expect(result.confirmation, label).not.toBeNull();
        expect(result.fix.precheck.length, label).toBeGreaterThan(0);
        expect(result.fix.apply.length, label).toBeGreaterThan(0);
        expect(result.fix.verify.length, label).toBeGreaterThan(0);
        expect(result.fix.rollback.length, label).toBeGreaterThan(0);
        expect(result.gate, label).toBeNull();
      } else {
        expect(result.fix, label).toBeNull();
      }

      if (result.state === "UNKNOWN") {
        expect(result.gate.unmet.length, label).toBeGreaterThan(0);
        for (const unmet of result.gate.unmet) {
          expect(unmet.reason.length, label).toBeGreaterThan(3);
        }
      }
      if (result.state === "NOT_APPLICABLE") {
        expect(result.notApplicableReason.length, label).toBeGreaterThan(5);
      }
      if (result.evidenceMode === "SAMPLED") {
        expect(result.sampling, label).not.toBeNull();
      } else {
        expect(result.sampling, label).toBeNull();
      }
    }
  });

  it("never fails for missing evidence, and always populates the gate instead", () => {
    for (const snapshot of EMPTY_EVIDENCE_SNAPSHOTS) {
      for (const definition of discoveryChecks) {
        const result = definition.evaluate(snapshot);
        expect(result.state, definition.id).not.toBe("FAIL");
        if (result.state === "UNKNOWN") {
          expect(result.gate.unmet.length, definition.id).toBeGreaterThan(0);
        } else {
          expect(["UNKNOWN", "NOT_APPLICABLE", "PASS"], definition.id).toContain(result.state);
        }
      }
    }
  });

  it("gates to UNKNOWN with a populated gate when every capability is UNAVAILABLE", () => {
    const snapshot = makeSnapshot({ capabilities: allCapabilitiesUnavailable(), root: null });
    for (const definition of discoveryChecks) {
      const result = definition.evaluate(snapshot);
      expect(result.state, definition.id).toBe("UNKNOWN");
      if (result.state !== "UNKNOWN") continue;
      expect(result.gate.unmet.length, definition.id).toBeGreaterThan(0);
    }
  });

  it("is a pure function: the same snapshot always yields the same result", () => {
    const snapshot = makeFullSnapshot();
    for (const definition of discoveryChecks) {
      const first = JSON.stringify(definition.evaluate(snapshot));
      const second = JSON.stringify(definition.evaluate(snapshot));
      expect(second, definition.id).toBe(first);
    }
  });

  it("does not mutate the snapshot it is given", () => {
    const snapshot = makeFullSnapshot();
    const before = JSON.stringify(snapshot);
    for (const definition of discoveryChecks) definition.evaluate(snapshot);
    expect(JSON.stringify(snapshot)).toBe(before);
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

  it("anchors every evidence item to an observation and a JSON pointer", () => {
    for (const { id, result } of everyResult()) {
      for (const item of result.evidence) {
        expect(item.source.observationId.length, id).toBeGreaterThan(0);
        expect(item.source.jsonPointer.startsWith("/"), `${id}: ${item.source.jsonPointer}`).toBe(true);
      }
    }
  });

  it("only ever caps the headline from a CONFIRMED blocker", () => {
    // Sanity check on our own severities: exactly two blockers, both of which
    // must be CONFIRMED when they fail (they are read straight off a response).
    const blockers = discoveryChecks.filter((definition) => definition.severity === "blocker");
    expect(blockers.map((definition) => definition.id).sort()).toEqual([
      "seo.noindex",
      "seo.robots-disallow-all",
    ]);
    for (const { id, result } of everyResult()) {
      if (result.severity !== "blocker" || result.state !== "FAIL") continue;
      expect(result.confirmation, id).toBe("CONFIRMED");
    }
  });

  it("never claims legal compliance or a guarantee", () => {
    for (const { id, result } of everyResult()) {
      const prose = `${result.title} ${result.summary} ${result.whyItMatters}`.toLowerCase();
      for (const banned of ["gdpr", "ccpa", "is compliant", "guaranteed", "sitewide", "we guarantee"]) {
        expect(prose, `${id} must not say "${banned}"`).not.toContain(banned);
      }
    }
  });

  it("keeps info-severity checks out of the score in every state", () => {
    for (const { id, result } of everyResult()) {
      if (result.severity === "info") expect(result.weight, id).toBe(0);
    }
  });
});
