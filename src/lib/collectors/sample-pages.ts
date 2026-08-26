// src/lib/collectors/sample-pages.ts
//
// Step 4 of 8. Up to ten internal pages, chosen deterministically.
//
// Sampling is seeded from the job id and never touches Math.random: the same
// job id against the same site selects the same pages, which is what makes two
// scans comparable. Every result carried by these pages must be reported as
// "in the N pages we sampled", never "sitewide" - the SamplingMetadata emitted
// here is what the report copy reads.

import { DEFAULT_TIMEOUT_MS } from "@/contracts/fetcher";
import type { FetchPurpose } from "@/contracts/fetcher";
import type {
  CollectionError,
  PageObservation,
  SamplingMetadata,
} from "@/contracts/scanner";
import { available, notApplicable, stepCapabilitiesUnavailable, unavailable } from "./capabilities";
import { parseHtml } from "./parse";
import type { CollectorContext, InventoryUrl, SnapshotPart } from "./types";
import {
  StepBudget,
  capabilityEntries,
  classifyFetchFailure,
  collectionError,
  compareStrings,
  effectiveOrigin,
  fetchFailureMessage,
  hasTimeForRequest,
  makePart,
  observationId,
  partStatusFor,
  priorInventory,
  priorTarget,
  requestTimeoutMs,
  sortByDeterministicRank,
  toHttpObservation,
} from "./util";

const STEP = "sample_pages" as const;

export const PAGE_SAMPLE_LIMIT = 10;
const PAGE_MAX_BYTES = 192 * 1024;

export async function collectPageSample(ctx: CollectorContext): Promise<SnapshotPart> {
  const startedAt = ctx.clock.nowIso();
  const budget = new StepBudget(ctx.fetcher.budget, ctx.budget);
  const errors: CollectionError[] = [];
  const notes: string[] = [];

  const target = priorTarget(ctx.prior);
  const inventory = priorInventory(ctx.prior);
  if (target === null || inventory === null) {
    return makePart({
      stepKey: STEP,
      status: "failed",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: stepCapabilitiesUnavailable(STEP, "UPSTREAM_STEP_FAILED", null),
      notes: ["fetch_discovery produced no internal-url inventory"],
      budgetUsed: budget.used,
    });
  }

  const samplingId = observationId("smp", STEP, "pages");
  const plan = planSample({
    seed: ctx.job.id,
    samplingId,
    unit: "page",
    population: inventory.internalUrls,
    populationTruncated: inventory.truncated,
    limit: PAGE_SAMPLE_LIMIT,
  });

  if (plan.selection.length === 0) {
    return makePart({
      stepKey: STEP,
      status: "succeeded",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: [
        {
          capability: "pages.sample",
          status: notApplicable(
            "no internal pages beyond the root were discovered, so there is nothing to sample",
          ),
        },
      ],
      sampling: [finishSampling(plan.metadata, 0, 0, 0)],
      budgetUsed: budget.used,
      notes: ["no eligible internal urls"],
    });
  }

  const pages: PageObservation[] = [];
  let attempted = 0;
  let failed = 0;
  let stoppedEarly: "budget" | "deadline" | null = null;

  for (const candidate of plan.selection) {
    if (!hasTimeForRequest(ctx)) {
      stoppedEarly = "deadline";
      break;
    }
    if (!budget.reserveRequest()) {
      stoppedEarly = "budget";
      break;
    }
    const granted = budget.reserveBytes(PAGE_MAX_BYTES);
    if (granted === 0) {
      stoppedEarly = "budget";
      break;
    }
    attempted += 1;

    const result = await ctx.fetcher.fetch({
      url: candidate.url,
      method: "GET",
      purpose: "pages" satisfies FetchPurpose,
      accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
      maxDecodedBytes: granted,
      timeoutMs: requestTimeoutMs(ctx, DEFAULT_TIMEOUT_MS),
    });
    budget.settleBytes(granted, result.outcome === "ok" ? result.decodedBytes : 0);

    if (result.outcome !== "ok") {
      failed += 1;
      errors.push(
        collectionError({
          stepKey: STEP,
          capability: "pages.sample",
          cls: classifyFetchFailure(result),
          safeMessage: fetchFailureMessage(result),
          url: candidate.url,
          retryable: result.outcome === "error",
        }),
      );
      continue;
    }

    const httpId = observationId("http", STEP, candidate.url);
    const http = toHttpObservation({
      id: httpId,
      requestedUrl: candidate.url,
      result,
      observedAt: ctx.clock.nowIso(),
    });
    const dom =
      result.body === null
        ? null
        : parseHtml({
            html: result.body,
            baseUrl: result.finalUrl,
            origin: effectiveOrigin(target),
            contentType: result.contentType,
            observationId: httpId,
            bodyTruncated: result.truncated,
          });

    pages.push({
      id: observationId("page", STEP, candidate.url),
      role: "sample_page",
      sampleId: samplingId,
      http,
      dom,
    });
  }

  if (stoppedEarly !== null) {
    notes.push(`page sampling stopped early: ${stoppedEarly} limit reached`);
  }
  if (stoppedEarly === "deadline" && pages.length === 0) {
    // Nothing observed, and the reason was the clock: worth another attempt.
    errors.push(
      collectionError({
        stepKey: STEP,
        capability: "pages.sample",
        cls: "TOTAL_TIMEOUT",
        safeMessage: "the step deadline was reached before any page was sampled",
        url: null,
        retryable: true,
      }),
    );
  }

  const metadata = finishSampling(plan.metadata, attempted, pages.length, failed);
  const capability =
    pages.length > 0
      ? available(
          STEP,
          pages.map((page) => page.http.id),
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
    status: partStatusFor(pages.length > 0, errors),
    startedAt,
    finishedAt: ctx.clock.nowIso(),
    capabilities: capabilityEntries([["pages.sample", capability]]),
    pages: pages.sort((a, b) => compareStrings(a.http.requestedUrl, b.http.requestedUrl)),
    sampling: [metadata],
    errors,
    budgetUsed: budget.used,
    notes,
  });
}

