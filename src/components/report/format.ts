// src/components/report/format.ts
//
// Shared, deterministic formatting for the report. Everything here is UTC and
// locale-free on purpose: a report is a factual record, and a server/client
// timezone disagreement would both break hydration and change the document.

import type { ReportFinding } from "@/contracts/api";
import type { CheckState, Severity } from "@/contracts/scanner";
import { SEVERITY_STYLES, STATE_ORDER } from "@/contracts/design";

export function formatUtc(iso: string | null): string {
  if (iso === null) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const stamp = date.toISOString();
  return `${stamp.slice(0, 10)} ${stamp.slice(11, 16)} UTC`;
}

export function formatDurationMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes} m ${seconds} s`;
}

export function shortHash(hash: string, length = 12): string {
  return hash.length <= length ? hash : `${hash.slice(0, length)}…`;
}

/** Values come off the wire as JsonValue. Render them verbatim, never prettify
 *  a string into something it was not. */
export function formatValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "(nothing observed)";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/**
 * The sampled sentence. Every SAMPLED finding must say what it actually covers,
 * in the reader's language, and must never imply the whole site was checked.
 */
export function samplingSentence(
  sampling: NonNullable<ReportFinding["sampling"]>,
): string {
  const unit = sampling.completed === 1 ? sampling.unit : `${sampling.unit}s`;
  const population =
    sampling.populationTotal === null
      ? ""
      : ` out of ${sampling.populationTotal.toLocaleString("en-US")} we know about`;
  const truncated = sampling.truncated
    ? " The sample hit its cap, so there are more we did not fetch."
    : "";
  return `Observed in the ${sampling.completed} ${unit} we sampled${population} — not sitewide.${truncated}`;
}

/** Deterministic report order: worst first, then unresolved, then check id. */
export function compareFindings(a: ReportFinding, b: ReportFinding): number {
  const bySeverity =
    SEVERITY_STYLES[a.severity].rank - SEVERITY_STYLES[b.severity].rank;
  if (bySeverity !== 0) return bySeverity;
  const byState = STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state);
  if (byState !== 0) return byState;
  return a.checkId.localeCompare(b.checkId);
}

export interface StateCounts {
  readonly PASS: number;
  readonly FAIL: number;
  readonly UNKNOWN: number;
  readonly NOT_APPLICABLE: number;
}

export function countStates(findings: readonly ReportFinding[]): StateCounts {
  const counts = { PASS: 0, FAIL: 0, UNKNOWN: 0, NOT_APPLICABLE: 0 };
  for (const finding of findings) counts[finding.state] += 1;
  return counts;
}

export function countSeverity(
  findings: readonly ReportFinding[],
  severity: Severity,
  state: CheckState = "FAIL",
): number {
  return findings.filter((f) => f.severity === severity && f.state === state)
    .length;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
