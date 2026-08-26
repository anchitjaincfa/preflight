"use client";

import * as React from "react";
import { Info } from "lucide-react";
import { cn } from "./cn";

export interface TooltipProps {
  /** The explanation. Keep it honest and complete — this is often the only
   *  place a founder learns what "sampled" or "inferred" actually means. */
  content: React.ReactNode;
  /** Trigger content. Defaults to a small info glyph. */
  children?: React.ReactNode;
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  /** Accessible name of the trigger button. */
  triggerLabel?: string;
  className?: string;
  triggerClassName?: string;
}

/**
 * The trigger is a real button, so the tooltip is reachable by keyboard and
 * dismissible with Escape. The content is always in the DOM and wired through
 * aria-describedby, so screen readers get it whether or not it is visible.
 */
export function Tooltip({
  content,
  children,
  side = "top",
  align = "center",
  triggerLabel = "More information",
  className,
  triggerClassName,
}: TooltipProps) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);

  return (
    <span className={cn("relative inline-flex items-center", className)}>
      <button
        type="button"
        aria-describedby={id}
        aria-expanded={open}
        aria-label={children === undefined ? triggerLabel : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
        className={cn(
          "inline-flex cursor-help items-center gap-1 rounded-control text-ink-3 hover:text-ink-2",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-brand",
          triggerClassName,
        )}
      >
        {children ?? <Info size={14} aria-hidden="true" />}
      </button>

      <span
        role="tooltip"
        id={id}
        data-print="hide"
        className={cn(
          "pointer-events-none absolute z-50 w-64 rounded-control border border-line bg-surface px-3 py-2",
          "text-left text-xs leading-relaxed font-normal text-ink-2 shadow-pop",
          "transition-opacity duration-150 ease-out",
          open ? "opacity-100" : "opacity-0",
          side === "top" ? "bottom-[calc(100%+8px)]" : "top-[calc(100%+8px)]",
          align === "center" && "left-1/2 -translate-x-1/2",
          align === "start" && "left-0",
          align === "end" && "right-0",
        )}
        // Kept in the DOM for aria-describedby; visually hidden until open.
        aria-hidden={!open}
      >
        {content}
      </span>
    </span>
  );
}