/* ------------------------------------------------------- deterministic plan */

export interface SamplePlan {
  readonly selection: readonly InventoryUrl[];
  readonly metadata: SamplingMetadata;
}

/**
 * Deterministic selection. Strategy, in order of preference:
 *
 *  - `ALL`               everything fits under the limit.
 *  - `FIRST_N_CANONICAL` the site declared its own ordering in a sitemap; take
 *                        that prefix, because it is the site's own priority.
 *  - `DETERMINISTIC_HASH` no declared ordering, so rank by sha256(seed + url)
 *                        and take the prefix. Same seed => same pages, forever.
 */
export function planSample(params: {
  readonly seed: string;
  readonly samplingId: string;
  readonly unit: SamplingMetadata["unit"];
  readonly population: readonly InventoryUrl[];
  readonly populationTruncated: boolean;
  readonly limit: number;
}): SamplePlan {
  const { seed, samplingId, unit, population, populationTruncated, limit } = params;
  const eligible = population.length;

  let strategy: SamplingMetadata["strategy"];
  let ordered: readonly InventoryUrl[];
  let note: string;

  if (eligible <= limit) {
    strategy = "ALL";
    ordered = population;
    note = `all ${eligible} discovered internal urls were selected`;
  } else if (population.some((item) => item.source === "sitemap")) {
    strategy = "FIRST_N_CANONICAL";
    ordered = [...population].sort((a, b) => a.rank - b.rank);
    note = `first ${limit} urls in the site's own declared sitemap order`;
  } else {
    strategy = "DETERMINISTIC_HASH";
    ordered = sortByDeterministicRank(seed, population, (item) => item.url);
    note = `first ${limit} urls ranked by sha256(jobId + url); seeded selection, no randomness`;
  }

  const selection = ordered.slice(0, limit);

  return {
    selection,
    metadata: {
      id: samplingId,
      unit,
      strategy,
      seed,
      populationKnown: !populationTruncated,
      populationTotal: populationTruncated ? null : eligible,
      eligible,
      selected: selection.length,
      attempted: 0,
      completed: 0,
      failed: 0,
      limit,
      truncated: eligible > selection.length || populationTruncated,
      selectionNote: note,
    },
  };
}

export function finishSampling(
  metadata: SamplingMetadata,
  attempted: number,
  completed: number,
  failed: number,
): SamplingMetadata {
  return {
    ...metadata,
    attempted,
    completed,
    failed,
    truncated: metadata.truncated || attempted < metadata.selected,
  };
}
