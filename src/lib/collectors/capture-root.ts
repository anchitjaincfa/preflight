// src/lib/collectors/capture-root.ts
//
// Step 1 of 8. Normalizes the target, acquires DNS and TLS observations, GETs
// the root document with its redirect chain, and classifies the served HTML.
//
// DNS and TLS acquisition belong HERE, not to the checks: checks are pure
// functions of the snapshot (COMMANDMENT 13). The SPA-shell classification made
// here is what gates content checks to UNKNOWN downstream.

import { DEFAULT_TIMEOUT_MS } from "@/contracts/fetcher";
import type { SafeFetchResult } from "@/contracts/fetcher";
import type {
  CollectionError,
  DnsObservation,
  DomFacts,
  PageObservation,
  TlsObservation,
} from "@/contracts/scanner";
import {
  available,
  notApplicable,
  stepCapabilitiesUnavailable,
  unavailable,
} from "./capabilities";
import { parseHtml } from "./parse";
import type { CapabilityEntry, CollectorContext, SnapshotPart, TargetFacts } from "./types";
import {
  StepBudget,
  capabilityEntries,
  classifyFetchFailure,
  collectionError,
  fetchFailureMessage,
  fetchUnavailableReason,
  hasTimeForRequest,
  isHtmlContentType,
  makePart,
  normalizeTarget,
  observationId,
  originOf,
  partStatusFor,
  requestTimeoutMs,
  toDnsObservation,
  toHttpObservation,
  toTlsObservation,
} from "./util";

const STEP = "capture_root" as const;
/** Planned ceiling for the root GET. The step budget is 2 MiB over 6 requests. */
const ROOT_MAX_DECODED_BYTES = 1_536 * 1024;

