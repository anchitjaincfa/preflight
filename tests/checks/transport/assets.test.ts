// tests/checks/transport/assets.test.ts — ASSET-001..007.
//
// Every non-gated result in this group must carry SAMPLED evidence and the
// sampling record, and its copy must speak about the sample rather than the site.

import { describe, expect, it } from "vitest";
import type { CheckResult, ScanSnapshot } from "@/contracts/scanner";
import { transportChecks } from "@/lib/checks/transport";
import {
  anchor,
  makeAsset,
  makeAssetHttp,
  makeAssetSampling,
  makeDom,
  makeSnapshot,
  runCheck,
  script,
  withUnavailable,
} from "./fixtures";

function run(id: string, snapshot: ScanSnapshot): CheckResult {
  return runCheck(transportChecks, id, snapshot) as CheckResult;
}

const JWT_HEADER = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9";
const JWT_SIGNATURE = "c2lnbmF0dXJlLXBsYWNlaG9sZGVy";
const ANON_JWT = `${JWT_HEADER}.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFiY2RlZmdoaWprbG1ub3AiLCJyb2xlIjoiYW5vbiIsImlhdCI6MTcwMDAwMDAwMCwiZXhwIjoyMDAwMDAwMDAwfQ.${JWT_SIGNATURE}`;

const BROKEN_ASSET = makeAsset({
  url: "https://example.com/missing.js",
  http: makeAssetHttp("https://example.com/missing.js", { status: 404 }),
});

const UNHASHED_ASSET = makeAsset({
  url: "https://example.com/site.js",
  http: makeAssetHttp("https://example.com/site.js", {
    headers: { "content-type": ["application/javascript"], "content-length": ["4096"] },
  }),
});

const HASHED_UNCACHED = makeAsset({
  url: "https://example.com/_next/static/chunks/main.4f3a9c21.js",
  http: makeAssetHttp("https://example.com/_next/static/chunks/main.4f3a9c21.js", {
    headers: { "content-type": ["application/javascript"], "content-length": ["4096"], "cache-control": ["no-cache"] },
  }),
});

function imageAsset(url: string, bytes: number, type = "image/png") {
  return makeAsset({
    url,
    kind: "image",
    http: makeAssetHttp(url, {
      headers: { "content-type": [type], "content-length": [String(bytes)] },
      contentType: type,
    }),
  });
}

describe("ASSET-001 performance.asset-reachability", () => {
  const id = "performance.asset-reachability";

  it("passes and reports SAMPLED evidence with the sampling record", () => {
    const result = run(id, makeSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.evidenceMode).toBe("SAMPLED");
    expect(result.sampling).not.toBeNull();
    expect(result.summary).toContain("sampled");
  });

  it("fails CONFIRMED on a 404 among the sample, and never says sitewide", () => {
    const result = run(id, makeSnapshot({ assets: [makeAsset(), BROKEN_ASSET] }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.summary).toContain("the sample only");
    expect(result.summary.toLowerCase()).not.toContain("sitewide");
  });

  it("is UNKNOWN when no sampled request completed", () => {
    const result = run(
      id,
      makeSnapshot({ assets: [makeAsset({ http: null, errorId: "err-9" })] }),
    );
    expect(result.state).toBe("UNKNOWN");
  });

  it("is NOT_APPLICABLE when the page references nothing to sample", () => {
    expect(run(id, makeSnapshot({ assets: [] })).state).toBe("NOT_APPLICABLE");
  });

  it("is UNKNOWN when the asset sample was never taken", () => {
    const result = run(
      id,
      makeSnapshot({ capabilities: withUnavailable("assets.sample"), assets: [], sampling: [] }),
    );
    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.unmet.map((entry) => entry.capability)).toContain("assets.sample");
  });

  it("is UNKNOWN when we have assets but no record of how they were chosen", () => {
    const result = run(id, makeSnapshot({ sampling: [] }));
    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.reason).toBe("AMBIGUOUS_EVIDENCE");
  });
});

