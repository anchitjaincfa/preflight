"use client";

import * as React from "react";
import { Clock } from "lucide-react";

import { cn } from "@/components/ui";
import { computeSla, slaToneClass, type SlaState } from "@/lib/ops/sla";

export interface SlaClockProps {
  /** Rendered on the server so the first paint is never blank or wrong. */
  readonly initial: SlaState;
  readonly size?: "sm" | "md";
  readonly className?: string;
}

/**
 * The countdown re-computes from the same pure function the server used, so the
 * live value and the server value can never disagree about the rule: amber
 * under twelve hours, red once the deadline has passed.
 */
export function SlaClock({ initial, size = "sm", className }: SlaClockProps) {
  const [state, setState] = React.useState<SlaState>(initial);

  React.useEffect(() => {
    if (initial.dueAtIso === null || initial.deliveredAtIso !== null) {
      setState(initial);
      return;
    }
    const tick = () =>
      setState(computeSla(initial.dueAtIso, initial.deliveredAtIso, new Date()));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [initial]);

  const live = initial.dueAtIso !== null && initial.deliveredAtIso === null;

  return (
    <span
      title={state.detail}
      aria-label={`SLA: ${state.label}. ${state.detail}`}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-pill border font-medium tabular-nums whitespace-nowrap",
        size === "md" ? "h-7 px-2.5 text-sm" : "h-6 px-2 text-xs",
        slaToneClass(state.tone),
        className,
      )}
    >
      <Clock size={size === "md" ? 14 : 12} aria-hidden="true" className="shrink-0" />
      <span suppressHydrationWarning>{state.label}</span>
      {live ? <span className="sr-only">(counting down)</span> : null}
    </span>
  );
}
