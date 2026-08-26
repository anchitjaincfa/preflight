// src/components/report/FindingsSections.tsx
//
// The findings, grouped by pillar, with a filter that is a view control and
// nothing more. Filtered-out cards are hidden on screen but kept in the DOM
// with `print:block`, so Cmd-P always produces the complete document — a
// printed report that silently dropped four fifths of its findings would be a
// lie of omission.

"use client";

import * as React from "react";
import type { FixPromptSummary, ReportFinding } from "@/contracts/api";
import type { CheckState, Pillar } from "@/contracts/scanner";
import {
  PILLAR_ICONS,
  PILLAR_LABELS,
  STATE_STYLES,
} from "@/contracts/design";
import { Chip, EmptyState, cn } from "@/components/ui";
import { FindingCard } from "./FindingCard";
import { compareFindings } from "./format";
import { SCORED_PILLARS, pillarAnchor } from "./PillarGrid";

type Filter = "all" | CheckState;

const FILTERS: readonly { id: Filter; label: string }[] = [
  { id: "all", label: "Everything" },
  { id: "FAIL", label: "Needs fixing" },
  { id: "UNKNOWN", label: "Unknown" },
  { id: "PASS", label: "Passing" },
  { id: "NOT_APPLICABLE", label: "Not applicable" },
];

export interface FindingsSectionsProps {
  findings: readonly ReportFinding[];
  fixPrompts: readonly FixPromptSummary[];
  demo: boolean;
}

export function FindingsSections({
  findings,
  fixPrompts,
  demo,
}: FindingsSectionsProps) {
  const [filter, setFilter] = React.useState<Filter>("all");

  const promptsByCheck = React.useMemo(() => {
    const map = new Map<string, FixPromptSummary[]>();
    for (const prompt of fixPrompts) {
      const list = map.get(prompt.checkId);
      if (list === undefined) map.set(prompt.checkId, [prompt]);
      else list.push(prompt);
    }
    return map;
  }, [fixPrompts]);

  const counts = React.useMemo(() => {
    const base: Record<Filter, number> = {
      all: findings.length,
      PASS: 0,
      FAIL: 0,
      UNKNOWN: 0,
      NOT_APPLICABLE: 0,
    };
    for (const finding of findings) base[finding.state] += 1;
    return base;
  }, [findings]);

  const matches = React.useCallback(
    (finding: ReportFinding) => filter === "all" || finding.state === filter,
    [filter],
  );

  const visibleTotal = findings.filter(matches).length;

  return (
    <section className="flex flex-col gap-6">
      <div
        data-print="hide"
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label="Filter findings by result"
      >
        {FILTERS.map((item) => (
          <Chip
            key={item.id}
            selected={filter === item.id}
            count={counts[item.id]}
            icon={item.id === "all" ? undefined : STATE_STYLES[item.id].icon}
            onToggle={() => setFilter(item.id)}
          >
            {item.label}
          </Chip>
        ))}
      </div>

      {visibleTotal === 0 ? (
        <EmptyState
          size="sm"
          title="Nothing matches that filter"
          description="Every finding is still in this report — and still in the printed version. Choose another filter to see it."
        />
      ) : null}

      {SCORED_PILLARS.map((pillar: Pillar, index) => {
        const pillarFindings = findings
          .filter((finding) => finding.pillar === pillar)
          .slice()
          .sort(compareFindings);
        const visible = pillarFindings.filter(matches);
        const Icon = PILLAR_ICONS[pillar];

        return (
          <section
            key={pillar}
            id={pillarAnchor(pillar)}
            data-pillar={pillar}
            data-print-break={index === 0 ? undefined : "page"}
            className={cn(
              "scroll-mt-6",
              visible.length === 0 && pillarFindings.length > 0
                ? "hidden print:block"
                : "",
            )}
          >
            <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line pb-2">
              <h3 className="inline-flex items-center gap-2 text-lg font-semibold text-ink">
                <Icon size={17} aria-hidden="true" className="text-ink-3" />
                {PILLAR_LABELS[pillar]}
              </h3>
              <span className="text-xs tabular-nums text-ink-3">
                {pillarFindings.length}{" "}
                {pillarFindings.length === 1 ? "check" : "checks"}
                {visible.length !== pillarFindings.length
                  ? ` · ${visible.length} shown`
                  : ""}
              </span>
            </header>

            {pillarFindings.length === 0 ? (
              <p className="mt-3 text-sm text-ink-2">
                No checks in this pillar produced a result for this scan.
              </p>
            ) : (
              <div className="mt-3 flex flex-col gap-3">
                {pillarFindings.map((finding) => (
                  <div
                    key={finding.checkId}
                    className={matches(finding) ? "" : "hidden print:block"}
                  >
                    <FindingCard
                      finding={finding}
                      demo={demo}
                      prompts={promptsByCheck.get(finding.checkId) ?? []}
                      defaultOpen={
                        finding.state === "FAIL" &&
                        (finding.severity === "blocker" ||
                          finding.severity === "critical")
                      }
                    />
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </section>
  );
}
