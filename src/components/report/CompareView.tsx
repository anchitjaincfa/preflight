// src/components/report/CompareView.tsx
//
// Two scans, side by side.
//
// The one rule that matters: two scans only compare when the ruleset hash, the
// evaluation profile and the evidence schema all match. When they do not, this
// component renders the explanation and refuses to compute a delta — a parser
// change must never be presented to a customer as a change to their site.
//
// And a delta is `to - from`. A positive number is always an improvement; the
// sign is never flipped to make a number look better.

import * as React from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Scale } from "lucide-react";
import type { CompareResponse, CompareSide } from "@/contracts/api";
import { PILLAR_ICONS, PILLAR_LABELS } from "@/contracts/design";
import {
  Alert,
  Badge,
  Card,
  CardBody,
  CardHeader,
  ScoreRing,
  cn,
} from "@/components/ui";
import { formatUtc } from "./format";

function SideCard({ side, label }: { side: CompareSide; label: string }) {
  return (
    <Card>
      <CardBody className="flex flex-col items-center gap-3 text-center">
        <span className="text-xs font-semibold tracking-wide text-ink-3 uppercase">
          {label}
        </span>
        <ScoreRing
          size="sm"
          score={side.score}
          coverage={side.coverage}
          headlineStatus={side.headlineStatus ?? "INSUFFICIENT_EVIDENCE"}
        />
        <Link
          href={`/r/${side.jobId}`}
          className="font-mono text-xs break-all text-brand underline-offset-4 hover:underline"
        >
          {side.url}
        </Link>
        <span className="text-xs text-ink-3">
          {formatUtc(side.finishedAt)}
          {side.coverage === null
            ? " · coverage unknown"
            : ` · ${Math.round(side.coverage)}% coverage`}
        </span>
      </CardBody>
    </Card>
  );
}

function DeltaCell({ delta }: { delta: number | null }) {
  if (delta === null) {
    return <span className="text-xs text-ink-3">no delta</span>;
  }
  if (delta === 0) {
    return (
      <span className="inline-flex items-center gap-1 text-sm tabular-nums text-ink-2">
        <ArrowRight size={14} aria-hidden="true" />
        no change
      </span>
    );
  }
  const improved = delta > 0;
  const Icon = improved ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-sm font-semibold tabular-nums",
        improved ? "text-pass" : "text-blocker",
      )}
    >
      <Icon size={14} aria-hidden="true" />
      {improved ? "+" : ""}
      {Math.round(delta)}
      <span className="sr-only">
        {improved ? "points better" : "points worse"}
      </span>
    </span>
  );
}

export interface CompareViewProps {
  comparison: CompareResponse;
}

export function CompareView({ comparison }: CompareViewProps) {
  const { a, b, comparable, reason, deltas, resolved, regressed } = comparison;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <SideCard side={a} label="Before" />
        <SideCard side={b} label="After" />
      </div>

      {!comparable ? (
        <Alert
          tone="warning"
          icon={Scale}
          title="These two scans are not comparable, so we are not showing a delta"
        >
          <p>
            {reason ??
              "The two scans were produced under different conditions."}
          </p>
          <p className="mt-2">
            A delta only means something when the ruleset hash, the evaluation
            profile and the evidence schema all match. If any of them changed
            between the two runs, a difference in the numbers could be a change
            in how we measure rather than a change in the site — and presenting
            that as progress or regression would be dishonest. Rescan both sites
            on the same ruleset and this page will show the comparison.
          </p>
        </Alert>
      ) : (
        <>
          <Card>
            <CardHeader
              title="Change by pillar"
              description="Positive is better. The delta is the later score minus the earlier one, and a pillar that was never assessed on either side has no delta at all."
            />
            <CardBody>
              {deltas.length === 0 ? (
                <p className="text-sm text-ink-2">
                  No pillar-level deltas were produced for this pair.
                </p>
              ) : (
                <ul className="flex flex-col">
                  {deltas.map((row) => {
                    const Icon = PILLAR_ICONS[row.pillar];
                    return (
                      <li
                        key={row.pillar}
                        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line py-2 last:border-b-0"
                      >
                        <span className="inline-flex items-center gap-2 text-sm text-ink">
                          <Icon
                            size={14}
                            aria-hidden="true"
                            className="text-ink-3"
                          />
                          {PILLAR_LABELS[row.pillar]}
                        </span>
                        <span className="flex items-center gap-4">
                          <span className="text-xs tabular-nums text-ink-2">
                            {row.from === null
                              ? "not assessed"
                              : Math.round(row.from)}
                            {" → "}
                            {row.to === null
                              ? "not assessed"
                              : Math.round(row.to)}
                          </span>
                          <DeltaCell delta={row.delta} />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardBody>
          </Card>

          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader
                title="Resolved"
                description="Checks that were failing before and are passing now."
                actions={
                  <Badge tone="pass" icon={null}>
                    {resolved.length}
                  </Badge>
                }
              />
              <CardBody>
                {resolved.length === 0 ? (
                  <p className="text-sm text-ink-2">Nothing was resolved.</p>
                ) : (
                  <ul className="flex flex-col gap-1 font-mono text-xs text-ink-2">
                    {resolved.map((checkId) => (
                      <li key={checkId}>{checkId}</li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader
                title="Regressed"
                description="Checks that were passing before and are failing now."
                actions={
                  <Badge tone="blocker" icon={null}>
                    {regressed.length}
                  </Badge>
                }
              />
              <CardBody>
                {regressed.length === 0 ? (
                  <p className="text-sm text-ink-2">Nothing regressed.</p>
                ) : (
                  <ul className="flex flex-col gap-1 font-mono text-xs text-ink-2">
                    {regressed.map((checkId) => (
                      <li key={checkId}>{checkId}</li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
