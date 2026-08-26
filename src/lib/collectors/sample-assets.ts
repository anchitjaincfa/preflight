// src/lib/collectors/sample-assets.ts
//
// Step 5 of 8. Up to twelve subresource HEADs (with a capped Range GET fallback
// when a server rejects HEAD), plus up to three bounded JS bodies inspected for
// a `sourceMappingURL`.
//
// A source map is not automatically a vulnerability (CONTRACT, honesty model).
// What we record is evidence, not a verdict: the `.map` URL is probed and the
// resulting status is stored as its own AssetObservation. A 200 there is the
// only thing that proves the map is actually reachable.

import { DEFAULT_TIMEOUT_MS } from "@/contracts/fetcher";
import type { SafeFetchSuccess } from "@/contracts/fetcher";
import type {
  AssetObservation,
  CollectionError,
  SamplingMetadata,
} from "@/contracts/scanner";
import { available, notApplicable, stepCapabilitiesUnavailable, unavailable } from "./capabilities";
import { finishSampling } from "./sample-pages";
import type { CollectorContext, InventoryAsset, SnapshotPart } from "./types";
import {
  StepBudget,
  capabilityEntries,
  classifyFetchFailure,
  collectionError,
  compareStrings,
  fetchFailureMessage,
  hasTimeForRequest,
  makePart,
  observationId,
  partStatusFor,
  priorInventory,
  requestTimeoutMs,
  resolveUrl,
  sortByDeterministicRank,
  toHttpObservation,
} from "./util";

const STEP = "sample_assets" as const;

export const ASSET_SAMPLE_LIMIT = 12;
export const JS_BODY_LIMIT = 3;
export const JS_BODY_MAX_BYTES = 512 * 1024;
/** Range-GET window used when a server refuses HEAD. */
const RANGE_FALLBACK_BYTES = 8 * 1024;
/** Requests held back from the HEAD phase for body + source-map work. */
const RESERVED_FOR_BODIES = 2;
const HEAD_STATUS_UNSUPPORTED = new Set([400, 403, 405, 501]);

const KIND_ORDER: readonly AssetObservation["kind"][] = [
  "script",
  "stylesheet",
  "image",
  "font",
  "other",
];

