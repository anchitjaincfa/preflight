// src/lib/collectors/probe-links-trust.ts
//
// Step 6 of 8. Probes internal links for status/redirect behaviour, and asks a
// deliberately nonexistent path what the site does with an unknown URL.
//
// The 404 path is seeded from the job id: it is random-looking but perfectly
// reproducible, so a soft-404 finding can be re-derived from the snapshot.

import { DEFAULT_TIMEOUT_MS } from "@/contracts/fetcher";
import type {
  CollectionError,
  DomFacts,
  LinkProbeObservation,
  PageObservation,
  SamplingMetadata,
} from "@/contracts/scanner";
import { available, notApplicable, stepCapabilitiesUnavailable, unavailable } from "./capabilities";
import { parseHtml } from "./parse";
import { finishSampling } from "./sample-pages";
import type { CollectorContext, SnapshotPart } from "./types";
import {
  StepBudget,
  capabilityEntries,
  classifyFetchFailure,
  collectionError,
  compareStrings,
  effectiveOrigin,
  fetchFailureMessage,
  findPart,
  hasTimeForRequest,
  makePart,
  nonexistentProbePath,
  observationId,
  originUrl,
  partStatusFor,
  priorRoot,
  priorTarget,
  requestTimeoutMs,
  sortByDeterministicRank,
  toHttpObservation,
} from "./util";

const STEP = "probe_links_trust" as const;

export const LINK_PROBE_LIMIT = 10;
const TRUST404_MAX_BYTES = 256 * 1024;
/** Requests held back so the 404 probe always happens. */
const RESERVED_FOR_TRUST404 = 1;

interface LinkCandidate {
  readonly targetUrl: string;
  readonly sourceUrl: string;
}

