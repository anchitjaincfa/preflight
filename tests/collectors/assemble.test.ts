// tests/collectors/assemble.test.ts
import { describe, expect, it } from "vitest";

import { PART_BYTES_LIMIT } from "@/contracts/jobs";
import {
  assembleSnapshot,
  canonicalJson,
  enforcePartLimit,
  snapshotHash,
} from "@/lib/collectors/assemble";
import { deriveCapabilities } from "@/lib/collectors/capabilities";
import { collectRoot } from "@/lib/collectors/capture-root";
import { runCollector } from "@/lib/collectors";
import { byteLength, makePart } from "@/lib/collectors/util";
import type { SnapshotPart } from "@/lib/collectors";
import { TEST_JOB, makeCtx, makeFakeFetcher } from "./fake-fetcher";

const RULESET = { id: "preflight-core", semver: "1.0.0", hash: "ruleset-hash-test" };

const GOLDEN_SNAPSHOT_HASH =
  "5bed4d8ef23392fb9ecd94ea217afcf8bcf2039de435803fca3063d8c7d73d4f";

const HTML = `<!doctype html><html lang="en"><head><title>Acme</title>
<meta name="description" content="d"><link rel="canonical" href="https://example.test/">
</head><body><main><h1>Acme</h1><p>${"Widgets, shipped weekly, for teams who care. ".repeat(12)}</p>
<a href="/pricing">Pricing</a></main></body></html>`;

async function rootPart(): Promise<SnapshotPart> {
  const fetcher = makeFakeFetcher({ "https://example.test/": { body: HTML } });
  return collectRoot(
    makeCtx({
      stepKey: "capture_root",
      fetcher,
      budget: { requests: 6, decodedBytes: 2 * 1024 * 1024 },
    }),
  );
}

function samplePart(): SnapshotPart {
  return makePart({
    stepKey: "sample_pages",
    status: "succeeded",
    startedAt: "2026-06-01T00:00:02.000Z",
    finishedAt: "2026-06-01T00:00:03.000Z",
    sampling: [
      {
        id: "smp_pages",
        unit: "page",
        strategy: "ALL",
        seed: TEST_JOB.id,
        populationKnown: true,
        populationTotal: 1,
        eligible: 1,
        selected: 1,
        attempted: 1,
        completed: 1,
        failed: 0,
        limit: 10,
        truncated: false,
        selectionNote: "all 1 discovered internal urls were selected",
      },
    ],
    budgetUsed: { requests: 1, decodedBytes: 2_048 },
  });
}

describe("assembleSnapshot", () => {
  it("is byte-stable across repeated runs and across part ordering", async () => {
    const parts = [await rootPart(), samplePart()];
    const a = assembleSnapshot({
      job: TEST_JOB,
      ruleset: RULESET,
      scannerBuildSha: "abc123",
      parts,
    });
    const b = assembleSnapshot({
      job: TEST_JOB,
      ruleset: RULESET,
      scannerBuildSha: "abc123",
      parts: [...parts].reverse(),
    });
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(snapshotHash(a)).toBe(snapshotHash(b));
  });

  /**
   * A frozen golden hash. Every input here is fixed (frozen clock, fixed job
   * id, fixed fixture), so this value may only change when the snapshot SHAPE
   * changes — which is a breaking change for every check that reads it.
   * If this fails, decide deliberately; do not just paste the new hash.
   */
  it("hashes to the frozen golden value", async () => {
    const snapshot = assembleSnapshot({
      job: TEST_JOB,
      ruleset: RULESET,
      scannerBuildSha: "abc123",
      parts: [await rootPart(), samplePart()],
    });
    expect(snapshotHash(snapshot)).toBe(GOLDEN_SNAPSHOT_HASH);
  });

  it("rehydrates from persisted json to the same canonical snapshot", async () => {
    const parts = [await rootPart(), samplePart()];
    const inProcess = assembleSnapshot({
      job: TEST_JOB,
      ruleset: RULESET,
      scannerBuildSha: "abc123",
      parts,
    });
    const rehydrated = assembleSnapshot({
      job: TEST_JOB,
      ruleset: RULESET,
      scannerBuildSha: "abc123",
      parts: parts.map((part) => JSON.parse(JSON.stringify(part)) as SnapshotPart),
    });
    expect(snapshotHash(rehydrated)).toBe(snapshotHash(inProcess));
  });

  it("produces a fully populated, contract-shaped snapshot", async () => {
    const snapshot = assembleSnapshot({
      job: TEST_JOB,
      ruleset: RULESET,
      scannerBuildSha: "abc123",
      parts: [await rootPart(), samplePart()],
    });

    expect(snapshot.schemaVersion).toBe("scan-snapshot/1");
    expect(snapshot.build.evidenceSchema).toBe("scan-snapshot/1");
    expect(snapshot.budgets.requestsLimit).toBe(40);
    expect(snapshot.budgets.decodedBytesLimit).toBe(8388608);
    expect(snapshot.budgets.requestsUsed).toBe(2);
    expect(snapshot.target.asciiHostname).toBe("example.test");
    expect(Object.keys(snapshot.capabilities)).toHaveLength(18);
    expect(snapshot.resources.robots).toBeNull();
    expect(snapshot.samples.pages).toEqual([]);
    expect(snapshot.optional.psi).toBeNull();
    expect(snapshot.optional.llm).toBeNull();
  });

  it("rebases dom json pointers onto the assembled snapshot", async () => {
    const snapshot = assembleSnapshot({
      job: TEST_JOB,
      ruleset: RULESET,
      scannerBuildSha: "abc123",
      parts: [await rootPart()],
    });
    const pointer = snapshot.root?.dom?.metas[0]?.anchor.jsonPointer ?? "";
    expect(pointer.startsWith("/root/dom/metas/")).toBe(true);
  });

  it("emits no undefined anywhere in the serialized snapshot", async () => {
    const snapshot = assembleSnapshot({
      job: TEST_JOB,
      ruleset: RULESET,
      scannerBuildSha: "abc123",
      parts: [await rootPart(), samplePart()],
    });
    expect(canonicalJson(snapshot)).not.toContain("undefined");
    // Round-trips through JSON without loss.
    expect(JSON.parse(canonicalJson(snapshot))).toBeTruthy();
  });
});

