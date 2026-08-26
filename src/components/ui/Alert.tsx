import * as React from "react";
import {
  CircleAlert,
  CircleCheck,
  Info,
  OctagonAlert,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { cn } from "./cn";

export type AlertTone =
  | "info"
  | "warning"
  | "critical"
  | "blocker"
  | "pass"
  | "neutral";

const TONES: Record<AlertTone, { className: string; icon: LucideIcon }> = {
  info: { className: "bg-info-soft text-info border-info/25", icon: Info },
  warning: {
    className: "bg-warning-soft text-warning border-warning/25",
    icon: CircleAlert,
  },
  critical: {
    className: "bg-critical-soft text-critical border-critical/25",
    icon: TriangleAlert,
  },
  blocker: {
    className: "bg-blocker-soft text-blocker border-blocker/30",
    icon: OctagonAlert,
  },
  pass: { className: "bg-pass-soft text-pass border-pass/25", icon: CircleCheck },
  neutral: { className: "bg-surface-2 text-ink-2 border-line", icon: Info },
};

export interface AlertProps {
  tone?: AlertTone;
  title?: React.ReactNode;
  children?: React.ReactNode;
  icon?: LucideIcon | null;
  /** Buttons or links, right-aligned on wide screens. */
  actions?: React.ReactNode;
  /** blocker/critical announce assertively; everything else politely. */
  live?: boolean;
  className?: string;
}

export function Alert({
  tone = "info",
  title,
  children,
  icon,
  actions,
  live = false,
  className,
}: AlertProps) {
  const preset = TONES[tone];
  const Icon = icon === null ? null : (icon ?? preset.icon);
  const assertive = tone === "blocker" || tone === "critical";

  return (
    <div
      role={live ? (assertive ? "alert" : "status") : undefined}
      aria-live={live ? (assertive ? "assertive" : "polite") : undefined}
      className={cn(
        "flex flex-wrap items-start gap-3 rounded-card border px-4 py-3.5",
        preset.className,
        className,
      )}
    >
      {Icon ? (
        <Icon size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
      ) : null}
      <div className="min-w-0 flex-1">
        {title !== undefined ? (
          <p className="text-sm font-semibold">{title}</p>
        ) : null}
        {children !== undefined ? (
          <div
            className={cn(
              "text-sm text-ink-2",
              title !== undefined && "mt-1",
            )}
          >
            {children}
          </div>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}
