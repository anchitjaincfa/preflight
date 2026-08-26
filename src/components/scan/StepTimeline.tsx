// src/components/scan/StepTimeline.tsx
//
// The 14 steps of a scan, rendered as a live timeline. Never a bare spinner:
// at any moment the reader can see which step is running, which succeeded, how
// long each took, and — critically — which collector failed and what that does
// and does not mean for the report.

import * as React from "react";
import {
  CircleCheck,
  CircleMinus,
  Clock,
  LoaderCircle,
  TriangleAlert,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ScanProgress } from "@/contracts/api";
import type { StepStatus } from "@/contracts/jobs";
import { cn } from "@/components/ui";

type Step = ScanProgress["steps"][number];

interface StatusStyle {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly iconClassName: string;
  readonly rowClassName: string;
  readonly spin: boolean;
}

const STATUS_STYLES: Readonly<Record<StepStatus, StatusStyle>> = {
  pending: {
    label: "Waiting",
    icon: Clock,
    iconClassName: "text-ink-3",
    rowClassName: "border-line bg-surface",
    spin: false,
  },
  running: {
    label: "Running",
    icon: LoaderCircle,
    iconClassName: "text-brand",
    rowClassName: "border-brand/35 bg-brand-soft",
    spin: true,
  },
  succeeded: {
    label: "Done",
    icon: CircleCheck,
    iconClassName: "text-pass",
    rowClassName: "border-line bg-surface",
    spin: false,
  },
  failed: {
    label: "Failed",
    icon: TriangleAlert,
    iconClassName: "text-critical",
    rowClassName: "border-critical/35 bg-critical-soft",
    spin: false,
  },
  skipped: {
    label: "Skipped",
    icon: CircleMinus,
    iconClassName: "text-ink-3",
    rowClassName: "border-line bg-surface-2",
    spin: false,
  },
};

export function formatDuration(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes} m ${seconds} s`;
}

export interface StepTimelineProps {
  steps: readonly Step[];
  className?: string;
}

export function StepTimeline({ steps, className }: StepTimelineProps) {
  return (
    <ol className={cn("flex flex-col gap-1.5", className)}>
      {steps.map((step) => {
        const style = STATUS_STYLES[step.status];
        const Icon = style.icon;
        const duration = formatDuration(step.durationMs);
        return (
          <li
            key={step.key}
            className={cn(
              "flex items-start gap-3 rounded-control border px-3 py-2.5",
              "transition-colors duration-150 ease-out",
              style.rowClassName,
            )}
          >
            <Icon
              size={16}
              aria-hidden="true"
              className={cn(
                "mt-0.5 shrink-0",
                style.iconClassName,
                style.spin && "animate-spin motion-reduce:animate-none",
              )}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <span
                  className={cn(
                    "text-sm",
                    step.status === "running"
                      ? "font-semibold text-ink"
                      : step.status === "pending"
                        ? "text-ink-3"
                        : "text-ink",
                  )}
                >
                  {step.title}
                </span>
                <span className="flex items-center gap-2 text-xs tabular-nums text-ink-3">
                  {duration === null ? null : <span>{duration}</span>}
                  <span className="sr-only">{style.label}</span>
                  <span aria-hidden="true">{style.label}</span>
                </span>
              </div>

              {step.status === "failed" ? (
                <p className="mt-1 text-xs text-ink-2">
                  {step.errorClass === null
                    ? "This step failed."
                    : `This step failed (${step.errorClass}).`}{" "}
                  A failed collector is not a failed scan: the checks that needed
                  its evidence will report as <strong>UNKNOWN</strong> rather
                  than as failures, and your coverage figure will drop to say so.
                </p>
              ) : null}

              {step.status === "skipped" ? (
                <p className="mt-1 text-xs text-ink-2">
                  Skipped — the evidence this step needed was not available, so
                  the checks below it will report as UNKNOWN.
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
