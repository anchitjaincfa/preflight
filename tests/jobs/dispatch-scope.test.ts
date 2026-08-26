/**
 * tests/jobs/dispatch-scope.test.ts
 *
 * The wiring half of the asset-scope fix: `dispatch` used to hand EVERY
 * collection step an allowlist of exactly one host, which is right for page
 * fetches and wrong for the one step whose job is subresources.
 */
import { describe, expect, it } from "vitest";

import { allowedHostnamesFor, type DispatchContext } from "@/lib/jobs/dispatch";
import { assembleSnapshot } from "@/lib/collectors";
import { toJobDescriptor } from "@/lib/jobs/snapshot";
import { makePart } from "@/lib/collectors/util";
import type { SnapshotPart } from "@/lib/collectors";
import type { StepKey } from "@/contracts/jobs";
import type { LeasedStep } from "@/lib/jobs/lease";
import type { SnapshotJobFacts } from "@/lib/jobs/snapshot";

const HOST = "site.example.org";
const ORIGIN = `https://${HOST}`;

const JOB: SnapshotJobFacts = {
  id: "00000000-0000-4000-8000-000000000000",
  source: "public",
  profile: "core",
  requestedUrl: `${ORIGIN}/`,
  normalizedUrl: `${ORIGIN}/`,
  host: HOST,
  createdAt: new Date("2026-06-01T00:00:00.000Z"),
  startedAt: new Date("2026-06-01T00:00:00.000Z"),
  rulesetId: "preflight-core",
  rulesetSemver: "1.0.0",
  rulesetHash: "hash",
  evidenceSchema: "scan-snapshot/1",
  scannerBuildSha: "dev",
};

function parts(): SnapshotPart[] {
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
      inventory: {
        internalUrls: [],
        assets: [
          { url: "https://cdn.assets-host.org/app.js", kind: "script", rank: 0 },
          { url: "https://fonts.type-host.org/i.woff2", kind: "font", rank: 1 },
          { url: `${ORIGIN}/local.css`, kind: "stylesheet", rank: 2 },
        ],
        truncated: false,
      },
    }),
  ];
}

function contextFor(key: StepKey): DispatchContext {
  const collected = parts();
  const step = {
    id: "step-1",
    jobId: JOB.id,
    key,
    seq: 50,
    title: key,
    kind: "collect",
    status: "running",
    deps: [],
    attempt: 1,
    maxAttempts: 3,
    fence: "fence",
  } as LeasedStep;
  return {
    job: JOB,
    step,
    snapshot: assembleSnapshot({
      job: toJobDescriptor(JOB),
      ruleset: { id: "preflight-core", semver: "1.0.0", hash: "hash" },
      scannerBuildSha: "dev",
      parts: collected,
    }),
    parts: collected,
    deadlineMs: 0,
  };
}

describe("allowedHostnamesFor", () => {
  it("keeps every page-shaped step pinned to the target host", () => {
    for (const key of [
      "capture_root",
      "fetch_policies",
      "fetch_discovery",
      "sample_pages",
      "probe_links_trust",
    ] as const) {
      expect(allowedHostnamesFor(contextFor(key)), key).toEqual([HOST]);
    }
  });

  it("lets sample_assets reach the hosts the page itself loads from", () => {
    const allowed = allowedHostnamesFor(contextFor("sample_assets"));
    expect(allowed).toEqual([HOST, "cdn.assets-host.org", "fonts.type-host.org"]);
    // Never null, never "allow everything", and always bounded.
    expect(allowed.length).toBeLessThanOrEqual(11);
  });
});
