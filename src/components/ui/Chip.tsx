"use client";

import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { BADGE_BASE } from "@/contracts/design";
import { cn } from "./cn";

export interface ChipProps {
  children: React.ReactNode;
  icon?: LucideIcon;
  /** Renders a real toggle button with aria-pressed. Omit for a static chip. */
  onToggle?: (next: boolean) => void;
  selected?: boolean;
  disabled?: boolean;
  /** Right-aligned count, e.g. how many findings match this filter. */
  count?: number;
  /** Colour classes for the selected state, e.g. SEVERITY_STYLES[s].className. */
  selectedClassName?: string;
  className?: string;
  title?: string;
}

/**
 * A filter pill. With `onToggle` it is a real <button> with aria-pressed and a
 * focus ring; without it, a static pill.
 */
export function Chip({
  children,
  icon: Icon,
  onToggle,
  selected = false,
  disabled = false,
  count,
  selectedClassName,
  className,
  title,
}: ChipProps) {
  const shared = cn(
    BADGE_BASE,
    "h-8 px-3 text-sm transition-colors duration-150 ease-out",
    selected
      ? (selectedClassName ?? "bg-brand-soft text-brand-ink border-brand/30")
      : "bg-surface text-ink-2 border-line",
    className,
  );

  const content = (
    <>
      {Icon ? <Icon size={14} aria-hidden="true" className="shrink-0" /> : null}
      {children}
      {count !== undefined ? (
        <span className="ml-0.5 tabular-nums text-ink-3">{count}</span>
      ) : null}
    </>
  );

  if (!onToggle) {
    return (
      <span className={shared} title={title}>
        {content}
      </span>
    );
  }

  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      title={title}
      onClick={() => onToggle(!selected)}
      className={cn(
        shared,
        "cursor-pointer hover:border-line-strong hover:bg-surface-2",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-brand",
        "disabled:pointer-events-none disabled:opacity-55",
      )}
    >
      {content}
    </button>
  );
}
