import * as React from "react";
import { CircleQuestionMark } from "lucide-react";
import {
  COVERAGE_INSUFFICIENT,
  COVERAGE_PROVISIONAL,
} from "@/contracts/ruleset";
import { cn } from "./cn";

export type CoverageLevel = "unknown" | "insufficient" | "provisional" | "solid";

export function coverageLevel(coverage: number | null): CoverageLevel {
  if (coverage === null || !Number.isFinite(coverage)) return "unknown";
  if (coverage < COVERAGE_INSUFFICIENT) return "insufficient";
  if (coverage < COVERAGE_PROVISIONAL) return "provisional";
  return "solid";
}

/** True when the score next to this bar must be shown greyed and qualified. */
export function isProvisional(coverage: number | null): boolean {
  const level = coverageLevel(coverage);
  return level !== "solid";
}

const NOTES: Record<CoverageLevel, string> = {
  unknown: "We have not computed coverage for this scan yet.",
  insufficient:
    "Below 40% coverage we do not publish a score — too much of the site could not be observed for a number to mean anything.",
  provisional:
    "Below 80% coverage the score is provisional: the checks we could not resolve are counted as unknown, never as failures.",
  solid: "Coverage is high enough for the score to stand on its own.",
};

const FILLS: Record<CoverageLevel, string> = {
  unknown: "bg-na",
  insufficient: "bg-unknown",
  provisional: "bg-warning",
  solid: "bg-accent",
};

export interface CoverageBarProps {
  /** 0-100. `null` when the scan has not produced coverage. */
  coverage: number | null;
  /** How many checks resolved out of how many applied — shown when supplied. */
  resolved?: number;
  applicable?: number;
  size?: "sm" | "md";
  /** Hide the explanatory sentence and keep only the rail and the figure. */
  compact?: boolean;
  className?: string;
}

/**
 * Always rendered beside a score. Coverage is how much of the site we actually
 * observed; it is the honest counterweight to the number in the dial.
 */
export function CoverageBar({
  coverage,
  resolved,
  applicable,
  size = "md",
  compact = false,
  className,
}: CoverageBarProps) {
  const level = coverageLevel(coverage);
  const pct = coverage === null ? 0 : Math.max(0, Math.min(100, coverage));
  const valueText = coverage === null ? "Unknown" : `${Math.round(pct)}%`;

  return (
    <div className={cn("w-full", className)}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium tracking-wide text-ink-2 uppercase">
          Evidence coverage
          {level === "insufficient" || level === "unknown" ? (
            <CircleQuestionMark size={12} aria-hidden="true" />
          ) : null}
        </span>
        <span className="text-sm font-semibold tabular-nums text-ink">
          {valueText}
          {resolved !== undefined && applicable !== undefined ? (
            <span className="ml-1.5 text-xs font-normal text-ink-3">
              {resolved}/{applicable} checks resolved
            </span>
          ) : null}
        </span>
      </div>

      <div
        role="progressbar"
        aria-label="Evidence coverage"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={coverage === null ? undefined : Math.round(pct)}
        aria-valuetext={
          coverage === null ? "Coverage unknown" : `${Math.round(pct)} percent`
        }
        className={cn(
          "w-full overflow-hidden rounded-pill bg-surface-3",
          size === "md" ? "h-2" : "h-1.5",
        )}
      >
        <div
          className={cn(
            "h-full rounded-pill transition-[width] duration-200 ease-out",
            FILLS[level],
          )}
          style={{ width: `${pct}%` }}
        />
      </div>

      {compact ? null : (
        <p className="mt-1.5 text-xs text-ink-2">{NOTES[level]}</p>
      )}
    </div>
  );
}
