import * as React from "react";
import { FlaskConical } from "lucide-react";
import { EVIDENCE_MODE_STYLES } from "@/contracts/design";
import { cn } from "./cn";

export interface DemoDataBadgeProps {
  size?: "sm" | "md";
  /** Renders the honest explanation next to the pill instead of as a tooltip. */
  withNote?: boolean;
  className?: string;
}

/**
 * Unmistakable. Seeded example data must never be able to pass for a real
 * observation of a customer's site, anywhere in the product.
 */
export function DemoDataBadge({
  size = "sm",
  withNote = false,
  className,
}: DemoDataBadgeProps) {
  const style = EVIDENCE_MODE_STYLES.DEMO_DATA;

  return (
    <span className={cn("inline-flex flex-wrap items-center gap-2", className)}>
      <span
        title={style.tooltip}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-pill border-2 border-dashed font-semibold tracking-wide uppercase",
          "border-critical/60 bg-critical-soft text-critical",
          size === "md" ? "h-7 px-3 text-xs" : "h-6 px-2.5 text-[11px]",
        )}
      >
        <FlaskConical
          size={size === "md" ? 14 : 12}
          aria-hidden="true"
          className="shrink-0"
        />
        Demo data
      </span>
      {withNote ? (
        <span className="text-xs text-ink-2">{style.tooltip}</span>
      ) : (
        <span className="sr-only">{style.tooltip}</span>
      )}
    </span>
  );
}
