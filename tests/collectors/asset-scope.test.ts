/**
 * tests/collectors/asset-scope.test.ts
 *
 * Regression cover for the two bugs that killed `sample_assets` in production:
 *
 *   1. every subresource on a CDN was refused HOST_NOT_ALLOWED, because the
 *      allowlist was the page's own host for EVERY step — so asset sampling
 *      returned nothing on any site with a CDN, which is most of them;
 *   2. the resulting part was marked `failed`, so the step burned all three
 *      attempts on a refusal that could never come out differently.
 *
 * These run the REAL fetcher decision engine (fake DNS, fake socket) rather
 * than a stub, because the point of the first fix is precisely that widening
 * the SCOPE control does not widen the SSRF control: a CDN host that resolves
 * into link-local, private or loopback space must still be refused, and must
 * never be dialled.
 */
import { describe, expect, it } from "vitest";

import { collectAssetSample } from "@/lib/collectors/sample-assets";
import { makePart, subresourceHostnames } from "@/lib/collectors/util";
import type { InventoryAsset, SnapshotPart } from "@/lib/collectors";
import { createFetcherCore } from "../../src/lib/fetcher/core";
import { BudgetLedgerImpl } from "../../src/lib/fetcher/budget";
import { TEST_LIMITS, fakeResolver, fakeTransport } from "../fetcher/helpers";
import type { TransportRequest } from "../../src/lib/fetcher/transport";
import { makeCtx } from "./fake-fetcher";

// Real hostnames, not `*.test` / `*.example`: those are IANA special-use names
// and the fetcher refuses them outright, which would hide what we are testing.
const HOST = "site.example.org";
const ORIGIN = `https://${HOST}`;

/** cdn + fonts are ordinary public CDNs; the trap-host names are the attack. */
// 203.0.114.x, NOT 203.0.113.x: the latter is TEST-NET-3, which the address
// classifier correctly refuses as a special-purpose range.
const ZONES = {
  "site.example.org": { v4: ["203.0.114.10"] },
  "cdn.assets-host.org": { v4: ["203.0.114.44"] },
  "fonts.type-host.org": { v4: ["203.0.114.55"] },
  "metadata.trap-host.org": { v4: ["169.254.169.254"] },
  "private.trap-host.org": { v4: ["10.0.0.5"] },
  "loopback.trap-host.org": { v4: ["127.0.0.1"] },
};

const CDN_JS = "https://cdn.assets-host.org/app.js";
const CDN_CSS = "https://cdn.assets-host.org/site.css";
const FONT = "https://fonts.type-host.org/inter.woff2";
const METADATA = "https://metadata.trap-host.org/creds.png";
const PRIVATE = "https://private.trap-host.org/admin.js";
const LOOPBACK = "https://loopback.trap-host.org/local.css";

const CROSS_ORIGIN_ASSETS: InventoryAsset[] = [
  { url: CDN_JS, kind: "script", rank: 0 },
  { url: CDN_CSS, kind: "stylesheet", rank: 1 },
  { url: FONT, kind: "font", rank: 2 },
  { url: METADATA, kind: "image", rank: 3 },
  { url: PRIVATE, kind: "script", rank: 4 },
  { url: LOOPBACK, kind: "stylesheet", rank: 5 },
];

function priorParts(assets: readonly InventoryAsset[]): SnapshotPart[] {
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
        asciiHostname: HOST,
        unicodeHostname: HOST,
        finalUrl: `${ORIGIN}/`,
      },
    }),
    makePart({
      stepKey: "fetch_discovery",
      status: "succeeded",
      startedAt: "2026-06-01T00:00:01.000Z",
      finishedAt: "2026-06-01T00:00:02.000Z",
      inventory: { internalUrls: [], assets: [...assets], truncated: false },
    }),
  ];
}

interface Harness {
  readonly fetcher: ReturnType<typeof createFetcherCore>;
  readonly dials: TransportRequest[];
}

function harness(allowedHostnames: readonly string[]): Harness {
  const transport = fakeTransport(() => ({
    status: 200,
    headers: { "content-type": "application/javascript" },
    body: "console.log(1);",
  }));
  const fetcher = createFetcherCore({
    limits: TEST_LIMITS,
    resolver: fakeResolver(ZONES),
    transport: transport.transport,
    budget: new BudgetLedgerImpl({ requests: 8, decodedBytes: 1024 * 1024 }),
    selfHostnames: ["preflight.dev"],
    allowedHostnames,
    timers: false,
  });
  return { fetcher, dials: transport.dials };
}

