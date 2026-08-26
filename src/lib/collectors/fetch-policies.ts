// src/lib/collectors/fetch-policies.ts
//
// Step 2 of 8. `/robots.txt` and `/.well-known/security.txt`.
//
// A 404 here is a successful observation, not a failure: `ResourceObservation`
// carries `exists` precisely so "we looked and it was not there" stays distinct
// from "we could not look".

import { DEFAULT_TIMEOUT_MS } from "@/contracts/fetcher";
import type { FetchPurpose, SafeFetchResult } from "@/contracts/fetcher";
// A1's public entrypoint only. Never deep-import src/lib/fetcher/*.
import { parseRobots } from "@/lib/fetcher";
import type {
  CollectionError,
  JsonValue,
  ResourceObservation,
} from "@/contracts/scanner";
import { available, stepCapabilitiesUnavailable, unavailable } from "./capabilities";
import type {
  CapabilityEntry,
  CollectorContext,
  ResourceEntry,
  SnapshotPart,
} from "./types";
import {
  StepBudget,
  capabilityEntries,
  classifyFetchFailure,
  collectionError,
  effectiveOrigin,
  fetchFailureMessage,
  fetchUnavailableReason,
  hasTimeForRequest,
  makeExcerpt,
  makePart,
  observationId,
  originUrl,
  partStatusFor,
  priorTarget,
  requestTimeoutMs,
  toHttpObservation,
  toJsonValue,
} from "./util";

const STEP = "fetch_policies" as const;
const ROBOTS_MAX_BYTES = 192 * 1024;
const SECURITY_TXT_MAX_BYTES = 64 * 1024;

export async function collectPolicies(ctx: CollectorContext): Promise<SnapshotPart> {
  const startedAt = ctx.clock.nowIso();
  const budget = new StepBudget(ctx.fetcher.budget, ctx.budget);
  const errors: CollectionError[] = [];
  const notes: string[] = [];
  const resources: ResourceEntry[] = [];
  const capabilities: CapabilityEntry[] = [];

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

  /* ------------------------------------------------------------ robots */

  // The origin the site actually settled on, not the one the user typed: a
  // redirect chain that `capture_root` already walked must not be re-walked
  // here, because every hop costs one of this step's two request tokens.
  const origin = effectiveOrigin(target);
  const robotsUrl = originUrl(origin, "/robots.txt");
  const robots = await fetchResource(ctx, budget, {
    url: robotsUrl,
    kind: "robots",
    accept: "text/plain,*/*;q=0.5",
    maxBytes: ROBOTS_MAX_BYTES,
    purpose: "policies",
  });

  if (robots.observation === null) {
    const err = failureError(STEP, robots.failure, "robots", robotsUrl, notes, robots.reason);
    errors.push(err);
    capabilities.push({
      capability: "robots",
      status: unavailable(STEP, robots.reason, err.id),
    });
  } else {
    const parsed = parseRobotsTxt(robots.body ?? "", robots.observation.exists);
    resources.push({
      slot: "robots",
      observation: { ...robots.observation, parsed: parsed.value, parseErrors: parsed.errors },
    });
    capabilities.push({
      capability: "robots",
      status: available(STEP, [robots.observation.http.id]),
    });
  }

  /* ------------------------------------------------------ security.txt */

  const securityUrl = originUrl(origin, "/.well-known/security.txt");
  const security = await fetchResource(ctx, budget, {
    url: securityUrl,
    kind: "security_txt",
    accept: "text/plain,*/*;q=0.5",
    maxBytes: SECURITY_TXT_MAX_BYTES,
    purpose: "policies",
  });

  if (security.observation === null) {
    const err = failureError(
      STEP,
      security.failure,
      "security_txt",
      securityUrl,
      notes,
      security.reason,
    );
    errors.push(err);
    capabilities.push({
      capability: "security_txt",
      status: unavailable(STEP, security.reason, err.id),
    });
  } else {
    const parsed = parseSecurityTxt(security.body ?? "", security.observation.exists);
    resources.push({
      slot: "securityTxt",
      observation: {
        ...security.observation,
        parsed: parsed.value,
        parseErrors: parsed.errors,
      },
    });
    capabilities.push({
      capability: "security_txt",
      status: available(STEP, [security.observation.http.id]),
    });
  }

  return makePart({
    stepKey: STEP,
    status: partStatusFor(resources.length > 0, errors),
    startedAt,
    finishedAt: ctx.clock.nowIso(),
    capabilities: capabilityEntries(
      capabilities.map((entry) => [entry.capability, entry.status] as const),
    ),
    resources: resources.sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0)),
    errors,
    budgetUsed: budget.used,
    notes,
  });
}

