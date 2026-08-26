// tests/collectors/optional.test.ts
//
// The two optional providers, plus the link/asset probes. Deterministic:
// fixtures only, frozen clock, no live network, no secrets (COMMANDMENT 19).
// `globalThis.fetch` is never reached in these tests — every optional path
// exercised here returns before it dials.

import { describe, expect, it } from "vitest";

import { deriveCapabilities } from "@/lib/collectors/capabilities";
import { collectLlm } from "@/lib/collectors/optional-llm";
import { collectPsi, extractPsi } from "@/lib/collectors/optional-psi";
import { collectRoot } from "@/lib/collectors/capture-root";
import { collectLinksAndTrust } from "@/lib/collectors/probe-links-trust";
import { collectAssetSample } from "@/lib/collectors/sample-assets";
import { makePart, nonexistentProbePath } from "@/lib/collectors/util";
import type { InventoryAsset, InventoryUrl, SnapshotPart } from "@/lib/collectors";
import { TEST_JOB, makeCtx, makeFakeFetcher } from "./fake-fetcher";

const ORIGIN = "https://example.test";

function priorParts(params: {
  readonly internalUrls?: readonly InventoryUrl[];
  readonly assets?: readonly InventoryAsset[];
}): SnapshotPart[] {
  return [
    makePart({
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
    }),
    makePart({
      stepKey: "fetch_discovery",
      status: "succeeded",
      startedAt: "2026-06-01T00:00:01.000Z",
      finishedAt: "2026-06-01T00:00:02.000Z",
      inventory: {
        internalUrls: [...(params.internalUrls ?? [])],
        assets: [...(params.assets ?? [])],
        truncated: false,
      },
    }),
  ];
}

/* ------------------------------------------------------------------ PSI */

describe("collectPsi", () => {
  it("is UNAVAILABLE / OPTIONAL_KEY_MISSING without PSI_API_KEY, and invents nothing", async () => {
    const fetcher = makeFakeFetcher({});
    const part = await collectPsi(
      makeCtx({
        stepKey: "optional_psi",
        fetcher,
        prior: priorParts({}),
        budget: { requests: 1, decodedBytes: 1024 * 1024 },
        psiApiKey: null,
      }),
    );

    expect(part.status).toBe("skipped");
    expect(part.psi).toBeNull();
    expect(part.capabilities).toEqual([
      {
        capability: "psi",
        status: {
          state: "UNAVAILABLE",
          sourceStep: "optional_psi",
          reason: "OPTIONAL_KEY_MISSING",
          errorId: null,
        },
      },
    ]);
    // Nothing was dialled — not the target, not anything else.
    expect(fetcher.calls).toHaveLength(0);
  });

  it("leaves psi UNAVAILABLE in the derived capability map", async () => {
    const part = await collectPsi(
      makeCtx({
        stepKey: "optional_psi",
        fetcher: makeFakeFetcher({}),
        prior: priorParts({}),
        psiApiKey: null,
      }),
    );
    const capabilities = deriveCapabilities([...priorParts({}), part]);
    expect(capabilities.psi.state).toBe("UNAVAILABLE");
    expect(capabilities.psi).toMatchObject({ reason: "OPTIONAL_KEY_MISSING" });
  });
});

