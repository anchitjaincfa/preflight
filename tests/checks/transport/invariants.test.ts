// tests/checks/transport/invariants.test.ts
// The highest-value test in this tree: run EVERY transport check against every
// snapshot shape we can think of, including one where nothing was collected at
// all, and assert the contract holds in all of them.

import { describe, expect, it } from "vitest";
import { resolveWeight } from "@/contracts/ruleset";
import type { CheckResult, ScanSnapshot } from "@/contracts/scanner";
import { TRANSPORT_CATALOG_IDS, transportChecks } from "@/lib/checks/transport";
import {
  allCapabilitiesUnavailable,
  anchor,
  image,
  makeAsset,
  makeAssetHttp,
  makeCapabilities,
  makeDns,
  makeDom,
  makeSnapshot,
  makeTls,
  script,
  stylesheet,
  UNAVAILABLE,
} from "./fixtures";

/** Every capability unavailable AND no root observation: the worst case. */
const NOTHING_COLLECTED: ScanSnapshot = makeSnapshot({
  capabilities: allCapabilitiesUnavailable(),
  root: null,
  dns: [],
  tls: [],
  assets: [],
  sampling: [],
  finalUrl: null,
});

/**
 * A snapshot with real-looking credentials planted in every place a check reads
 * from. Nothing raw from this list may ever appear in a serialised result.
 */
const PLANTED_LITERALS: readonly string[] = [
  "sk_live_51HabcdefghijklmnopQRSTUV",
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFiY2RlZmdoaWprbG1ub3AiLCJyb2xlIjoic2VydmljZV9yb2xlIiwiaWF0IjoxNzAwMDAwMDAwLCJleHAiOjIwMDAwMDAwMDB9.c2lnbmF0dXJlLXBsYWNlaG9sZGVy",
  "AKIAIOSFODNN7EXAMPLE",
  "AIzaSyA1234567890abcdefghijklmnopqrstuvw",
];

const PLANTED_SECRETS: ScanSnapshot = makeSnapshot({
  dom: makeDom({
    scripts: [
      script({
        src: null,
        defer: false,
        anchor: anchor(
          "/root/dom/scripts/0",
          "script",
          `<script>const a="${PLANTED_LITERALS[0]}";const b="${PLANTED_LITERALS[1]}";const c="${PLANTED_LITERALS[2]}";const d="${PLANTED_LITERALS[3]}";</script>`,
        ),
      }),
    ],
  }),
  assets: [
    makeAsset({
      url: `https://example.com/t.js?k=${PLANTED_LITERALS[0]}`,
      http: makeAssetHttp(`https://example.com/t.js?k=${PLANTED_LITERALS[0]}`),
    }),
  ],
});