/* ------------------------------------------------------------ fetch helper */

export interface ResourceFetch {
  readonly observation: ResourceObservation<JsonValue> | null;
  readonly body: string | null;
  readonly failure: SafeFetchResult | null;
  readonly reason: ReturnType<typeof fetchUnavailableReason>;
}

export async function fetchResource(
  ctx: CollectorContext,
  budget: StepBudget,
  spec: {
    readonly url: string;
    readonly kind: ResourceObservation<JsonValue>["kind"];
    readonly accept: string;
    readonly maxBytes: number;
    readonly purpose: FetchPurpose;
  },
): Promise<ResourceFetch> {
  if (!hasTimeForRequest(ctx)) {
    return { observation: null, body: null, failure: null, reason: "TIMEOUT" };
  }
  if (!budget.reserveRequest()) {
    return { observation: null, body: null, failure: null, reason: "BUDGET_EXHAUSTED" };
  }
  const granted = budget.reserveBytes(spec.maxBytes);
  if (granted === 0) {
    return { observation: null, body: null, failure: null, reason: "BUDGET_EXHAUSTED" };
  }

  const result = await ctx.fetcher.fetch({
    url: spec.url,
    method: "GET",
    purpose: spec.purpose,
    accept: spec.accept,
    maxDecodedBytes: granted,
    timeoutMs: requestTimeoutMs(ctx, DEFAULT_TIMEOUT_MS),
  });
  budget.settleBytes(granted, result.outcome === "ok" ? result.decodedBytes : 0);

  if (result.outcome !== "ok") {
    return {
      observation: null,
      body: null,
      failure: result,
      reason: fetchUnavailableReason(result),
    };
  }

  const http = toHttpObservation({
    id: observationId("http", ctx.stepKey, `${spec.kind}|${spec.url}`),
    requestedUrl: spec.url,
    result,
    observedAt: ctx.clock.nowIso(),
  });

  return {
    observation: {
      id: observationId("res", ctx.stepKey, `${spec.kind}|${spec.url}`),
      kind: spec.kind,
      http,
      exists: result.status >= 200 && result.status < 300,
      parsed: null,
      parseErrors: [],
      excerpt: makeExcerpt(result.body),
    },
    body: result.body,
    failure: null,
    reason: "FETCH_FAILED",
  };
}

export function failureError(
  stepKey: CollectorContext["stepKey"],
  failure: ResourceFetch["failure"],
  capability: "robots" | "security_txt" | "sitemap" | "llms" | "manifest",
  url: string,
  notes: string[],
  reason: ResourceFetch["reason"] | null = null,
): CollectionError {
  if (failure === null) {
    // Never attempted. A deadline is worth another attempt; an exhausted
    // budget is deterministic, so retrying it just spends attempts to reach
    // the same answer.
    const outOfBudget = reason === "BUDGET_EXHAUSTED";
    notes.push(
      `${capability}: not attempted (${outOfBudget ? "budget" : "deadline"})`,
    );
    return collectionError({
      stepKey,
      capability,
      cls: "INTERNAL",
      safeMessage: outOfBudget
        ? "request was not attempted: the step request budget was exhausted"
        : "request was not attempted: the step deadline was reached",
      url,
      retryable: !outOfBudget,
    });
  }
  return collectionError({
    stepKey,
    capability,
    cls: classifyFetchFailure(failure),
    safeMessage: fetchFailureMessage(failure),
    url,
    retryable: failure.outcome === "error",
  });
}

/* ------------------------------------------------------------ robots.txt */

export interface ParsedResource {
  readonly value: JsonValue;
  readonly errors: readonly string[];
}

interface RobotsGroup {
  readonly userAgents: string[];
  readonly allow: string[];
  readonly disallow: string[];
  /** Mutable: this is the line-scan builder's accumulator, not a snapshot type. */
  crawlDelay: number | null;
}