describe("extractPsi", () => {
  const payload = {
    loadingExperience: {
      origin_fallback: true,
      metrics: {
        LARGEST_CONTENTFUL_PAINT_MS: { percentile: 3120 },
        INTERACTION_TO_NEXT_PAINT: { percentile: 240 },
        // CrUX reports CLS as an integer hundredth: 12 means 0.12.
        CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 12 },
      },
    },
    lighthouseResult: {
      lighthouseVersion: "12.2.1",
      categories: {
        performance: { score: 0.42 },
        accessibility: { score: 0.91 },
        "best-practices": { score: 0.75 },
        seo: { score: 1 },
      },
      audits: {
        "largest-contentful-paint": { numericValue: 4210.5 },
        "cumulative-layout-shift": { numericValue: 0.31 },
        "total-blocking-time": { numericValue: 730 },
        "server-response-time": { numericValue: 910 },
        "total-byte-weight": { numericValue: 4_100_000 },
        "render-blocking-resources": { numericValue: 480 },
        "unused-javascript": { numericValue: 260_000 },
        "first-contentful-paint": { numericValue: 1800 },
        "speed-index": { numericValue: 5200 },
        interactive: { numericValue: 8100 },
        viewport: { score: 1 },
        "tap-targets": { score: 0 },
        "content-width": { score: 1 },
        // `font-size` deliberately absent.
      },
    },
  };

  it("records every catalogued lab metric under the key its consumer looks up", () => {
    const psi = extractPsi(payload, "2026-06-01T00:00:03.000Z");
    expect(psi).not.toBeNull();
    if (psi === null) return;

    expect(psi.strategy).toBe("mobile");
    expect(psi.lighthouseVersion).toBe("12.2.1");
    expect(psi.performanceScore).toBe(42);
    expect(psi.metrics).toMatchObject({
      largestContentfulPaint: 4210.5,
      cumulativeLayoutShift: 0.31,
      totalBlockingTime: 730,
      serverResponseTime: 910,
      totalByteWeight: 4_100_000,
      renderBlockingResources: 480,
      unusedJavascript: 260_000,
      firstContentfulPaint: 1800,
      speedIndex: 5200,
      interactive: 8100,
    });
  });

  it("records category scores on a 0..100 scale and mobile audits by score", () => {
    const psi = extractPsi(payload, "2026-06-01T00:00:03.000Z");
    expect(psi?.metrics).toMatchObject({
      accessibilityScore: 91,
      bestPracticesScore: 75,
      seoScore: 100,
      viewport: 1,
      tapTargets: 0,
      contentWidth: 1,
    });
  });

  it("normalises CrUX CLS and flags that the field data is origin-level", () => {
    const psi = extractPsi(payload, "2026-06-01T00:00:03.000Z");
    expect(psi?.metrics).toMatchObject({
      fieldLcpMs: 3120,
      fieldInpMs: 240,
      fieldClsP75: 0.12,
      fieldDataPresent: 1,
      fieldOriginFallback: 1,
    });
  });

  it("reports an unreported metric as null, never as zero", () => {
    const psi = extractPsi(payload, "2026-06-01T00:00:03.000Z");
    expect(psi?.metrics["fontSize"]).toBeNull();
    expect(psi?.metrics["fieldTtfbMs"]).toBeNull();
  });

  it("reports no field data rather than a fabricated zero when CrUX is empty", () => {
    const psi = extractPsi(
      { lighthouseResult: { lighthouseVersion: "12.2.1", audits: {}, categories: {} } },
      "2026-06-01T00:00:03.000Z",
    );
    expect(psi?.metrics["fieldDataPresent"]).toBe(0);
    expect(psi?.metrics["fieldOriginFallback"]).toBe(0);
    expect(psi?.metrics["fieldLcpMs"]).toBeNull();
    expect(psi?.performanceScore).toBeNull();
  });

  it("returns null when the response carries no lighthouse result", () => {
    expect(extractPsi({ captchaResult: "CAPTCHA_NOT_NEEDED" }, "2026-06-01T00:00:03.000Z")).toBeNull();
  });
});

/* ------------------------------------------------------------------ LLM */

describe("collectLlm", () => {
  it("is UNAVAILABLE / OPTIONAL_KEY_MISSING without AI_GATEWAY_API_KEY", async () => {
    const fetcher = makeFakeFetcher({});
    const part = await collectLlm(
      makeCtx({
        stepKey: "optional_llm",
        fetcher,
        prior: priorParts({}),
        budget: null,
        aiGatewayApiKey: null,
      }),
    );

    expect(part.status).toBe("skipped");
    expect(part.llm).toBeNull();
    expect(part.capabilities[0]?.status).toMatchObject({
      state: "UNAVAILABLE",
      reason: "OPTIONAL_KEY_MISSING",
    });
    expect(fetcher.calls).toHaveLength(0);
  });
});

/* ------------------------------------------------- links + 404 behaviour */

