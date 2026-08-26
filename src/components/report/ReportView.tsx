// src/components/report/ReportView.tsx
//
// The deliverable. Sticky pillar rail plus findings, collapsing to a single
// column under 900px, and printing to a clean PDF via the design system's print
// hooks (`[data-print]`, `[data-print-break]`, `.pf-pillar`, `.pf-finding`,
// `[data-evidence]`).

import * as React from "react";
import Link from "next/link";
import { GitCompare } from "lucide-react";
import { PILLAR_LABELS } from "@/contracts/design";
import { Badge, Card, CardBody, DemoDataBadge, cn } from "@/components/ui";
import type { ReportBundle } from "./report-data";
import { FindingsSections } from "./FindingsSections";
import { FixKit } from "./FixKit";
import { ManualTasks } from "./ManualTasks";
import { PillarGrid, SCORED_PILLARS, pillarAnchor } from "./PillarGrid";
import { PillarNav, type PillarNavItem } from "./PillarNav";
import { ReportFooter } from "./ReportFooter";
import { ReportHeadline } from "./ReportHeadline";
import { ShareBar } from "./ShareBar";
import { StackCard } from "./StackCard";
import { isBadgeEligible } from "./badge-eligibility";

export interface ReportViewProps {
  bundle: ReportBundle;
  /** Absolute URL of this report, used as the pre-hydration copy value. */
  absoluteUrl: string;
}

export function ReportView({ bundle, absoluteUrl }: ReportViewProps) {
  const { report } = bundle;

  const navItems: PillarNavItem[] = [
    { id: "summary", label: "Summary", pillar: null, failures: 0 },
    ...SCORED_PILLARS.map((pillar) => ({
      id: pillarAnchor(pillar),
      label: PILLAR_LABELS[pillar],
      pillar,
      failures: report.findings.filter(
        (f) => f.pillar === pillar && f.state === "FAIL",
      ).length,
    })),
    { id: "stack", label: "Stack fingerprint", pillar: "stack" as const, failures: 0 },
    { id: "manual-review", label: "Manual review", pillar: null, failures: 0 },
    { id: "fix-kit", label: "Fix kit", pillar: null, failures: 0 },
    { id: "provenance", label: "How this was produced", pillar: null, failures: 0 },
  ];

  const badge = isBadgeEligible(bundle);

  return (
    <main className="mx-auto max-w-content px-4 py-8">
      {report.job.demo ? (
        <div className="mb-4">
          <DemoDataBadge size="md" withNote />
        </div>
      ) : null}

      <div className="grid gap-8 min-[900px]:grid-cols-[210px_minmax(0,1fr)]">
        <PillarNav items={navItems} />

        <div className="flex min-w-0 flex-col gap-8">
          <section id="summary" className="flex scroll-mt-6 flex-col gap-4">
            <ReportHeadline report={report} />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <ShareBar fallbackUrl={absoluteUrl} />
              <div className="flex flex-wrap items-center gap-3" data-print="hide">
                <Link
                  href={`/compare?a=${encodeURIComponent(report.job.id)}&b=`}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-brand underline-offset-4 hover:underline"
                >
                  <GitCompare size={14} aria-hidden="true" />
                  Compare with another scan
                </Link>
                <Link
                  href={`/badge/${report.job.id}`}
                  className={cn(
                    "text-sm font-medium underline-offset-4 hover:underline",
                    badge.eligible ? "text-brand" : "text-ink-3",
                  )}
                >
                  {badge.eligible
                    ? "Launch Ready badge"
                    : "Badge (not yet earned)"}
                </Link>
              </div>
            </div>

            <Card>
              <CardBody className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-ink">
                    The eleven scored pillars
                  </h2>
                  <Badge tone="neutral" icon={null}>
                    Stack is diagnostic and unscored
                  </Badge>
                </div>
                <PillarGrid
                  pillars={report.score?.pillars ?? []}
                  findings={report.findings}
                />
                <p className="text-xs text-ink-3">
                  A pillar with nothing that resolved to a pass or a fail shows
                  as <strong>Not assessed</strong>. It is never rendered as a
                  zero, because zero would mean we checked and everything failed.
                </p>
              </CardBody>
            </Card>
          </section>

          <FindingsSections
            findings={report.findings}
            fixPrompts={report.fixPrompts}
            demo={report.job.demo}
          />

          <StackCard stack={report.stack} findings={report.findings} />

          <ManualTasks tasks={report.manualTasks} />

          <FixKit
            artifacts={report.artifacts}
            host={report.job.host}
            demo={report.job.demo}
          />

          <ReportFooter
            report={report}
            steps={bundle.steps}
            scanDurationMs={bundle.scanDurationMs}
            checkDurationMs={bundle.checkDurationMs}
          />
        </div>
      </div>
    </main>
  );
}