/**
 * A1 owns robots semantics; we call `parseRobots` and record what it returned.
 * Because its exact return shape is A1's business, sitemap discovery also runs
 * a defensive line scan over the raw text and unions the two — discovery must
 * never silently lose a `Sitemap:` directive to a shape mismatch.
 */
export function parseRobotsTxt(text: string, exists: boolean): ParsedResource {
  const errors: string[] = [];
  if (!exists) {
    return { value: { exists: false, sitemaps: [], groups: [] }, errors };
  }

  let providerParsed: JsonValue = null;
  try {
    providerParsed = toJsonValue(parseRobots(text) as unknown);
  } catch (error) {
    errors.push(
      `parseRobots threw: ${error instanceof Error ? error.name : "unknown"}`,
    );
  }

  const groups: RobotsGroup[] = [];
  const sitemaps = new Set<string>();
  let current: RobotsGroup | null = null;
  let lastWasUserAgent = false;

  for (const rawLine of text.split("\n")) {
    const line = rawLine.split("#", 1)[0]?.trim() ?? "";
    if (line === "") continue;
    const idx = line.indexOf(":");
    if (idx <= 0) {
      errors.push(`unparsable directive: ${line.slice(0, 80)}`);
      continue;
    }
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    switch (field) {
      case "user-agent": {
        if (current === null || !lastWasUserAgent) {
          current = { userAgents: [], allow: [], disallow: [], crawlDelay: null };
          groups.push(current);
        }
        current.userAgents.push(value.toLowerCase());
        lastWasUserAgent = true;
        break;
      }
      case "allow": {
        if (current !== null) current.allow.push(value);
        lastWasUserAgent = false;
        break;
      }
      case "disallow": {
        if (current !== null) current.disallow.push(value);
        lastWasUserAgent = false;
        break;
      }
      case "crawl-delay": {
        const n = Number.parseFloat(value);
        if (current !== null && Number.isFinite(n)) current.crawlDelay = n;
        lastWasUserAgent = false;
        break;
      }
      case "sitemap": {
        if (value !== "") sitemaps.add(value);
        lastWasUserAgent = false;
        break;
      }
      default: {
        lastWasUserAgent = false;
      }
    }
  }

  for (const url of extractProviderSitemaps(providerParsed)) sitemaps.add(url);

  return {
    value: {
      exists: true,
      sitemaps: [...sitemaps].sort(),
      groups: groups.map((g) => ({
        userAgents: [...g.userAgents].sort(),
        allow: g.allow,
        disallow: g.disallow,
        crawlDelay: g.crawlDelay,
      })),
      providerParsed,
    },
    errors,
  };
}

/** Pull sitemap URLs out of whatever shape A1's parseRobots returned. */
function extractProviderSitemaps(parsed: JsonValue): string[] {
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return [];
  }
  const record = parsed as { readonly [key: string]: JsonValue };
  const out: string[] = [];
  for (const key of ["sitemaps", "sitemapUrls", "sitemap"]) {
    const value = record[key];
    if (typeof value === "string" && value !== "") out.push(value);
    if (Array.isArray(value)) {
      for (const item of value) if (typeof item === "string" && item !== "") out.push(item);
    }
  }
  return out;
}

/** Sitemap URLs declared by robots.txt, read back out of the parsed value. */
export function robotsSitemaps(parsed: JsonValue | null): string[] {
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return [];
  const value = (parsed as { readonly [key: string]: JsonValue })["sitemaps"];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

/* ---------------------------------------------------------- security.txt */

export function parseSecurityTxt(text: string, exists: boolean): ParsedResource {
  const errors: string[] = [];
  if (!exists) return { value: { exists: false, fields: {} }, errors };

  const fields: Record<string, string[]> = {};
  let signed = false;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line === "") continue;
    if (line.startsWith("-----BEGIN PGP")) {
      signed = true;
      continue;
    }
    if (line.startsWith("#") || line.startsWith("-----")) continue;
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    const bucket = fields[key];
    if (bucket) bucket.push(value);
    else fields[key] = [value];
  }

  if (fields["contact"] === undefined) errors.push("missing required field: Contact");
  if (fields["expires"] === undefined) errors.push("missing required field: Expires");

  const sorted: Record<string, JsonValue> = {};
  for (const key of Object.keys(fields).sort()) sorted[key] = fields[key] ?? [];

  return { value: { exists: true, signed, fields: sorted }, errors };
}
