// tests/collectors/sampling.test.ts
import { describe, expect, it } from "vitest";

import { PAGE_SAMPLE_LIMIT, collectPageSample, planSample } from "@/lib/collectors/sample-pages";
import { stratifiedAssetSelection } from "@/lib/collectors/sample-assets";
import { makePart, nonexistentProbePath } from "@/lib/collectors/util";
import type { InventoryUrl, SnapshotPart } from "@/lib/collectors";
import { makeCtx, makeFakeFetcher } from "./fake-fetcher";

const ORIGIN = "https://example.test";

function linkPopulation(count: number): InventoryUrl[] {
  return Array.from({ length: count }, (_, i) => ({
    url: `${ORIGIN}/page-${i}`,
    source: "root_link" as const,
    rank: i,
  }));
}

function priorFor(urls: readonly InventoryUrl[]): SnapshotPart[] {
  const capture = makePart({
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
  });
  const discovery = makePart({
    stepKey: "fetch_discovery",
    status: "succeeded",
    startedAt: "2026-06-01T00:00:01.000Z",
    finishedAt: "2026-06-01T00:00:02.000Z",
    inventory: { internalUrls: [...urls], assets: [], truncated: false },
  });
  return [capture, discovery];
}

describe("planSample", () => {
  it("selects everything when the population fits under the limit", () => {
    const plan = planSample({
      seed: "job_a",
      samplingId: "smp_1",
      unit: "page",
      population: linkPopulation(4),
      populationTruncated: false,
      limit: PAGE_SAMPLE_LIMIT,
    });
    expect(plan.metadata.strategy).toBe("ALL");
    expect(plan.metadata.truncated).toBe(false);
    expect(plan.selection).toHaveLength(4);
  });

  it("is deterministic: the same seed picks the same pages regardless of input order", () => {
    const population = linkPopulation(60);
    const shuffled = [...population].reverse();

    const a = planSample({
      seed: "job_a",
      samplingId: "smp_1",
      unit: "page",
      population,
      populationTruncated: false,
      limit: PAGE_SAMPLE_LIMIT,
    });
    const b = planSample({
      seed: "job_a",
      samplingId: "smp_1",
      unit: "page",
      population: shuffled,
      populationTruncated: false,
      limit: PAGE_SAMPLE_LIMIT,
    });

    expect(a.metadata.strategy).toBe("DETERMINISTIC_HASH");
    expect(a.selection.map((s) => s.url)).toEqual(b.selection.map((s) => s.url));
    expect(a.metadata.truncated).toBe(true);
    expect(a.metadata.eligible).toBe(60);
    expect(a.metadata.selected).toBe(PAGE_SAMPLE_LIMIT);
  });

  it("a different seed generally picks a different set", () => {
    const population = linkPopulation(60);
    const a = planSample({
      seed: "job_a",
      samplingId: "smp_1",
      unit: "page",
      population,
      populationTruncated: false,
      limit: PAGE_SAMPLE_LIMIT,
    });
    const b = planSample({
      seed: "job_b",
      samplingId: "smp_1",
      unit: "page",
      population,
      populationTruncated: false,
      limit: PAGE_SAMPLE_LIMIT,
    });
    expect(a.selection.map((s) => s.url)).not.toEqual(b.selection.map((s) => s.url));
  });

  it("uses the site's declared sitemap order when one exists", () => {
    const population: InventoryUrl[] = Array.from({ length: 30 }, (_, i) => ({
      url: `${ORIGIN}/s-${i}`,
      source: "sitemap" as const,
      rank: i,
    }));
    const plan = planSample({
      seed: "job_a",
      samplingId: "smp_1",
      unit: "page",
      population,
      populationTruncated: false,
      limit: PAGE_SAMPLE_LIMIT,
    });
    expect(plan.metadata.strategy).toBe("FIRST_N_CANONICAL");
    expect(plan.selection[0]?.url).toBe(`${ORIGIN}/s-0`);
    expect(plan.selection[9]?.url).toBe(`${ORIGIN}/s-9`);
  });

  it("reports an unknown population when the inventory itself was truncated", () => {
    const plan = planSample({
      seed: "job_a",
      samplingId: "smp_1",
      unit: "page",
      population: linkPopulation(20),
      populationTruncated: true,
      limit: PAGE_SAMPLE_LIMIT,
    });
    expect(plan.metadata.populationKnown).toBe(false);
    expect(plan.metadata.populationTotal).toBeNull();
    expect(plan.metadata.truncated).toBe(true);
  });
});