describe("collectLinksAndTrust", () => {
  const LINK_COUNT = 6;
  const rootHtml =
    `<!doctype html><html lang="en"><head><title>Home</title></head><body><main><h1>Home</h1>` +
    `<p>${"Enough prose that this document classifies as contentful rather than a shell. ".repeat(6)}</p>` +
    Array.from({ length: LINK_COUNT }, (_, i) => `<a href="/page-${i}">Page ${i}</a>`).join("") +
    `</main></body></html>`;

  /** A real capture_root part, so the link population is real DOM evidence. */
  async function rootPart(): Promise<SnapshotPart> {
    const fetcher = makeFakeFetcher(
      { [`${ORIGIN}/`]: { body: rootHtml, contentType: "text/html; charset=utf-8" } },
      { fallback: { body: rootHtml } },
    );
    return collectRoot(
      makeCtx({
        stepKey: "capture_root",
        fetcher,
        budget: { requests: 6, decodedBytes: 2 * 1024 * 1024 },
      }),
    );
  }

  it("probes internal links and the seeded nonexistent path", async () => {
    const probePath = nonexistentProbePath(TEST_JOB.id);
    const fetcher = makeFakeFetcher(
      { [`${ORIGIN}${probePath}`]: { status: 404, body: "gone", contentType: "text/html" } },
      { fallback: { status: 200, body: "<html><body>ok</body></html>" } },
    );

    const part = await collectLinksAndTrust(
      makeCtx({
        stepKey: "probe_links_trust",
        fetcher,
        prior: [await rootPart(), ...priorParts({}).slice(1)],
        budget: { requests: 7, decodedBytes: 1536 * 1024 },
      }),
    );

    expect(part.status).toBe("succeeded");
    expect(part.links.length).toBeGreaterThan(0);
    expect(part.trust404).not.toBeNull();
    expect(part.trust404?.role).toBe("trust404");
    expect(part.trust404?.http.status).toBe(404);
    expect(fetcher.calls.some((call) => call.url.includes(probePath))).toBe(true);

    const meta = part.sampling.find((entry) => entry.unit === "link");
    expect(meta).toBeDefined();
    expect(meta?.seed).toBe(TEST_JOB.id);
    expect(meta?.eligible).toBe(LINK_COUNT);
    expect(meta?.completed).toBe(part.links.length);
    // The step budget is 7 requests and one is reserved for the 404 probe, so
    // the sample is honestly reported as truncated below its own limit.
    expect(meta?.limit).toBe(10);
    expect(meta?.truncated).toBe(meta !== undefined && meta.selected < LINK_COUNT);
  });

  it("records a blocked probe as an observed failure, never as a 200", async () => {
    const probePath = nonexistentProbePath(TEST_JOB.id);
    const fetcher = makeFakeFetcher(
      { [`${ORIGIN}${probePath}`]: { status: 404, body: "gone", contentType: "text/html" } },
      { fallback: { outcome: "blocked" } },
    );

    const part = await collectLinksAndTrust(
      makeCtx({
        stepKey: "probe_links_trust",
        fetcher,
        prior: [await rootPart(), ...priorParts({}).slice(1)],
        budget: { requests: 7, decodedBytes: 1536 * 1024 },
      }),
    );

    expect(part.links.length).toBeGreaterThan(0);
    for (const probe of part.links) {
      expect(probe.status).toBeNull();
      expect(probe.errorId).not.toBeNull();
    }
    const meta = part.sampling.find((entry) => entry.unit === "link");
    expect(meta?.completed).toBe(0);
    expect(meta?.failed).toBe(part.links.length);
  });

  it("stops probing when the step deadline has already passed", async () => {
    const prior = [await rootPart(), ...priorParts({}).slice(1)];
    const fetcher = makeFakeFetcher({}, { fallback: { status: 200, body: "ok" } });
    const part = await collectLinksAndTrust(
      makeCtx({
        stepKey: "probe_links_trust",
        fetcher,
        prior,
        budget: { requests: 7, decodedBytes: 1536 * 1024 },
        deadlineMs: 0,
      }),
    );

    expect(fetcher.calls).toHaveLength(0);
    expect(part.trust404).toBeNull();
    for (const entry of part.capabilities) {
      expect(entry.status.state).not.toBe("AVAILABLE");
    }
  });
});

/* ------------------------------------------------------- asset sampling */

describe("collectAssetSample", () => {
  const assets: InventoryAsset[] = [
    { url: `${ORIGIN}/a.js`, kind: "script", rank: 0 },
    { url: `${ORIGIN}/b.css`, kind: "stylesheet", rank: 1 },
  ];

  it("falls back to a capped range GET when HEAD is unsupported", async () => {
    const fetcher = makeFakeFetcher(
      {
        [`HEAD ${ORIGIN}/a.js`]: { status: 405, contentType: "text/plain" },
        [`GET ${ORIGIN}/a.js`]: {
          status: 206,
          body: "console.log(1)",
          contentType: "application/javascript",
        },
        [`HEAD ${ORIGIN}/b.css`]: { status: 200, contentType: "text/css" },
      },
      { fallback: { status: 200, body: "" } },
    );

    const part = await collectAssetSample(
      makeCtx({
        stepKey: "sample_assets",
        fetcher,
        prior: priorParts({ assets }),
        budget: { requests: 8, decodedBytes: 1024 * 1024 },
      }),
    );

    const js = part.assets.find((asset) => asset.url === `${ORIGIN}/a.js`);
    expect(js?.http?.method).toBe("GET");
    expect(js?.http?.status).toBe(206);

    const css = part.assets.find((asset) => asset.url === `${ORIGIN}/b.css`);
    expect(css?.http?.method).toBe("HEAD");

    const methods = fetcher.calls
      .filter((call) => call.url === `${ORIGIN}/a.js`)
      .map((call) => call.method);
    expect(methods).toContain("HEAD");
    expect(methods).toContain("GET");
  });

  it("is NOT_APPLICABLE, not a failure, when the document declares no assets", async () => {
    const fetcher = makeFakeFetcher({});
    const part = await collectAssetSample(
      makeCtx({
        stepKey: "sample_assets",
        fetcher,
        prior: priorParts({ assets: [] }),
        budget: { requests: 8, decodedBytes: 1024 * 1024 },
      }),
    );

    expect(fetcher.calls).toHaveLength(0);
    expect(part.assets).toHaveLength(0);
    expect(part.capabilities[0]?.status.state).not.toBe("AVAILABLE");
  });
});
