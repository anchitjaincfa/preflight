// src/components/marketing/PillarGrid.tsx — the eleven scored pillars.
// Owned by A8. Server component.
//
// Labels come from PILLAR_LABELS and icons from PILLAR_ICONS, so a pillar reads
// identically here and inside a report. Counts come from CHECKS_PER_PILLAR,
// which is derived from docs/CHECK_CATALOG.md.

import { PILLAR_ICONS } from "@/contracts/design";
import { Card, CardBody } from "@/components/ui";
import {
  SCORED_PILLAR_SUMMARIES,
  STACK_PILLAR_SUMMARY,
  type PillarSummary,
} from "./content";

function PillarCard({ summary }: { readonly summary: PillarSummary }) {
  const Icon = PILLAR_ICONS[summary.pillar];
  return (
    <Card tone="raised" className="h-full">
      <CardBody className="flex h-full flex-col gap-2">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-control bg-brand-soft text-brand-ink"
          >
            <Icon size={16} />
          </span>
          <h3 className="min-w-0 text-base font-semibold text-ink">
            {summary.label}
          </h3>
        </div>
        <p className="text-sm text-ink-2">{summary.blurb}</p>
        <p className="mt-auto pt-2 text-xs font-medium tabular-nums text-ink-3">
          {summary.checks} {summary.checks === 1 ? "check" : "checks"}
        </p>
      </CardBody>
    </Card>
  );
}

export interface PillarGridProps {
  /** Adds the diagnostic stack fingerprint after the eleven scored pillars. */
  readonly includeStack?: boolean;
}

export function PillarGrid({ includeStack = false }: PillarGridProps) {
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {SCORED_PILLAR_SUMMARIES.map((summary) => (
        <li key={summary.pillar}>
          <PillarCard summary={summary} />
        </li>
      ))}
      {includeStack ? (
        <li key={STACK_PILLAR_SUMMARY.pillar}>
          <PillarCard summary={STACK_PILLAR_SUMMARY} />
        </li>
      ) : null}
    </ul>
  );
}
