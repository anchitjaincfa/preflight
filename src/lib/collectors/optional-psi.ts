// src/lib/collectors/optional-psi.ts
//
// Step 7 of 8. Google PageSpeed Insights, mobile strategy. OPTIONAL evidence.
//
// COMMANDMENT 12 NOTE — this is NOT a violation:
// the request below goes to `https://www.googleapis.com/...`, a fixed, trusted,
// first-party API endpoint. It is not a request to the scan target. The target
// URL travels as a *query parameter value* to Google; no socket is ever opened
// to the target here. The SafeFetcher exists to stop us dialling attacker-
// controlled hosts, and googleapis.com is not attacker-controlled. Every
// request that does reach the target still goes through `ctx.fetcher`.
//
// The scan request/byte ledger is deliberately NOT charged for this call: it
// measures outbound load on the scanned site, and this call places none.
//
// If the key is missing we return UNAVAILABLE / OPTIONAL_KEY_MISSING. We never
// invent a score, never estimate one from our own timings, and never carry a
// stale one forward.

import type { CollectionError, JsonValue, ScanSnapshot } from "@/contracts/scanner";
import { available, unavailable } from "./capabilities";
import type { CollectorContext, SnapshotPart } from "./types";
import {
  collectionError,
  makePart,
  priorTarget,
  remainingMs,
  toJsonValue,
} from "./util";

const STEP = "optional_psi" as const;
const PSI_ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
const PSI_MAX_TIMEOUT_MS = 25_000;

/**
 * Lab audits we record, as `snapshot key -> lighthouse audit id`, read from the
 * audit's `numericValue`. Anything absent from the response stays null: a
 * metric PSI did not report is absent, never zero (COMMANDMENT 17).
 *
 * Key names are chosen to be the ones the PSI checks look up first, so no
 * consumer has to guess at our spelling.
 */
const METRIC_AUDITS: Readonly<Record<string, string>> = {
  cumulativeLayoutShift: "cumulative-layout-shift",
  firstContentfulPaint: "first-contentful-paint",
  interactive: "interactive",
  largestContentfulPaint: "largest-contentful-paint",
  renderBlockingResources: "render-blocking-resources",
  serverResponseTime: "server-response-time",
  speedIndex: "speed-index",
  totalBlockingTime: "total-blocking-time",
  totalByteWeight: "total-byte-weight",
  unusedJavascript: "unused-javascript",
};

/**
 * Audits recorded by their pass/fail `score` (0..1) rather than a numeric
 * value. These are the mobile questions a single HTML fetch honestly cannot
 * answer, so we pass through exactly what the remote browser reported.
 */
const SCORE_AUDITS: Readonly<Record<string, string>> = {
  contentWidth: "content-width",
  fontSize: "font-size",
  tapTargets: "tap-targets",
  viewport: "viewport",
};

/** Lighthouse category scores, recorded on a 0..100 scale. */
const CATEGORY_SCORES: Readonly<Record<string, string>> = {
  accessibilityScore: "accessibility",
  bestPracticesScore: "best-practices",
  performanceCategoryScore: "performance",
  seoScore: "seo",
};

/**
 * CrUX field metrics, as `snapshot key -> [crux metric id, divisor]`.
 *
 * CrUX reports CLS as an integer hundredth (10 means 0.10), so it is divided
 * by 100 here; the millisecond metrics are passed through. Google has said the
 * field block in PSI is planned for discontinuation, so `fieldDataPresent` and
 * `fieldOriginFallback` record explicitly whether this describes THIS URL or
 * the whole origin — a reader must never mistake origin data for page data.
 */
const FIELD_METRICS: Readonly<Record<string, readonly [string, number]>> = {
  fieldClsP75: ["CUMULATIVE_LAYOUT_SHIFT_SCORE", 100],
  fieldFcpMs: ["FIRST_CONTENTFUL_PAINT_MS", 1],
  fieldInpMs: ["INTERACTION_TO_NEXT_PAINT", 1],
  fieldLcpMs: ["LARGEST_CONTENTFUL_PAINT_MS", 1],
  fieldTtfbMs: ["EXPERIMENTAL_TIME_TO_FIRST_BYTE", 1],
};