describe("enforcePartLimit", () => {
  it("leaves a small part untouched", () => {
    const part = samplePart();
    expect(enforcePartLimit(part)).toEqual(part);
  });

  it("brings an oversized part under the 512 KiB cap and records the truncation", () => {
    // 5,000 realistically long sitemap URLs: comfortably over PART_BYTES_LIMIT.
    const segment = "product-category-with-a-long-descriptive-slug";
    const urls = Array.from(
      { length: 5_000 },
      (_, i) => `https://example.test/${segment}/${segment}/${segment}/item-${i}`,
    );
    const oversized = makePart({
      stepKey: "fetch_discovery",
      status: "succeeded",
      startedAt: "2026-06-01T00:00:00.000Z",
      finishedAt: "2026-06-01T00:00:01.000Z",
      resources: [
        {
          slot: "sitemap",
          observation: {
            id: "res_sitemap",
            kind: "sitemap",
            http: {
              id: "http_sitemap",
              requestedUrl: "https://example.test/sitemap.xml",
              finalUrl: "https://example.test/sitemap.xml",
              method: "GET",
              status: 200,
              headers: { "content-type": ["application/xml"] },
              remoteAddress: "203.0.113.10",
              contentType: "application/xml",
              contentEncoding: null,
              wireBytes: 10,
              decodedBytes: 10,
              bodySha256: "0".repeat(64),
              truncated: false,
              redirects: [],
              timingMs: { dns: 1, connect: 1, tls: null, ttfb: 1, total: 2 },
              observedAt: "2026-06-01T00:00:00.000Z",
            },
            exists: true,
            parsed: { exists: true, kind: "urlset", urls, urlCount: urls.length },
            parseErrors: [],
            excerpt: null,
          },
        },
      ],
    });

    expect(byteLength(canonicalJson(oversized))).toBeGreaterThan(PART_BYTES_LIMIT);
    const capped = enforcePartLimit(oversized);
    expect(byteLength(canonicalJson(capped))).toBeLessThanOrEqual(PART_BYTES_LIMIT);
    expect(capped.partTruncated).toBe(true);
    expect(capped.notes.join(" ")).toContain("512 KiB");
  });
});

describe("runCollector", () => {
  it("converts an internal throw into UNAVAILABLE capabilities, never an exception", async () => {
    const exploding = makeFakeFetcher({});
    const broken = {
      ...exploding,
      fetch: () => {
        throw new Error("boom");
      },
    };
    const part = await runCollector(
      makeCtx({
        stepKey: "capture_root",
        fetcher: broken,
        budget: { requests: 6, decodedBytes: 2 * 1024 * 1024 },
      }),
    );

    expect(part.status).toBe("failed");
    expect(part.errors[0]?.class).toBe("INTERNAL");
    for (const entry of part.capabilities) {
      expect(entry.status.state).toBe("UNAVAILABLE");
    }

    const capabilities = deriveCapabilities([part]);
    expect(capabilities["html.meaningful"].state).toBe("UNAVAILABLE");
    expect(capabilities["http.root"].state).toBe("UNAVAILABLE");
  });

  it("accounts for a step it has no collector for", async () => {
    const part = await runCollector(
      makeCtx({ stepKey: "finalize", fetcher: makeFakeFetcher({}), budget: null }),
    );
    expect(part.status).toBe("skipped");
    expect(part.capabilities).toEqual([]);
  });
});