const SNAPSHOTS: readonly { name: string; snapshot: ScanSnapshot }[] = [
  { name: "healthy site", snapshot: makeSnapshot() },
  { name: "nothing collected", snapshot: NOTHING_COLLECTED },
  { name: "root present but unparseable", snapshot: makeSnapshot({ dom: null }) },
  {
    name: "javascript shell",
    snapshot: makeSnapshot({
      dom: makeDom({ documentKind: "spa_shell", images: [], links: [], text: { textContentChars: 12, wordCount: 2, excerpt: null } }),
    }),
  },
  { name: "non-html document", snapshot: makeSnapshot({ dom: makeDom({ documentKind: "non_html" }) }) },
  {
    name: "plain http site with no headers",
    snapshot: makeSnapshot({
      headers: {},
      http: {
        requestedUrl: "http://example.com/",
        finalUrl: "http://example.com/",
        contentType: "text/plain",
      },
      finalUrl: "http://example.com/",
    }),
  },
  {
    name: "server error",
    snapshot: makeSnapshot({ http: { status: 503 }, dom: null }),
  },
  {
    name: "unhealthy everything",
    snapshot: makeSnapshot({
      http: {
        status: 200,
        timingMs: { dns: 40, connect: 90, tls: 120, ttfb: 2400, total: 3000 },
        decodedBytes: 900_000,
        wireBytes: 890_000,
        contentEncoding: null,
        redirects: [
          { from: "http://example.com/", status: 301, location: "https://example.com/", to: "https://example.com/" },
          { from: "https://example.com/", status: 301, location: "https://www.example.com/", to: "https://www.example.com/" },
          { from: "https://www.example.com/", status: 301, location: "https://www.example.com/home", to: "https://www.example.com/home" },
        ],
      },
      headers: { "content-type": ["text/html"], "set-cookie": ["sid=abc; SameSite=None; Path=/"] },
      dom: makeDom({
        scripts: [
          script({ src: "http://cdn.example.net/a.js", defer: false }),
          script({ src: "http://cdn.example.net/b.js", defer: false }),
          script({ src: "http://cdn.example.net/c.js", defer: false }),
        ],
        stylesheets: [
          stylesheet({ href: "http://cdn.example.net/1.css" }),
          stylesheet({ href: "http://cdn.example.net/2.css" }),
          stylesheet({ href: "http://cdn.example.net/3.css" }),
          stylesheet({ href: "http://cdn.example.net/4.css" }),
          stylesheet({ href: "http://cdn.example.net/5.css" }),
        ],
        images: [
          image({ src: "/a.png", width: null, height: null }),
          image({ src: "/b.png", width: null, height: null }),
          image({ src: "/c.png", width: null, height: null, loading: null }),
        ],
      }),
      dns: [makeDns("example.com", { answers: [] }), makeDns("www.example.com")],
      tls: [makeTls({ authorized: false, authorizationError: "CERT_HAS_EXPIRED", protocol: "TLSv1", validTo: "2026-08-20T00:00:00.000Z" })],
      assets: [
        makeAsset({
          url: "https://example.com/missing.js",
          http: makeAssetHttp("https://example.com/missing.js", { status: 404 }),
        }),
        makeAsset({
          url: "https://example.com/app.js.map",
          http: makeAssetHttp("https://example.com/app.js.map", { status: 200 }),
        }),
        makeAsset({
          url: "https://example.com/hero.png",
          kind: "image",
          http: makeAssetHttp("https://example.com/hero.png", {
            headers: { "content-type": ["image/png"], "content-length": ["2400000"] },
            contentType: "image/png",
          }),
        }),
      ],
    }),
  },
  {
    name: "builder subdomain",
    snapshot: makeSnapshot({
      hostname: "my-app.lovable.app",
      finalUrl: "https://my-app.lovable.app/",
    }),
  },
  {
    name: "network capabilities missing only",
    snapshot: makeSnapshot({
      capabilities: makeCapabilities({
        "dns.public": UNAVAILABLE,
        "tls.observed": UNAVAILABLE,
        "assets.sample": UNAVAILABLE,
      }),
    }),
  },
  {
    name: "assets sampled but no sampling record",
    snapshot: makeSnapshot({ sampling: [] }),
  },
  {
    name: "no assets referenced at all",
    snapshot: makeSnapshot({ assets: [] }),
  },
  { name: "planted credentials", snapshot: PLANTED_SECRETS },
];

function everyResult(): readonly { id: string; scenario: string; result: CheckResult }[] {
  return SNAPSHOTS.flatMap(({ name, snapshot }) =>
    transportChecks.map((definition) => ({
      id: definition.id,
      scenario: name,
      result: definition.evaluate(snapshot),
    })),
  );
}