describe("collectPageSample", () => {
  const html = `<!doctype html><html lang="en"><head><title>p</title></head>
<body><main><h1>p</h1><p>${"Copy that keeps this page contentful for classification. ".repeat(10)}</p></main></body></html>`;

  it("samples pages and emits complete sampling metadata", async () => {
    const fetcher = makeFakeFetcher({}, { fallback: { body: html } });
    const part = await collectPageSample(
      makeCtx({
        stepKey: "sample_pages",
        fetcher,
        prior: priorFor(linkPopulation(4)),
        budget: { requests: 12, decodedBytes: 2 * 1024 * 1024 },
      }),
    );

    expect(part.status).toBe("succeeded");
    expect(part.pages).toHaveLength(4);
    const meta = part.sampling[0];
    expect(meta).toMatchObject({
      unit: "page",
      strategy: "ALL",
      seed: "job_0123456789abcdef",
      eligible: 4,
      selected: 4,
      attempted: 4,
      completed: 4,
      failed: 0,
      limit: 10,
      truncated: false,
    });
    expect(part.pages.every((p) => p.sampleId === meta?.id)).toBe(true);
  });

  it("stops mid-step when the request budget runs out, and says so", async () => {
    const fetcher = makeFakeFetcher({}, { fallback: { body: html } });
    const part = await collectPageSample(
      makeCtx({
        stepKey: "sample_pages",
        fetcher,
        prior: priorFor(linkPopulation(8)),
        budget: { requests: 3, decodedBytes: 2 * 1024 * 1024 },
      }),
    );

    expect(fetcher.calls).toHaveLength(3);
    expect(part.pages).toHaveLength(3);
    const meta = part.sampling[0];
    expect(meta?.selected).toBe(8);
    expect(meta?.attempted).toBe(3);
    expect(meta?.completed).toBe(3);
    expect(meta?.truncated).toBe(true);
    expect(part.notes.join(" ")).toContain("budget");
    expect(part.capabilities[0]?.status.state).toBe("AVAILABLE");
  });

  it("stops when the deadline is reached before any request", async () => {
    const fetcher = makeFakeFetcher({}, { fallback: { body: html } });
    const part = await collectPageSample(
      makeCtx({
        stepKey: "sample_pages",
        fetcher,
        prior: priorFor(linkPopulation(4)),
        deadlineMs: 100,
      }),
    );
    expect(fetcher.calls).toHaveLength(0);
    expect(part.capabilities[0]?.status).toMatchObject({
      state: "UNAVAILABLE",
      reason: "TIMEOUT",
    });
  });

  it("is NOT_APPLICABLE, not a failure, when there are no internal pages", async () => {
    const fetcher = makeFakeFetcher({}, { fallback: { body: html } });
    const part = await collectPageSample(
      makeCtx({ stepKey: "sample_pages", fetcher, prior: priorFor([]) }),
    );
    expect(part.status).toBe("succeeded");
    expect(part.capabilities[0]?.status.state).toBe("NOT_APPLICABLE");
    expect(fetcher.calls).toHaveLength(0);
  });

  it("fails honestly when every sampled page errors", async () => {
    const fetcher = makeFakeFetcher({}, { fallback: { outcome: "error" } });
    const part = await collectPageSample(
      makeCtx({ stepKey: "sample_pages", fetcher, prior: priorFor(linkPopulation(3)) }),
    );
    expect(part.status).toBe("failed");
    expect(part.pages).toHaveLength(0);
    expect(part.capabilities[0]?.status).toMatchObject({
      state: "UNAVAILABLE",
      reason: "FETCH_FAILED",
    });
    expect(part.sampling[0]?.failed).toBe(3);
  });
});

describe("stratifiedAssetSelection", () => {
  it("spreads the sample across asset kinds instead of one dominant kind", () => {
    const assets = [
      ...Array.from({ length: 40 }, (_, i) => ({
        url: `${ORIGIN}/img-${i}.png`,
        kind: "image" as const,
        rank: i,
      })),
      { url: `${ORIGIN}/a.js`, kind: "script" as const, rank: 40 },
      { url: `${ORIGIN}/b.js`, kind: "script" as const, rank: 41 },
      { url: `${ORIGIN}/s.css`, kind: "stylesheet" as const, rank: 42 },
    ];
    const selection = stratifiedAssetSelection("job_a", assets, 6);
    expect(selection).toHaveLength(6);
    expect(selection.filter((a) => a.kind === "script")).toHaveLength(2);
    expect(selection.filter((a) => a.kind === "stylesheet")).toHaveLength(1);
    expect(selection.filter((a) => a.kind === "image")).toHaveLength(3);
  });

  it("is deterministic for a given seed", () => {
    const assets = Array.from({ length: 30 }, (_, i) => ({
      url: `${ORIGIN}/img-${i}.png`,
      kind: "image" as const,
      rank: i,
    }));
    const a = stratifiedAssetSelection("job_a", assets, 5).map((x) => x.url);
    const b = stratifiedAssetSelection("job_a", [...assets].reverse(), 5).map((x) => x.url);
    expect(a).toEqual(b);
  });
});

describe("nonexistentProbePath", () => {
  it("is seeded, stable and obviously synthetic", () => {
    const a = nonexistentProbePath("job_a");
    expect(a).toBe(nonexistentProbePath("job_a"));
    expect(a).not.toBe(nonexistentProbePath("job_b"));
    expect(a.startsWith("/preflight-404-probe-")).toBe(true);
  });
});
