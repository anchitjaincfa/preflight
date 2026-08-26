"use client";

import * as React from "react";
import { cn } from "./cn";

export interface ToggleProps {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  /** Visible label. Use `srOnlyLabel` if the context already names the switch. */
  label: React.ReactNode;
  srOnlyLabel?: boolean;
  description?: React.ReactNode;
  disabled?: boolean;
  size?: "sm" | "md";
  className?: string;
  id?: string;
}

/** A real button with role="switch" — keyboard and screen-reader operable. */
export function Toggle({
  checked,
  onCheckedChange,
  label,
  srOnlyLabel = false,
  description,
  disabled = false,
  size = "md",
  className,
  id,
}: ToggleProps) {
  const generated = React.useId();
  const switchId = id ?? generated;
  const labelId = `${switchId}-label`;
  const descriptionId = `${switchId}-description`;

  const trackWidth = size === "md" ? "w-11" : "w-9";
  const trackHeight = size === "md" ? "h-6" : "h-5";
  const knob = size === "md" ? "size-5" : "size-4";
  const travel = size === "md" ? "translate-x-5" : "translate-x-4";

  return (
    <div className={cn("flex items-start gap-3", className)}>
      <button
        type="button"
        id={switchId}
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={description !== undefined ? descriptionId : undefined}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          "relative inline-flex shrink-0 cursor-pointer items-center rounded-pill border p-0.5",
          "transition-colors duration-150 ease-out",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-brand",
          "disabled:cursor-not-allowed disabled:opacity-55",
          trackWidth,
          trackHeight,
          checked ? "border-brand bg-brand" : "border-line bg-surface-3",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "rounded-pill bg-surface shadow-card transition-transform duration-150 ease-out",
            knob,
            checked ? travel : "translate-x-0",
          )}
        />
      </button>
      <div className={cn("min-w-0", srOnlyLabel && "sr-only")}>
        <span id={labelId} className="block text-sm font-medium text-ink">
          {label}
        </span>
        {description !== undefined ? (
          <p id={descriptionId} className="text-xs text-ink-2">
            {description}
          </p>
        ) : null}
      </div>
    </div>
  );
}
