// src/components/report/PillarGrid.tsx
//
// The eleven scored pillars. `stack` carries no weight and is diagnostic, so it
// is reported separately rather than as a twelfth tile pretending to be scored.
//
// A pillar with no known (PASS|FAIL) weight scores `null`. It renders as
// "Not assessed" — never as 0, which would read as a failing pillar.

import * as React from "react";
import Link from "next/link";
import type { ReportFinding } from "@/contracts/api";
import type { Pillar, Severity } from "@/contracts/scanner";
import type { PillarScore } from "@/contracts/ruleset";
import { PILLAR_WEIGHTS } from "@/contracts/ruleset";
import {
  PILLAR_ICONS,
  PILLAR_LABELS,
  PILLAR_ORDER,
  SEVERITY_ORDER,
  SEVERITY_STYLES,
} from "@/contracts/design";
import { coverageLevel, cn } from "@/components/ui";

export function pillarAnchor(pillar: Pillar): string {
  return `pillar-${pillar}`;
}

/** The eleven scored pillars, in report order. */
export const SCORED_PILLARS: readonly Pillar[] = PILLAR_ORDER.filter(
  (pillar) => PILLAR_WEIGHTS[pillar] > 0,
);

export interface PillarGridProps {
  pillars: readonly PillarScore[];
  findings: readonly ReportFinding[];
  className?: string;
}

export function PillarGrid({ pillars, findings, className }: PillarGridProps) {
  const byPillar = new Map<Pillar, PillarScore>();
  for (const entry of pillars) byPillar.set(entry.pillar, entry);

  return (
    <div
      className={cn(
        "grid gap-3 sm:grid-cols-2 lg:grid-cols-3",
        className,
      )}
    >
      {SCORED_PILLARS.map((pillar) => {
        const entry = byPillar.get(pillar);
        const Icon = PILLAR_ICONS[pillar];
        const pillarFindings = findings.filter((f) => f.pillar === pillar);
        const failures = SEVERITY_ORDER.map((severity: Severity) => ({
          severity,
          count: pillarFindings.filter(
            (f) => f.state === "FAIL" && f.severity === severity,
          ).length,
        })).filter((row) => row.count > 0);

        const score = entry?.score ?? null;
        const coverage = entry?.coverage ?? null;
        const level = coverageLevel(coverage);
        const unknowns = pillarFindings.filter(
          (f) => f.state === "UNKNOWN",
        ).length;

        return (
          <Link
            key={pillar}
            href={`#${pillarAnchor(pillar)}`}
            className={cn(
              "pf-pillar group flex flex-col gap-2 rounded-card border border-line bg-surface p-3.5",
              "transition-colors duration-150 ease-out hover:border-line-strong hover:bg-surface-2",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-brand",
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-medium text-ink">
                <Icon size={15} aria-hidden="true" className="text-ink-3" />
                {PILLAR_LABELS[pillar]}
              </span>
              <span className="shrink-0 text-right">
                {score === null ? (
                  <span className="text-xs font-semibold text-ink-3">
                    Not assessed
                  </span>
                ) : (
                  <span className="text-xl font-semibold tabular-nums text-ink">
                    {Math.round(score)}
                    <span className="ml-0.5 text-xs font-normal text-ink-3">
                      /100
                    </span>
                  </span>
                )}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div
                className="h-1.5 flex-1 overflow-hidden rounded-pill bg-surface-3"
                aria-hidden="true"
              >
                <div
                  className={cn(
                    "h-full rounded-pill",
                    level === "solid"
                      ? "bg-accent"
                      : level === "provisional"
                        ? "bg-warning"
                        : "bg-unknown",
                  )}
                  style={{
                    width: `${coverage === null ? 0 : Math.max(0, Math.min(100, coverage))}%`,
                  }}
                />
              </div>
              <span className="text-[11px] tabular-nums text-ink-3">
                {coverage === null
                  ? "coverage unknown"
                  : `${Math.round(coverage)}% coverage`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {score === null ? (
                <span className="text-ink-3">
                  {pillarFindings.length === 0
                    ? "No checks ran for this pillar."
                    : "Nothing here resolved to a pass or a fail, so there is no score to give."}
                </span>
              ) : failures.length === 0 ? (
                <span className="text-pass">No failures found</span>
              ) : (
                failures.map((row) => {
                  const style = SEVERITY_STYLES[row.severity];
                  const RowIcon = style.icon;
                  return (
                    <span
                      key={row.severity}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-pill border px-1.5 py-0.5 tabular-nums",
                        style.className,
                      )}
                    >
                      <RowIcon size={11} aria-hidden="true" />
                      {row.count} {style.label.toLowerCase()}
                      {row.count === 1 ? "" : "s"}
                    </span>
                  );
                })
              )}
              {unknowns > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-pill border border-unknown/25 bg-unknown-soft px-1.5 py-0.5 tabular-nums text-unknown">
                  {unknowns} unknown
                </span>
              ) : null}
            </div>
          </Link>
        );
      })}
    </div>
  );
}