export async function collectAssetSample(ctx: CollectorContext): Promise<SnapshotPart> {
  const startedAt = ctx.clock.nowIso();
  const budget = new StepBudget(ctx.fetcher.budget, ctx.budget);
  const errors: CollectionError[] = [];
  const notes: string[] = [];

  const inventory = priorInventory(ctx.prior);
  if (inventory === null) {
    return makePart({
      stepKey: STEP,
      status: "failed",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: stepCapabilitiesUnavailable(STEP, "UPSTREAM_STEP_FAILED", null),
      notes: ["fetch_discovery produced no asset inventory"],
      budgetUsed: budget.used,
    });
  }

  const samplingId = observationId("smp", STEP, "assets");
  const selection = stratifiedAssetSelection(
    ctx.job.id,
    inventory.assets,
    ASSET_SAMPLE_LIMIT,
  );

  const metadata: SamplingMetadata = {
    id: samplingId,
    unit: "asset",
    strategy: inventory.assets.length <= ASSET_SAMPLE_LIMIT ? "ALL" : "STRATIFIED",
    seed: ctx.job.id,
    populationKnown: !inventory.truncated,
    populationTotal: inventory.truncated ? null : inventory.assets.length,
    eligible: inventory.assets.length,
    selected: selection.length,
    attempted: 0,
    completed: 0,
    failed: 0,
    limit: ASSET_SAMPLE_LIMIT,
    truncated: inventory.truncated || inventory.assets.length > selection.length,
    selectionNote:
      inventory.assets.length <= ASSET_SAMPLE_LIMIT
        ? `all ${inventory.assets.length} root-document subresources were selected`
        : "round-robin across script/stylesheet/image/font/other, ranked within each " +
          "stratum by sha256(jobId + url); seeded, no randomness",
  };

  if (selection.length === 0) {
    return makePart({
      stepKey: STEP,
      status: "succeeded",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: [
        {
          capability: "assets.sample",
          status: notApplicable("the root document references no subresources"),
        },
      ],
      sampling: [finishSampling(metadata, 0, 0, 0)],
      budgetUsed: budget.used,
      notes: ["no eligible assets"],
    });
  }

  const assets: AssetObservation[] = [];
  const scriptBodies: { readonly url: string; readonly body: string }[] = [];
  let attempted = 0;
  let failed = 0;
  let stoppedEarly: "budget" | "deadline" | null = null;

  /* ------------------------------------------------------- HEAD phase */

  for (const candidate of selection) {
    if (!hasTimeForRequest(ctx)) {
      stoppedEarly = "deadline";
      break;
    }
    if (budget.requestsRemaining <= RESERVED_FOR_BODIES) {
      stoppedEarly = "budget";
      break;
    }
    if (!budget.reserveRequest()) {
      stoppedEarly = "budget";
      break;
    }
    attempted += 1;

    let result = await ctx.fetcher.fetch({
      url: candidate.url,
      method: "HEAD",
      purpose: "assets",
      maxDecodedBytes: 0,
      timeoutMs: requestTimeoutMs(ctx, DEFAULT_TIMEOUT_MS),
    });

    // Some origins reject HEAD outright. Fall back to a tiny Range GET.
    const headRefused =
      (result.outcome === "ok" && HEAD_STATUS_UNSUPPORTED.has(result.status)) ||
      (result.outcome === "error" && result.errorClass === "PROTOCOL_ERROR");
    if (headRefused && budget.requestsRemaining > RESERVED_FOR_BODIES) {
      if (budget.reserveRequest()) {
        const granted = budget.reserveBytes(RANGE_FALLBACK_BYTES);
        if (granted > 0) {
          const ranged = await ctx.fetcher.fetch({
            url: candidate.url,
            method: "GET",
            purpose: "assets",
            maxDecodedBytes: granted,
            rangeBytes: granted,
            timeoutMs: requestTimeoutMs(ctx, DEFAULT_TIMEOUT_MS),
          });
          budget.settleBytes(granted, ranged.outcome === "ok" ? ranged.decodedBytes : 0);
          notes.push(`head refused for ${candidate.kind} asset; used a capped range get`);
          result = ranged;
        }
      }
    }

    if (result.outcome !== "ok") {
      failed += 1;
      const err = collectionError({
        stepKey: STEP,
        capability: "assets.sample",
        cls: classifyFetchFailure(result),
        safeMessage: fetchFailureMessage(result),
        url: candidate.url,
        retryable: result.outcome === "error",
      });
      errors.push(err);
      assets.push({
        id: observationId("asset", STEP, candidate.url),
        sampleId: samplingId,
        url: candidate.url,
        kind: candidate.kind,
        http: null,
        errorId: err.id,
      });
      continue;
    }

    assets.push(toAsset(ctx, samplingId, candidate.url, candidate.kind, result));
  }

  /* ------------------------------------------------------- body phase */

  const scriptCandidates = selection.filter((item) => item.kind === "script");
  let bodiesTruncated = scriptCandidates.length > JS_BODY_LIMIT;
  for (const candidate of scriptCandidates.slice(0, JS_BODY_LIMIT)) {
    if (!hasTimeForRequest(ctx) || !budget.reserveRequest()) {
      bodiesTruncated = true;
      break;
    }
    const granted = budget.reserveBytes(JS_BODY_MAX_BYTES);
    if (granted === 0) {
      bodiesTruncated = true;
      break;
    }
    const result = await ctx.fetcher.fetch({
      url: candidate.url,
      method: "GET",
      purpose: "assets",
      accept: "application/javascript,text/javascript;q=0.9,*/*;q=0.5",
      maxDecodedBytes: granted,
      timeoutMs: requestTimeoutMs(ctx, DEFAULT_TIMEOUT_MS),
    });
    budget.settleBytes(granted, result.outcome === "ok" ? result.decodedBytes : 0);
    if (result.outcome !== "ok" || result.body === null) continue;
    scriptBodies.push({ url: candidate.url, body: result.body });
  }
  if (bodiesTruncated && scriptCandidates.length > 0) {
    notes.push("javascript body inspection was capped by budget or the three-body limit");
  }

  /* -------------------------------------------------- source-map probes */

  const mapUrls: string[] = [];
  for (const entry of scriptBodies) {
    const mapUrl = sourceMappingUrl(entry.body, entry.url);
    if (mapUrl !== null && !mapUrls.includes(mapUrl)) mapUrls.push(mapUrl);
  }
  for (const asset of assets) {
    // `SourceMap` / `X-SourceMap` response headers are equally good evidence.
    const header =
      asset.http?.headers["sourcemap"]?.[0] ?? asset.http?.headers["x-sourcemap"]?.[0];
    if (header === undefined) continue;
    const resolved = resolveUrl(asset.url, header);
    if (resolved !== null && !mapUrls.includes(resolved)) mapUrls.push(resolved);
  }

  for (const mapUrl of mapUrls.sort(compareStrings)) {
    if (!hasTimeForRequest(ctx) || !budget.reserveRequest()) break;
    const result = await ctx.fetcher.fetch({
      url: mapUrl,
      method: "HEAD",
      purpose: "assets",
      maxDecodedBytes: 0,
      timeoutMs: requestTimeoutMs(ctx, DEFAULT_TIMEOUT_MS),
    });
    if (result.outcome !== "ok") {
      const err = collectionError({
        stepKey: STEP,
        capability: "assets.sample",
        cls: classifyFetchFailure(result),
        safeMessage: fetchFailureMessage(result),
        url: mapUrl,
        retryable: result.outcome === "error",
      });
      errors.push(err);
      assets.push({
        id: observationId("asset", STEP, mapUrl),
        sampleId: samplingId,
        url: mapUrl,
        kind: "other",
        http: null,
        errorId: err.id,
      });
      continue;
    }
    assets.push(toAsset(ctx, samplingId, mapUrl, "other", result));
    notes.push("probed a declared sourceMappingURL; the recorded status is the only claim made");
  }

  if (stoppedEarly !== null) {
    notes.push(`asset sampling stopped early: ${stoppedEarly} limit reached`);
  }

  const completedCount = assets.filter((asset) => asset.http !== null).length;
  if (stoppedEarly === "deadline" && completedCount === 0) {
    // Nothing observed, and the reason was the clock: worth another attempt.
    errors.push(
      collectionError({
        stepKey: STEP,
        capability: "assets.sample",
        cls: "TOTAL_TIMEOUT",
        safeMessage: "the step deadline was reached before any asset was sampled",
        url: null,
        retryable: true,
      }),
    );
  }

  const completed = completedCount;
  const finished = finishSampling(metadata, attempted, completed, failed);
  const capability =
    completed > 0
      ? available(
          STEP,
          assets.filter((a) => a.http !== null).map((a) => a.id),
        )
      : unavailable(
          STEP,
          stoppedEarly === "deadline"
            ? "TIMEOUT"
            : stoppedEarly === "budget"
              ? "BUDGET_EXHAUSTED"
              : "FETCH_FAILED",
          errors[0]?.id ?? null,
        );

  return makePart({
    stepKey: STEP,
    // Every asset having been refused is a fact about the site's CDN and our
    // scope rules, not a step to run three times. Only a retryable error —
    // a timeout, a reset — sends this step round again.
    status: partStatusFor(completed > 0, errors),
    startedAt,
    finishedAt: ctx.clock.nowIso(),
    capabilities: capabilityEntries([["assets.sample", capability]]),
    assets: assets.sort((a, b) => compareStrings(a.url, b.url) || compareStrings(a.id, b.id)),
    sampling: [finished],
    errors,
    budgetUsed: budget.used,
    notes: [...new Set(notes)].sort(compareStrings),
  });
}