export async function collectRoot(ctx: CollectorContext): Promise<SnapshotPart> {
  const startedAt = ctx.clock.nowIso();
  const budget = new StepBudget(ctx.fetcher.budget, ctx.budget);
  const errors: CollectionError[] = [];
  const notes: string[] = [];

  /* ---------------------------------------------------------- normalize */

  const normalized = normalizeTarget(ctx.job.requestedUrl);
  if (!normalized.ok) {
    const err = collectionError({
      stepKey: STEP,
      capability: "target.normalized",
      cls: "VALIDATION",
      safeMessage: normalized.reason,
      url: null,
      retryable: false,
    });
    return makePart({
      stepKey: STEP,
      status: "failed",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: [
        { capability: "target.normalized", status: unavailable(STEP, "PARSE_FAILED", err.id) },
        ...stepCapabilitiesUnavailable(STEP, "UPSTREAM_STEP_FAILED", err.id).filter(
          (entry) => entry.capability !== "target.normalized",
        ),
      ],
      errors: [err],
      budgetUsed: budget.used,
      notes: ["target url could not be normalized"],
    });
  }

  const target: TargetFacts = {
    requestedUrl: ctx.job.requestedUrl,
    normalizedUrl: normalized.value.normalizedUrl,
    origin: normalized.value.origin,
    asciiHostname: normalized.value.asciiHostname,
    unicodeHostname: normalized.value.unicodeHostname,
    finalUrl: null,
  };

  const capabilities: CapabilityEntry[] = [];
  capabilities.push({
    capability: "target.normalized",
    status: available(STEP, []),
  });
  // We never render with a headless browser. Say so, once, honestly.
  capabilities.push({
    capability: "dom.rendered",
    status: unavailable(STEP, "MANUAL_ONLY", null),
  });

  /* --------------------------------------------------------------- dns */

  const dns: DnsObservation[] = [];
  const dnsId = observationId("dns", STEP, target.asciiHostname);
  let dnsOk = false;
  try {
    const resolution = await ctx.fetcher.resolveHost(target.asciiHostname);
    const observation = toDnsObservation({
      id: dnsId,
      resolution,
      observedAt: ctx.clock.nowIso(),
    });
    dns.push(observation);
    dnsOk = observation.allAnswersAllowed;
    if (dnsOk) {
      capabilities.push({ capability: "dns.public", status: available(STEP, [dnsId]) });
    } else {
      const err = collectionError({
        stepKey: STEP,
        capability: "dns.public",
        cls: resolution.addresses.length === 0 ? "DNS" : "SSRF_DENIED",
        safeMessage:
          resolution.reason ??
          (resolution.addresses.length === 0
            ? "hostname did not resolve"
            : "hostname resolved to a non-public address"),
        url: target.normalizedUrl,
        retryable: resolution.addresses.length === 0,
      });
      errors.push(err);
      capabilities.push({
        capability: "dns.public",
        status: unavailable(STEP, "FETCH_FAILED", err.id),
      });
    }
  } catch {
    const err = collectionError({
      stepKey: STEP,
      capability: "dns.public",
      cls: "DNS",
      safeMessage: "dns resolution threw",
      url: target.normalizedUrl,
      retryable: true,
    });
    errors.push(err);
    capabilities.push({
      capability: "dns.public",
      status: unavailable(STEP, "FETCH_FAILED", err.id),
    });
  }

  /* -------------------------------------------------------------- root */

  const tls: TlsObservation[] = [];
  let root: PageObservation | null = null;
  let result: SafeFetchResult | null = null;

  let notAttempted: "deadline" | "budget" | null = null;
  if (!hasTimeForRequest(ctx)) {
    notAttempted = "deadline";
    notes.push("step deadline reached before the root request");
  } else if (!budget.reserveRequest()) {
    notAttempted = "budget";
    notes.push("request budget exhausted before the root request");
  } else {
    const granted = budget.reserveBytes(ROOT_MAX_DECODED_BYTES);
    if (granted === 0) {
      notAttempted = "budget";
      notes.push("byte budget exhausted before the root request");
    } else {
      result = await ctx.fetcher.fetch({
        url: target.normalizedUrl,
        method: "GET",
        purpose: "root",
        accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
        maxDecodedBytes: granted,
        timeoutMs: requestTimeoutMs(ctx, DEFAULT_TIMEOUT_MS),
      });
      budget.settleBytes(granted, result.outcome === "ok" ? result.decodedBytes : 0);
    }
  }

  if (result === null || result.outcome !== "ok") {
    const reason = result === null ? "BUDGET_EXHAUSTED" : fetchUnavailableReason(result);
    const err =
      result === null
        ? collectionError({
            stepKey: STEP,
            capability: "http.root",
            cls: "INTERNAL",
            safeMessage: notes[0] ?? "root request was not attempted",
            url: target.normalizedUrl,
            // A deadline is worth another attempt; an exhausted budget is
            // deterministic and retrying it only spends attempts.
            retryable: notAttempted !== "budget",
          })
        : collectionError({
            stepKey: STEP,
            capability: "http.root",
            cls: classifyFetchFailure(result),
            safeMessage: fetchFailureMessage(result),
            url: target.normalizedUrl,
            retryable: result.outcome === "error",
          });
    errors.push(err);
    for (const capability of ["http.root", "dom.raw", "html.meaningful", "tls.observed"] as const) {
      capabilities.push({ capability, status: unavailable(STEP, reason, err.id) });
    }
    return makePart({
      stepKey: STEP,
      // A refusal we can never talk our way out of — an address we will not
      // dial, a scope rule, an exhausted budget — is an observation, not a
      // step to run twice more. A transient network error still retries.
      status: partStatusFor(false, errors),
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: capabilityEntries(
        capabilities.map((entry) => [entry.capability, entry.status] as const),
      ),
      target,
      dns,
      errors,
      budgetUsed: budget.used,
      notes,
    });
  }

  const httpId = observationId("http", STEP, `root|${target.normalizedUrl}`);
  const http = toHttpObservation({
    id: httpId,
    requestedUrl: target.normalizedUrl,
    result,
    observedAt: ctx.clock.nowIso(),
  });
  capabilities.push({ capability: "http.root", status: available(STEP, [httpId]) });

  /* --------------------------------------------------------------- tls */

  const finalIsHttps = result.finalUrl.startsWith("https://");
  const tlsObservation = toTlsObservation({
    id: observationId("tls", STEP, target.asciiHostname),
    hostname: target.asciiHostname,
    result,
  });
  if (tlsObservation !== null) {
    tls.push(tlsObservation);
    capabilities.push({
      capability: "tls.observed",
      status: available(STEP, [tlsObservation.id]),
    });
  } else if (!finalIsHttps) {
    capabilities.push({
      capability: "tls.observed",
      status: notApplicable("the final url is not https, so no tls session exists"),
    });
  } else {
    capabilities.push({
      capability: "tls.observed",
      status: unavailable(STEP, "NOT_COLLECTED", null),
    });
  }

  /* --------------------------------------------------------------- dom */

  const isHtml = isHtmlContentType(result.contentType);
  const body = result.body;
  let dom: DomFacts | null = null;

  if (body === null) {
    const err = collectionError({
      stepKey: STEP,
      capability: "dom.raw",
      cls: "PARSE",
      safeMessage: "no decoded body was returned for the root document",
      url: result.finalUrl,
      retryable: false,
    });
    errors.push(err);
    capabilities.push({
      capability: "dom.raw",
      status: unavailable(STEP, "PARSE_FAILED", err.id),
    });
    capabilities.push({
      capability: "html.meaningful",
      status: unavailable(STEP, "UPSTREAM_STEP_FAILED", err.id),
    });
  } else {
    dom = parseHtml({
      html: body,
      baseUrl: result.finalUrl,
      // Classify internal/external against the origin the document was SERVED
      // from. Using the pre-redirect origin makes every link on a site that
      // redirects apex -> www (or http -> https) read as off-site.
      origin: originOf(result.finalUrl) ?? target.origin,
      contentType: result.contentType,
      observationId: httpId,
      bodyTruncated: result.truncated,
    });

    switch (dom.documentKind) {
      case "non_html": {
        capabilities.push({
          capability: "dom.raw",
          status: notApplicable(
            `root document content-type is ${result.contentType ?? "unknown"}, not html`,
          ),
        });
        capabilities.push({
          capability: "html.meaningful",
          status: notApplicable("root document is not an html document"),
        });
        break;
      }
      case "malformed_html": {
        const err = collectionError({
          stepKey: STEP,
          capability: "html.meaningful",
          cls: "PARSE",
          safeMessage: "root html is structurally malformed",
          url: result.finalUrl,
          retryable: false,
        });
        errors.push(err);
        capabilities.push({ capability: "dom.raw", status: available(STEP, [httpId]) });
        capabilities.push({
          capability: "html.meaningful",
          status: unavailable(STEP, "PARSE_FAILED", err.id),
        });
        break;
      }
      case "spa_shell": {
        capabilities.push({ capability: "dom.raw", status: available(STEP, [httpId]) });
        // The single most important honesty gate in the product: a JS-only
        // shell means content checks are UNKNOWN, not FAIL.
        capabilities.push({
          capability: "html.meaningful",
          status: unavailable(STEP, "SPA_SHELL", null),
        });
        notes.push(
          "root document is a client-rendered shell; server html carries no meaningful content",
        );
        break;
      }
      default: {
        capabilities.push({ capability: "dom.raw", status: available(STEP, [httpId]) });
        capabilities.push({
          capability: "html.meaningful",
          status: available(STEP, [httpId]),
        });
      }
    }
  }

  if (!isHtml && dom !== null && dom.documentKind !== "non_html") {
    notes.push("root content-type was not html but the body parsed as html");
  }

  root = {
    id: observationId("page", STEP, `root|${target.normalizedUrl}`),
    role: "root",
    sampleId: null,
    http,
    dom,
  };

  return makePart({
    stepKey: STEP,
    status: "succeeded",
    startedAt,
    finishedAt: ctx.clock.nowIso(),
    capabilities: capabilityEntries(
      capabilities.map((entry) => [entry.capability, entry.status] as const),
    ),
    target: { ...target, finalUrl: result.finalUrl },
    dns,
    tls,
    root,
    errors,
    budgetUsed: budget.used,
    notes,
  });
}