describe("ASSET-002 performance.asset-caching", () => {
  const id = "performance.asset-caching";

  it("passes when hashed files carry a long cache", () => {
    const result = run(id, makeSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.evidenceMode).toBe("SAMPLED");
  });

  it("passes with an explanation when nothing in the sample is build-hashed", () => {
    const result = run(id, makeSnapshot({ assets: [UNHASHED_ASSET] }));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("build hash");
  });

  it("fails INFERRED when a hashed file has no long cache", () => {
    const result = run(id, makeSnapshot({ assets: [HASHED_UNCACHED] }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
  });

  it("is UNKNOWN when the sample was never taken", () => {
    expect(
      run(id, makeSnapshot({ capabilities: withUnavailable("assets.sample"), assets: [], sampling: [] })).state,
    ).toBe("UNKNOWN");
  });
});

describe("ASSET-003 performance.asset-byte-budget", () => {
  const id = "performance.asset-byte-budget";

  it("passes under the budget and says it is not total page weight", () => {
    const result = run(id, makeSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("not your total page weight");
  });

  it("fails INFERRED over the budget", () => {
    const heavy = makeAsset({
      url: "https://example.com/_next/static/chunks/big.4f3a9c21.js",
      http: makeAssetHttp("https://example.com/_next/static/chunks/big.4f3a9c21.js", {
        headers: { "content-type": ["application/javascript"], "content-length": ["3000000"] },
      }),
    });
    const result = run(id, makeSnapshot({ assets: [heavy] }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
  });

  it("is UNKNOWN when a sampled file reports no usable size", () => {
    const sizeless = makeAsset({
      url: "https://example.com/x.js",
      http: makeAssetHttp("https://example.com/x.js", {
        headers: { "content-type": ["application/javascript"] },
        decodedBytes: 0,
        wireBytes: 0,
      }),
    });
    const result = run(id, makeSnapshot({ assets: [sizeless] }));
    expect(result.state).toBe("UNKNOWN");
  });

  it("is UNKNOWN when the sample was never taken", () => {
    expect(
      run(id, makeSnapshot({ capabilities: withUnavailable("assets.sample"), assets: [], sampling: [] })).state,
    ).toBe("UNKNOWN");
  });
});

describe("ASSET-004 performance.image-weight", () => {
  const id = "performance.image-weight";

  it("passes with a note when the sample contains no images", () => {
    const result = run(id, makeSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("did not include any images");
  });

  it("passes on a reasonably sized image", () => {
    expect(run(id, makeSnapshot({ assets: [imageAsset("https://example.com/a.webp", 60_000, "image/webp")] })).state).toBe(
      "PASS",
    );
  });

  it("fails INFERRED on a very large raster image", () => {
    const result = run(id, makeSnapshot({ assets: [imageAsset("https://example.com/hero.png", 2_400_000)] }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("WebP");
  });

  it("is UNKNOWN when the sample was never taken", () => {
    expect(
      run(id, makeSnapshot({ capabilities: withUnavailable("assets.sample"), assets: [], sampling: [] })).state,
    ).toBe("UNKNOWN");
  });
});

describe("ASSET-005 security.source-maps", () => {
  const id = "security.source-maps";

  it("passes when no map is reachable", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("fails on a reachable map but calls it a disclosure decision, not a vulnerability", () => {
    const map = makeAsset({
      url: "https://example.com/app.js.map",
      http: makeAssetHttp("https://example.com/app.js.map", { status: 200 }),
    });
    const result = run(id, makeSnapshot({ assets: [map] }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("disclosure decision rather than a vulnerability");
    expect(result.whyItMatters).toContain("That is not a vulnerability");
  });

  it("passes when the referenced map returns an error", () => {
    const map = makeAsset({
      url: "https://example.com/app.js.map",
      http: makeAssetHttp("https://example.com/app.js.map", { status: 404 }),
    });
    const result = run(id, makeSnapshot({ assets: [map] }));
    expect(result.state).toBe("PASS");
  });

  it("is UNKNOWN when the sample was never taken", () => {
    expect(
      run(id, makeSnapshot({ capabilities: withUnavailable("assets.sample"), assets: [], sampling: [] })).state,
    ).toBe("UNKNOWN");
  });
});

describe("ASSET-006 security.bundled-credential-signatures", () => {
  const id = "security.bundled-credential-signatures";

  it("is UNKNOWN, never PASS, because we never read the bundle contents", () => {
    const result = run(id, makeSnapshot());
    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.summary).toContain("we do not hold the contents");
    expect(result.gate.unmet.length).toBeGreaterThan(0);
  });

  it("fails CONFIRMED and redacts when a private key appears in an asset URL", () => {
    const leaky = makeAsset({
      url: "https://example.com/track.js?key=sk_live_51HabcdefghijklmnopQRSTUV",
      http: makeAssetHttp("https://example.com/track.js?key=sk_live_51HabcdefghijklmnopQRSTUV"),
    });
    const result = run(id, makeSnapshot({ assets: [leaky] }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(JSON.stringify(result)).not.toContain("sk_live_51HabcdefghijklmnopQRSTUV");
  });

  it("does NOT fail on a Supabase anon key in an asset URL", () => {
    const anonUrl = makeAsset({
      url: `https://abcdefghij.supabase.co/rest/v1/posts?apikey=${ANON_JWT}`,
      http: makeAssetHttp(`https://abcdefghij.supabase.co/rest/v1/posts?apikey=${ANON_JWT}`),
    });
    expect(run(id, makeSnapshot({ assets: [anonUrl] })).state).not.toBe("FAIL");
  });

  it("is UNKNOWN when the sample was never taken", () => {
    expect(
      run(id, makeSnapshot({ capabilities: withUnavailable("assets.sample"), assets: [], sampling: [] })).state,
    ).toBe("UNKNOWN");
  });
});

describe("ASSET-007 security.client-config-inventory", () => {
  const id = "security.client-config-inventory";

  it("is info with weight zero and never fails", () => {
    const result = run(id, makeSnapshot());
    expect(result.severity).toBe("info");
    expect(result.weight).toBe(0);
    expect(result.state).toBe("PASS");
  });

  it("inventories a Supabase anon key as a public identifier and points at RLS", () => {
    const inline = script({
      src: null,
      defer: false,
      inlineSha256: "b".repeat(64),
      anchor: anchor(
        "/root/dom/scripts/0",
        "script",
        `<script>createClient("https://abcdefghij.supabase.co","${ANON_JWT}")</script>`,
      ),
    });
    const result = run(id, makeSnapshot({ dom: makeDom({ scripts: [inline] }) }));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("public identifiers, not secrets");
    expect(result.summary).toContain("Row Level Security");
    expect(result.whyItMatters).toContain("not a leak");
  });

  it("inventories a Firebase browser key and mentions rules, not a breach", () => {
    const inline = script({
      src: null,
      defer: false,
      inlineSha256: "c".repeat(64),
      anchor: anchor(
        "/root/dom/scripts/0",
        "script",
        '<script>const cfg={apiKey:"AIzaSyA1234567890abcdefghijklmnopqrstuvw",authDomain:"demo.firebaseapp.com"}</script>',
      ),
    });
    const result = run(id, makeSnapshot({ dom: makeDom({ scripts: [inline] }) }));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("test mode");
    expect(JSON.stringify(result)).not.toContain("AIzaSyA1234567890abcdefghijklmnopqrstuvw");
  });

  it("is UNKNOWN when the markup could not be parsed", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("dom.raw"), dom: null })).state).toBe(
      "UNKNOWN",
    );
  });
});
