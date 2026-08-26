import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "./cn";

export interface StatProps {
  label: React.ReactNode;
  /** Pass a pre-formatted string. `null` renders an honest em dash. */
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: LucideIcon;
  /** Colour class for the value, e.g. SEVERITY_STYLES[s].textClassName. */
  valueClassName?: string;
  size?: "sm" | "md";
  className?: string;
}

export function Stat({
  label,
  value,
  hint,
  icon: Icon,
  valueClassName,
  size = "md",
  className,
}: StatProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-1 rounded-card border border-line bg-surface px-4 py-3.5",
        className,
      )}
    >
      <div className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-ink-2 uppercase">
        {Icon ? <Icon size={13} aria-hidden="true" /> : null}
        {label}
      </div>
      <div
        className={cn(
          "font-semibold tabular-nums text-ink",
          size === "md" ? "text-2xl" : "text-xl",
          valueClassName,
        )}
      >
        {value === null || value === undefined ? (
          <span className="text-ink-3">&mdash;</span>
        ) : (
          value
        )}
      </div>
      {hint !== undefined ? (
        <p className="text-xs text-ink-2">{hint}</p>
      ) : null}
    </div>
  );
}