describe("transport check contract invariants", () => {
  it("exports a unique check id per definition", () => {
    const ids = transportChecks.map((definition) => definition.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("covers every catalog id in this agent's scope exactly once", () => {
    const catalogIds = transportChecks.map((definition) => {
      const result = definition.evaluate(makeSnapshot());
      const item = result.evidence.find((entry) => entry.label === "Preflight catalog reference");
      const observed = item?.observed as { catalogId?: string } | undefined;
      return observed?.catalogId ?? `MISSING(${definition.id})`;
    });
    expect(new Set(catalogIds).size).toBe(catalogIds.length);
    expect([...catalogIds].sort()).toEqual([...TRANSPORT_CATALOG_IDS].sort());
  });

  it("never fails, and always gates, when nothing at all was collected", () => {
    for (const definition of transportChecks) {
      const result = definition.evaluate(NOTHING_COLLECTED);
      expect(result.state, definition.id).not.toBe("FAIL");
      if (result.state === "UNKNOWN") {
        expect(result.gate, definition.id).not.toBeNull();
        expect(result.gate.unmet.length, definition.id).toBeGreaterThan(0);
        for (const unmet of result.gate.unmet) {
          expect(unmet.reason.length, definition.id).toBeGreaterThan(3);
        }
      } else {
        expect(result.state, definition.id).toBe("NOT_APPLICABLE");
        expect(result.notApplicableReason?.length ?? 0, definition.id).toBeGreaterThan(5);
      }
    }
  });

  it("never fails on a null root, whatever the capability map claims", () => {
    // Capabilities lie (they all say AVAILABLE) but there is no root observation.
    const lying = makeSnapshot({ root: null, dns: [], tls: [], assets: [] });
    for (const definition of transportChecks) {
      const result = definition.evaluate(lying);
      expect(result.state, definition.id).not.toBe("FAIL");
    }
  });

  it("returns a well-formed result in every state, across every scenario", () => {
    for (const { id, scenario, result } of everyResult()) {
      const label = `${id} / ${scenario}`;
      expect(result.schemaVersion, label).toBe("check-result/1");
      expect(result.checkId, label).toBe(id);
      expect(result.durationMs, label).toBe(0);
      expect(result.checkVersion, label).toBeGreaterThan(0);
      expect(result.title.length, label).toBeGreaterThan(3);
      expect(result.summary.length, label).toBeGreaterThan(20);
      expect(result.whyItMatters.length, label).toBeGreaterThan(40);
      expect(result.evidence.length, label).toBeGreaterThan(0);

      if (result.state === "FAIL") {
        expect(result.fix, label).not.toBeNull();
        expect(result.confirmation, label).not.toBeNull();
        expect(result.gate, label).toBeNull();
        expect(result.fix.summary.length, label).toBeGreaterThan(10);
        expect(result.fix.precheck.length, label).toBeGreaterThan(0);
        expect(result.fix.apply.length, label).toBeGreaterThan(0);
        expect(result.fix.verify.length, label).toBeGreaterThan(0);
        expect(result.fix.rollback.length, label).toBeGreaterThan(0);
        expect(result.fix.artifactKinds.length, label).toBeGreaterThan(0);
      } else {
        expect(result.fix, label).toBeNull();
        expect(result.confirmation, label).toBeNull();
      }

      if (result.state === "UNKNOWN") {
        expect(result.gate.unmet.length, label).toBeGreaterThan(0);
      } else {
        expect(result.gate, label).toBeNull();
      }

      if (result.state === "NOT_APPLICABLE") {
        expect((result.notApplicableReason ?? "").length, label).toBeGreaterThan(5);
      } else {
        expect(result.notApplicableReason, label).toBeNull();
      }

      if (result.evidenceMode === "SAMPLED") {
        expect(result.sampling, label).not.toBeNull();
        expect(result.sampling.unit, label).toBe("asset");
      } else {
        expect(result.sampling, label).toBeNull();
      }
    }
  });

  it("gives every result the weight its severity resolves to, and info checks zero", () => {
    for (const { id, scenario, result } of everyResult()) {
      const label = `${id} / ${scenario}`;
      expect(result.weight, label).toBe(resolveWeight(result.severity));
      if (result.severity === "info") expect(result.weight, label).toBe(0);
    }
    for (const definition of transportChecks) {
      expect(definition.weight, definition.id).toBe(resolveWeight(definition.severity));
      if (definition.severity === "info") expect(definition.weight, definition.id).toBe(0);
    }
  });

  it("keeps every excerpt within 1 KiB and every check within 8 KiB", () => {
    for (const { id, scenario, result } of everyResult()) {
      const label = `${id} / ${scenario}`;
      let total = 0;
      for (const item of result.evidence) {
        const text = item.source.excerpt?.text ?? "";
        const bytes = new TextEncoder().encode(text).length;
        expect(bytes, label).toBeLessThanOrEqual(1024);
        total += bytes;
      }
      expect(total, label).toBeLessThanOrEqual(8192);
    }
  });

  it("anchors every piece of evidence to an observation and a JSON pointer", () => {
    for (const { id, scenario, result } of everyResult()) {
      const label = `${id} / ${scenario}`;
      for (const item of result.evidence) {
        expect(item.source.observationId.length, label).toBeGreaterThan(0);
        expect(item.source.jsonPointer.startsWith("/"), label).toBe(true);
        expect(item.label.length, label).toBeGreaterThan(2);
      }
    }
  });

  it("is a pure function: the same snapshot yields an identical result", () => {
    for (const { snapshot } of SNAPSHOTS) {
      for (const definition of transportChecks) {
        const first = definition.evaluate(snapshot);
        const second = definition.evaluate(snapshot);
        expect(JSON.stringify(second), definition.id).toBe(JSON.stringify(first));
      }
    }
  });

  it("only ever marks a blocker CONFIRMED, never guesses one", () => {
    for (const { id, scenario, result } of everyResult()) {
      if (result.state === "FAIL" && result.severity === "blocker") {
        expect(result.confirmation, `${id} / ${scenario}`).toBe("CONFIRMED");
      }
    }
  });

  it("never claims compliance or certainty this scan cannot support", () => {
    for (const { id, scenario, result } of everyResult()) {
      const prose = `${result.title} ${result.summary} ${result.whyItMatters}`.toLowerCase();
      for (const banned of [
        "gdpr",
        "ccpa",
        "is compliant",
        "guaranteed",
        "100% secure",
        "your uptime",
        "hacked",
        "we have been breached",
      ]) {
        expect(prose, `${id} / ${scenario} must not say "${banned}"`).not.toContain(banned);
      }
    }
  });

  it("never lets a raw credential reach a result, anywhere in the group", () => {
    for (const definition of transportChecks) {
      const serialised = JSON.stringify(definition.evaluate(PLANTED_SECRETS));
      for (const literal of PLANTED_LITERALS) {
        expect(serialised, `${definition.id} leaked a planted credential`).not.toContain(literal);
      }
    }
  });
});
