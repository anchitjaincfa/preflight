import * as React from "react";
import { cn } from "./cn";

export interface ProgressBarProps {
  /** 0-100. Clamped. */
  value: number;
  /** Accessible name, e.g. "Scan progress". Required. */
  label: string;
  /** Show the label and value above the rail. */
  showLabel?: boolean;
  /** Text shown on the right, defaults to "<value>%". */
  valueText?: string;
  /** Fill colour class, e.g. "bg-brand" or SEVERITY_STYLES[s].solidClassName. */
  fillClassName?: string;
  size?: "sm" | "md";
  /** Renders an indeterminate shimmer and drops aria-valuenow. */
  indeterminate?: boolean;
  className?: string;
}

export function ProgressBar({
  value,
  label,
  showLabel = false,
  valueText,
  fillClassName = "bg-brand",
  size = "md",
  indeterminate = false,
  className,
}: ProgressBarProps) {
  const pct = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const text = valueText ?? `${Math.round(pct)}%`;

  return (
    <div className={cn("w-full", className)}>
      {showLabel ? (
        <div className="mb-1.5 flex items-baseline justify-between gap-3 text-xs">
          <span className="font-medium text-ink-2">{label}</span>
          <span className="tabular-nums text-ink-2">{text}</span>
        </div>
      ) : null}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={indeterminate ? undefined : Math.round(pct)}
        aria-valuetext={indeterminate ? "Working" : text}
        className={cn(
          "w-full overflow-hidden rounded-pill bg-surface-3",
          size === "md" ? "h-2" : "h-1.5",
        )}
      >
        <div
          className={cn(
            "h-full rounded-pill transition-[width] duration-200 ease-out",
            fillClassName,
            indeterminate && "w-1/3 animate-pulse motion-reduce:animate-none",
          )}
          style={indeterminate ? undefined : { width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