/* ----------------------------------------------------------------- helpers */

function toAsset(
  ctx: CollectorContext,
  sampleId: string,
  url: string,
  kind: AssetObservation["kind"],
  result: SafeFetchSuccess,
): AssetObservation {
  return {
    id: observationId("asset", STEP, url),
    sampleId,
    url,
    kind,
    http: toHttpObservation({
      id: observationId("http", STEP, url),
      requestedUrl: url,
      result,
      observedAt: ctx.clock.nowIso(),
    }),
    errorId: null,
  };
}

/** Round-robin across kinds so one huge image set cannot crowd out scripts. */
export function stratifiedAssetSelection(
  seed: string,
  assets: readonly InventoryAsset[],
  limit: number,
): InventoryAsset[] {
  const strata = new Map<AssetObservation["kind"], InventoryAsset[]>();
  for (const kind of KIND_ORDER) strata.set(kind, []);
  for (const asset of assets) strata.get(asset.kind)?.push(asset);
  for (const kind of KIND_ORDER) {
    const bucket = strata.get(kind) ?? [];
    strata.set(kind, sortByDeterministicRank(seed, bucket, (item) => item.url));
  }

  const out: InventoryAsset[] = [];
  let round = 0;
  while (out.length < limit) {
    let added = false;
    for (const kind of KIND_ORDER) {
      if (out.length >= limit) break;
      const bucket = strata.get(kind) ?? [];
      const item = bucket[round];
      if (item === undefined) continue;
      out.push(item);
      added = true;
    }
    if (!added) break;
    round += 1;
  }
  return out;
}

const SOURCE_MAP_RE = /[#@]\s*sourceMappingURL\s*=\s*([^\s'"]+)/g;

/** Last `sourceMappingURL` comment wins, matching browser behaviour. */
export function sourceMappingUrl(body: string, baseUrl: string): string | null {
  let last: string | null = null;
  for (const match of body.matchAll(SOURCE_MAP_RE)) {
    const value = match[1];
    if (value !== undefined) last = value;
  }
  if (last === null) return null;
  if (last.startsWith("data:")) return null;
  return resolveUrl(baseUrl, last);
}