export async function collectLinksAndTrust(
  ctx: CollectorContext,
): Promise<SnapshotPart> {
  const startedAt = ctx.clock.nowIso();
  const budget = new StepBudget(ctx.fetcher.budget, ctx.budget);
  const errors: CollectionError[] = [];
  const notes: string[] = [];

  const target = priorTarget(ctx.prior);
  if (target === null) {
    return makePart({
      stepKey: STEP,
      status: "failed",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: stepCapabilitiesUnavailable(STEP, "UPSTREAM_STEP_FAILED", null),
      notes: ["capture_root produced no normalized target"],
      budgetUsed: budget.used,
    });
  }

  /* ------------------------------------------------------- link population */

  const origin = effectiveOrigin(target);
  const rootPage = priorRoot(ctx.prior);
  const sampledPages = findPart(ctx.prior, "sample_pages")?.pages ?? [];
  const alreadyFetched = new Set<string>([
    target.normalizedUrl,
    ...(target.finalUrl === null ? [] : [target.finalUrl]),
    ...sampledPages.map((page) => page.http.requestedUrl),
    ...sampledPages.map((page) => page.http.finalUrl),
  ]);

  const population = collectLinkCandidates(
    [
      rootPage === null
        ? null
        : { url: rootPage.http.finalUrl, dom: rootPage.dom },
      ...sampledPages.map((page) => ({ url: page.http.finalUrl, dom: page.dom })),
    ],
    alreadyFetched,
  );

  const samplingId = observationId("smp", STEP, "links");
  const effectiveLimit = Math.max(
    0,
    Math.min(LINK_PROBE_LIMIT, budget.requestsRemaining - RESERVED_FOR_TRUST404),
  );
  const ordered =
    population.length <= effectiveLimit
      ? population
      : sortByDeterministicRank(ctx.job.id, population, (item) => item.targetUrl);
  const selection = ordered.slice(0, effectiveLimit);

  const metadata: SamplingMetadata = {
    id: samplingId,
    unit: "link",
    strategy: population.length <= effectiveLimit ? "ALL" : "DETERMINISTIC_HASH",
    seed: ctx.job.id,
    populationKnown: true,
    populationTotal: population.length,
    eligible: population.length,
    selected: selection.length,
    attempted: 0,
    completed: 0,
    failed: 0,
    limit: LINK_PROBE_LIMIT,
    truncated: population.length > selection.length,
    selectionNote:
      population.length <= effectiveLimit
        ? `all ${population.length} unvisited internal link targets were probed`
        : `${selection.length} of ${population.length} internal link targets, ranked by ` +
          `sha256(jobId + url); the step request budget caps this below the ${LINK_PROBE_LIMIT} limit`,
  };
  if (effectiveLimit < LINK_PROBE_LIMIT && population.length > effectiveLimit) {
    notes.push(
      `link probing capped at ${effectiveLimit} by the step request budget, not by the ${LINK_PROBE_LIMIT} sample limit`,
    );
  }

  /* ------------------------------------------------------------- probing */

  const links: LinkProbeObservation[] = [];
  let attempted = 0;
  let failed = 0;
  let stoppedEarly: "budget" | "deadline" | null = null;

  for (const candidate of selection) {
    if (!hasTimeForRequest(ctx)) {
      stoppedEarly = "deadline";
      break;
    }
    if (budget.requestsRemaining <= RESERVED_FOR_TRUST404) {
      stoppedEarly = "budget";
      break;
    }
    if (!budget.reserveRequest()) {
      stoppedEarly = "budget";
      break;
    }
    attempted += 1;

    const result = await ctx.fetcher.fetch({
      url: candidate.targetUrl,
      method: "HEAD",
      purpose: "links",
      maxDecodedBytes: 0,
      timeoutMs: requestTimeoutMs(ctx, DEFAULT_TIMEOUT_MS),
    });

    if (result.outcome !== "ok") {
      failed += 1;
      const err = collectionError({
        stepKey: STEP,
        capability: "links.sample",
        cls: classifyFetchFailure(result),
        safeMessage: fetchFailureMessage(result),
        url: candidate.targetUrl,
        retryable: result.outcome === "error",
      });
      errors.push(err);
      links.push({
        id: observationId("link", STEP, candidate.targetUrl),
        sampleId: samplingId,
        sourceUrl: candidate.sourceUrl,
        targetUrl: candidate.targetUrl,
        status: null,
        finalUrl: null,
        errorId: err.id,
      });
      continue;
    }

    links.push({
      id: observationId("link", STEP, candidate.targetUrl),
      sampleId: samplingId,
      sourceUrl: candidate.sourceUrl,
      targetUrl: candidate.targetUrl,
      status: result.status,
      finalUrl: result.finalUrl,
      errorId: null,
    });
  }

  if (stoppedEarly !== null) {
    notes.push(`link probing stopped early: ${stoppedEarly} limit reached`);
  }

  const completed = links.filter((link) => link.status !== null).length;
  const linksCapability =
    population.length === 0
      ? notApplicable("no unvisited internal link targets were found to probe")
      : completed > 0
        ? available(
            STEP,
            links.filter((link) => link.status !== null).map((link) => link.id),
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

  /* --------------------------------------------------------- 404 probe */

  const probePath = nonexistentProbePath(ctx.job.id);
  const probeUrl = originUrl(origin, probePath);
  let trust404: PageObservation | null = null;
  let trust404Capability = unavailable(STEP, "NOT_COLLECTED", null);

  if (!hasTimeForRequest(ctx)) {
    trust404Capability = unavailable(STEP, "TIMEOUT", null);
    notes.push("404 probe skipped: step deadline reached");
  } else if (!budget.reserveRequest()) {
    trust404Capability = unavailable(STEP, "BUDGET_EXHAUSTED", null);
    notes.push("404 probe skipped: request budget exhausted");
  } else {
    const granted = budget.reserveBytes(TRUST404_MAX_BYTES);
    if (granted === 0) {
      trust404Capability = unavailable(STEP, "BUDGET_EXHAUSTED", null);
    } else {
      const result = await ctx.fetcher.fetch({
        url: probeUrl,
        method: "GET",
        purpose: "verification",
        accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
        maxDecodedBytes: granted,
        timeoutMs: requestTimeoutMs(ctx, DEFAULT_TIMEOUT_MS),
      });
      budget.settleBytes(granted, result.outcome === "ok" ? result.decodedBytes : 0);

      if (result.outcome !== "ok") {
        const err = collectionError({
          stepKey: STEP,
          capability: "trust404",
          cls: classifyFetchFailure(result),
          safeMessage: fetchFailureMessage(result),
          url: probeUrl,
          retryable: result.outcome === "error",
        });
        errors.push(err);
        trust404Capability = unavailable(STEP, "FETCH_FAILED", err.id);
      } else {
        const httpId = observationId("http", STEP, probeUrl);
        const http = toHttpObservation({
          id: httpId,
          requestedUrl: probeUrl,
          result,
          observedAt: ctx.clock.nowIso(),
        });
        const dom: DomFacts | null =
          result.body === null
            ? null
            : parseHtml({
                html: result.body,
                baseUrl: result.finalUrl,
                origin,
                contentType: result.contentType,
                observationId: httpId,
                bodyTruncated: result.truncated,
              });
        trust404 = {
          id: observationId("page", STEP, probeUrl),
          role: "trust404",
          sampleId: null,
          http,
          dom,
        };
        trust404Capability = available(STEP, [httpId]);
        notes.push(`404 behaviour probed with the seeded path ${probePath}`);
      }
    }
  }

  const observedAnything =
    completed > 0 || trust404 !== null || population.length === 0;
  if (stoppedEarly === "deadline" && !observedAnything) {
    errors.push(
      collectionError({
        stepKey: STEP,
        capability: "links.sample",
        cls: "TOTAL_TIMEOUT",
        safeMessage: "the step deadline was reached before any link was probed",
        url: null,
        retryable: true,
      }),
    );
  }

  const finished = finishSampling(metadata, attempted, completed, failed);

  return makePart({
    stepKey: STEP,
    status: partStatusFor(observedAnything, errors),
    startedAt,
    finishedAt: ctx.clock.nowIso(),
    capabilities: capabilityEntries([
      ["links.sample", linksCapability],
      ["trust404", trust404Capability],
    ]),
    links: links.sort((a, b) => compareStrings(a.targetUrl, b.targetUrl)),
    trust404,
    sampling: [finished],
    errors,
    budgetUsed: budget.used,
    notes,
  });
}

/* ----------------------------------------------------------------- helpers */

export function collectLinkCandidates(
  sources: readonly ({ readonly url: string; readonly dom: DomFacts | null } | null)[],
  exclude: ReadonlySet<string>,
): LinkCandidate[] {
  const seen = new Set<string>();
  const out: LinkCandidate[] = [];
  for (const source of sources) {
    if (source === null || source.dom === null) continue;
    for (const link of source.dom.links) {
      if (link.kind !== "internal" || link.hrefResolved === null) continue;
      // <link rel=...> elements are not navigable links; only probe anchors.
      if (link.rel.includes("stylesheet") || link.rel.includes("manifest")) continue;
      const targetUrl = link.hrefResolved;
      if (exclude.has(targetUrl) || seen.has(targetUrl)) continue;
      seen.add(targetUrl);
      out.push({ targetUrl, sourceUrl: source.url });
    }
  }
  return out.sort((a, b) => compareStrings(a.targetUrl, b.targetUrl));
}
