// src/components/report/ManualTasks.tsx
//
// The manual review checklist, in a visually distinct dashed section so it can
// never be mistaken for an automated result. One HTTP request cannot prove
// colour contrast, focus order or whether a form submits — pretending otherwise
// is the one thing this product must never do.

import * as React from "react";
import { Eye } from "lucide-react";
import type { ManualTask } from "@/contracts/api";
import { EVIDENCE_MODE_STYLES, PILLAR_LABELS } from "@/contracts/design";
import { Badge, EmptyState, cn } from "@/components/ui";

const STATUS_TONE: Readonly<
  Record<ManualTask["status"], { label: string; className: string }>
> = {
  todo: { label: "To do", className: "bg-surface-3 text-ink-2 border-line" },
  pass: { label: "Checked — fine", className: "bg-pass-soft text-pass border-pass/25" },
  fail: {
    label: "Checked — problem",
    className: "bg-blocker-soft text-blocker border-blocker/25",
  },
  skipped: { label: "Skipped", className: "bg-na-soft text-ink-3 border-na/30" },
};

export interface ManualTasksProps {
  tasks: readonly ManualTask[];
}

export function ManualTasks({ tasks }: ManualTasksProps) {
  return (
    <section
      id="manual-review"
      data-print-break="page"
      className="rounded-card border-2 border-dashed border-warning/50 bg-warning-soft/40 p-4 sm:p-5"
    >
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-ink">
          <Eye size={18} aria-hidden="true" className="text-warning" />
          Manual review — a human has to do these
        </h2>
        <Badge evidenceMode="MANUAL_REVIEW" size="md" />
      </header>

      <p className="mt-2 max-w-3xl text-sm text-ink-2">
        {EVIDENCE_MODE_STYLES.MANUAL_REVIEW.tooltip} Nothing in this section was
        automated, nothing here carries a score, and nothing here has been
        guessed. It is the honest remainder of the audit.
      </p>

      {tasks.length === 0 ? (
        <div className="mt-4 rounded-card border border-dashed border-line bg-surface">
          <EmptyState
            size="sm"
            icon={Eye}
            title="No manual tasks were generated"
            description="This scan produced no browser checks for a human to run. That is a property of this run, not a claim that nothing needs looking at."
          />
        </div>
      ) : (
        <ol className="mt-4 flex flex-col gap-3">
          {tasks.map((task, index) => {
            const tone = STATUS_TONE[task.status];
            return (
              <li
                key={task.key}
                data-finding=""
                className="pf-finding rounded-card border border-dashed border-warning/45 bg-surface p-3.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-pill bg-surface-3 text-xs font-semibold tabular-nums text-ink-2">
                    {index + 1}
                  </span>
                  <h3 className="text-sm font-semibold text-ink">{task.title}</h3>
                  <span
                    className={cn(
                      "inline-flex h-5.5 items-center rounded-pill border px-2 text-xs font-medium",
                      tone.className,
                    )}
                  >
                    {tone.label}
                  </span>
                  <span className="ml-auto text-[11px] text-ink-3">
                    {PILLAR_LABELS[task.pillar]}
                  </span>
                </div>
                <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-semibold tracking-wide text-ink-2 uppercase">
                      How to check it
                    </dt>
                    <dd className="mt-0.5 text-ink-2">{task.instructions}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold tracking-wide text-ink-2 uppercase">
                      What good looks like
                    </dt>
                    <dd className="mt-0.5 text-ink-2">{task.expected}</dd>
                  </div>
                </dl>
                {task.note !== null && task.note.length > 0 ? (
                  <p className="mt-2 rounded-control bg-surface-2 px-3 py-2 text-xs text-ink-2">
                    Reviewer note: {task.note}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