export async function collectPsi(ctx: CollectorContext): Promise<SnapshotPart> {
  const startedAt = ctx.clock.nowIso();
  const errors: CollectionError[] = [];

  const apiKey = ctx.secrets.psiApiKey;
  if (apiKey === null || apiKey === "") {
    return makePart({
      stepKey: STEP,
      status: "skipped",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: [
        { capability: "psi", status: unavailable(STEP, "OPTIONAL_KEY_MISSING", null) },
      ],
      notes: ["PSI_API_KEY is not configured; no PageSpeed Insights data was collected"],
    });
  }

  const target = priorTarget(ctx.prior);
  const auditUrl = target?.finalUrl ?? target?.normalizedUrl ?? null;
  if (auditUrl === null) {
    return makePart({
      stepKey: STEP,
      status: "failed",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: [
        { capability: "psi", status: unavailable(STEP, "UPSTREAM_STEP_FAILED", null) },
      ],
      notes: ["capture_root produced no url to audit"],
    });
  }

  const timeoutMs = Math.max(
    2_000,
    Math.min(PSI_MAX_TIMEOUT_MS, remainingMs(ctx) - 1_000),
  );

  let payload: unknown;
  try {
    const url = new URL(PSI_ENDPOINT);
    url.searchParams.set("url", auditUrl);
    url.searchParams.set("strategy", "mobile");
    // The catalog asks for the performance and accessibility categories; the
    // remaining two cost nothing extra on the same run.
    for (const category of ["performance", "accessibility", "best-practices", "seo"]) {
      url.searchParams.append("category", category);
    }
    url.searchParams.set("key", apiKey);

    // Plain fetch to googleapis.com. See the COMMANDMENT 12 note at the top.
    const response = await fetch(url, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`psi responded ${response.status}`);
    }
    payload = (await response.json()) as unknown;
  } catch (error) {
    const err = collectionError({
      stepKey: STEP,
      capability: "psi",
      cls: "OPTIONAL_PROVIDER",
      safeMessage:
        error instanceof Error && error.name === "TimeoutError"
          ? "pagespeed insights timed out"
          : "pagespeed insights request failed",
      url: null,
      retryable: true,
    });
    errors.push(err);
    return makePart({
      stepKey: STEP,
      status: "failed",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: [{ capability: "psi", status: unavailable(STEP, "FETCH_FAILED", err.id) }],
      errors,
      notes: ["optional provider failed; performance evidence stays UNKNOWN, never invented"],
    });
  }

  const psi = extractPsi(payload, ctx.clock.nowIso());
  if (psi === null) {
    const err = collectionError({
      stepKey: STEP,
      capability: "psi",
      cls: "PARSE",
      safeMessage: "pagespeed insights response had no lighthouse result",
      url: null,
      retryable: false,
    });
    errors.push(err);
    return makePart({
      stepKey: STEP,
      status: "failed",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: [{ capability: "psi", status: unavailable(STEP, "PARSE_FAILED", err.id) }],
      errors,
    });
  }

  return makePart({
    stepKey: STEP,
    status: "succeeded",
    startedAt,
    finishedAt: ctx.clock.nowIso(),
    capabilities: [{ capability: "psi", status: available(STEP, []) }],
    psi,
    notes: [
      `pagespeed insights, mobile strategy, lighthouse ${psi.lighthouseVersion}`,
      "one lab run in one region; it does not establish real-user performance",
    ],
  });
}

/** Pure extraction, exported so tests can feed a recorded response. */
export function extractPsi(
  payload: unknown,
  fetchedAt: string,
): ScanSnapshot["optional"]["psi"] {
  const root = toJsonValue(payload);
  if (root === null || typeof root !== "object" || Array.isArray(root)) return null;
  const record = root as { readonly [key: string]: JsonValue };
  const lighthouse = record["lighthouseResult"];
  if (lighthouse === null || lighthouse === undefined) return null;
  if (typeof lighthouse !== "object" || Array.isArray(lighthouse)) return null;
  const lhr = lighthouse as { readonly [key: string]: JsonValue };

  const version = lhr["lighthouseVersion"];
  const lighthouseVersion = typeof version === "string" ? version : "unknown";

  const categoryRecord = asRecord(lhr["categories"]);
  const auditRecord = asRecord(lhr["audits"]);

  const metrics: Record<string, number | null> = {};

  // Lab metrics, from each audit's numericValue.
  for (const key of Object.keys(METRIC_AUDITS).sort()) {
    metrics[key] = round3(
      numberAt(asRecord(auditRecord?.[METRIC_AUDITS[key] as string]), "numericValue"),
    );
  }

  // Mobile-only audits, from each audit's 0..1 score.
  for (const key of Object.keys(SCORE_AUDITS).sort()) {
    metrics[key] = round3(
      numberAt(asRecord(auditRecord?.[SCORE_AUDITS[key] as string]), "score"),
    );
  }

  // Category scores, normalised to 0..100.
  for (const key of Object.keys(CATEGORY_SCORES).sort()) {
    const raw = numberAt(asRecord(categoryRecord?.[CATEGORY_SCORES[key] as string]), "score");
    metrics[key] = raw === null ? null : Math.round(raw * 100);
  }
  const performanceScore = metrics["performanceCategoryScore"] ?? null;

  // CrUX field data. `loadingExperience` describes the URL unless
  // `origin_fallback` is set, in which case it describes the whole origin.
  const loading = asRecord(record["loadingExperience"]);
  const fieldMetrics = asRecord(loading?.["metrics"]);
  const originFallback = loading?.["origin_fallback"] === true;
  let fieldPresent = false;
  for (const key of Object.keys(FIELD_METRICS).sort()) {
    const spec = FIELD_METRICS[key] as readonly [string, number];
    const percentile = numberAt(asRecord(fieldMetrics?.[spec[0]]), "percentile");
    const value = percentile === null ? null : round3(percentile / spec[1]);
    metrics[key] = value;
    if (value !== null) fieldPresent = true;
  }
  // Recorded as flags so a reader can never mistake origin data for page data.
  metrics["fieldDataPresent"] = fieldPresent ? 1 : 0;
  metrics["fieldOriginFallback"] = fieldPresent && originFallback ? 1 : 0;

  return {
    strategy: "mobile",
    lighthouseVersion,
    performanceScore,
    metrics,
    fetchedAt,
  };
}

/* ---------------------------------------------------------------- helpers */

function asRecord(value: JsonValue | undefined): { readonly [k: string]: JsonValue } | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  return value as { readonly [k: string]: JsonValue };
}

function numberAt(
  record: { readonly [k: string]: JsonValue } | null,
  key: string,
): number | null {
  if (record === null) return null;
  const raw = record[key];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function round3(value: number | null): number | null {
  return value === null ? null : Math.round(value * 1000) / 1000;
}