describe("subresourceHostnames", () => {
  it("reads the extra hosts out of the snapshot, skipping the target's own", () => {
    const hosts = subresourceHostnames(priorParts(CROSS_ORIGIN_ASSETS), [HOST]);
    // Deterministic: inventory rank order, deduplicated, target host omitted.
    expect(hosts).toEqual([
      "cdn.assets-host.org",
      "fonts.type-host.org",
      "metadata.trap-host.org",
      "private.trap-host.org",
      "loopback.trap-host.org",
    ]);
    expect(hosts).not.toContain(HOST);
  });

  it("is bounded, so a page with a thousand hosts cannot widen the scan", () => {
    const many: InventoryAsset[] = Array.from({ length: 40 }, (_, index) => ({
      url: `https://cdn-${index}.assets-host.org/a.js`,
      kind: "script",
      rank: index,
    }));
    const parts = priorParts(many);
    expect(subresourceHostnames(parts, [HOST])).toHaveLength(10);
    expect(subresourceHostnames(parts, [HOST], 3)).toHaveLength(3);
  });

  it("treats a subdomain of the target as already in scope", () => {
    const parts = priorParts([
      { url: `https://static.${HOST}/a.js`, kind: "script", rank: 0 },
      { url: CDN_JS, kind: "script", rank: 1 },
    ]);
    expect(subresourceHostnames(parts, [HOST])).toEqual(["cdn.assets-host.org"]);
  });

  it("falls back to the root document when there is no inventory yet", () => {
    const parts = [
      makePart({
        stepKey: "capture_root",
        status: "succeeded",
        startedAt: "2026-06-01T00:00:00.000Z",
        finishedAt: "2026-06-01T00:00:01.000Z",
        root: {
          id: "page_root",
          role: "root",
          sampleId: null,
          http: {
            id: "http_root",
            requestedUrl: `${ORIGIN}/`,
            finalUrl: `${ORIGIN}/`,
            method: "GET",
            status: 200,
            headers: {},
            remoteAddress: "203.0.114.10",
            contentType: "text/html",
            contentEncoding: null,
            wireBytes: 10,
            decodedBytes: 10,
            bodySha256: "0".repeat(64),
            truncated: false,
            redirects: [],
            timingMs: { dns: 1, connect: 1, tls: null, ttfb: 1, total: 2 },
            observedAt: "2026-06-01T00:00:01.000Z",
          },
          dom: null,
        },
      }),
    ];
    // No dom facts and no inventory: nothing to widen the scope with.
    expect(subresourceHostnames(parts, [HOST])).toEqual([]);
  });
});

describe("collectAssetSample across origins", () => {
  it("fetches a cross-origin CDN asset, and still refuses a private one", async () => {
    const prior = priorParts(CROSS_ORIGIN_ASSETS);
    const extra = subresourceHostnames(prior, [HOST]);
    const { fetcher, dials } = harness([HOST, ...extra]);

    const part = await collectAssetSample(
      makeCtx({
        stepKey: "sample_assets",
        fetcher,
        prior,
        budget: { requests: 8, decodedBytes: 1024 * 1024 },
      }),
    );

    const byUrl = new Map(part.assets.map((asset) => [asset.url, asset]));

    // 1. The CDN assets were actually fetched. This is the whole bug.
    expect(byUrl.get(CDN_JS)?.http?.status).toBe(200);
    expect(byUrl.get(CDN_CSS)?.http?.status).toBe(200);
    expect(byUrl.get(FONT)?.http?.status).toBe(200);

    // 2. Widening the SCOPE did not widen the SSRF defences one inch. Each of
    //    these hosts IS on the allowlist and is still refused, on the address.
    for (const trap of [METADATA, PRIVATE, LOOPBACK]) {
      expect(extra, trap).toContain(new URL(trap).hostname);
      const asset = byUrl.get(trap);
      expect(asset, trap).toBeDefined();
      expect(asset?.http, trap).toBeNull();
      const error = part.errors.find((entry) => entry.id === asset?.errorId);
      expect(error?.class, trap).toBe("SSRF_DENIED");
    }

    // 3. And they were never dialled: a refusal after the socket opens has
    //    already leaked the request.
    const dialledHosts = new Set(dials.map((dial) => dial.hostname));
    expect(dialledHosts.has("cdn.assets-host.org")).toBe(true);
    expect(dialledHosts.has("metadata.trap-host.org")).toBe(false);
    expect(dialledHosts.has("private.trap-host.org")).toBe(false);
    expect(dialledHosts.has("loopback.trap-host.org")).toBe(false);

    expect(part.status).toBe("succeeded");
    expect(part.capabilities[0]?.status.state).toBe("AVAILABLE");
    // The ledger, not the collector's own tally, is the record of spend.
    expect(part.budgetUsed.requests).toBeGreaterThan(0);
  });

  it("records a wholesale refusal as evidence instead of failing the step", async () => {
    // The pre-fix allowlist: the page's own host and nothing else, against a
    // site whose subresources all live on a CDN.
    const prior = priorParts(CROSS_ORIGIN_ASSETS);
    const { fetcher, dials } = harness([HOST]);

    const part = await collectAssetSample(
      makeCtx({
        stepKey: "sample_assets",
        fetcher,
        prior,
        budget: { requests: 8, decodedBytes: 1024 * 1024 },
      }),
    );

    expect(part.assets.every((asset) => asset.http === null)).toBe(true);
    expect(part.errors.every((error) => !error.retryable)).toBe(true);
    // A deterministic refusal is one observation, not three attempts at it.
    expect(part.status).toBe("succeeded");
    expect(part.capabilities[0]).toMatchObject({
      capability: "assets.sample",
      status: { state: "UNAVAILABLE", reason: "FETCH_FAILED" },
    });
    expect(dials).toHaveLength(0);
  });
});
