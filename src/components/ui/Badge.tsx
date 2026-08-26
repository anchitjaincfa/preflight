import * as React from "react";
import type { LucideIcon } from "lucide-react";
import type { CheckState, EvidenceMode, Severity } from "@/contracts/scanner";
import type { HeadlineStatus } from "@/contracts/ruleset";
import {
  BADGE_BASE,
  EVIDENCE_MODE_STYLES,
  HEADLINE_STYLES,
  SEVERITY_STYLES,
  STATE_STYLES,
} from "@/contracts/design";
import { cn } from "./cn";

export type BadgeTone =
  | "neutral"
  | "brand"
  | "accent"
  | "pass"
  | "blocker"
  | "critical"
  | "warning"
  | "info"
  | "unknown"
  | "na";

export type BadgeSize = "sm" | "md";

const TONES: Record<BadgeTone, string> = {
  neutral: "bg-surface-3 text-ink-2 border-line",
  brand: "bg-brand-soft text-brand-ink border-brand/25",
  accent: "bg-accent-soft text-accent-ink border-accent/25",
  pass: "bg-pass-soft text-pass border-pass/25",
  blocker: "bg-blocker-soft text-blocker border-blocker/25",
  critical: "bg-critical-soft text-critical border-critical/25",
  warning: "bg-warning-soft text-warning border-warning/25",
  info: "bg-info-soft text-info border-info/25",
  unknown: "bg-unknown-soft text-unknown border-unknown/25",
  na: "bg-na-soft text-ink-3 border-na/30",
};

const SIZES: Record<BadgeSize, string> = {
  sm: "h-5.5 px-2 text-xs",
  md: "h-7 px-2.5 text-sm",
};

const ICON_SIZES: Record<BadgeSize, number> = { sm: 12, md: 14 };

export interface BadgeProps
  extends Omit<React.HTMLAttributes<HTMLSpanElement>, "children"> {
  /** Any one of these resolves the label, colour and icon from the token maps. */
  severity?: Severity;
  state?: CheckState;
  evidenceMode?: EvidenceMode;
  headlineStatus?: HeadlineStatus;
  /** Fallback colour when none of the above is given. */
  tone?: BadgeTone;
  size?: BadgeSize;
  /** Override the resolved icon. `null` removes it — only do that when the
   *  badge is already inside a labelled, non-colour-dependent context. */
  icon?: LucideIcon | null;
  /** Override the resolved label. */
  children?: React.ReactNode;
  /** Filled treatment, for the one badge on a page that must carry weight. */
  solid?: boolean;
}

interface Resolved {
  readonly label: string;
  readonly className: string;
  readonly icon: LucideIcon | null;
  readonly title: string | undefined;
}

function resolve(props: BadgeProps): Resolved {
  if (props.severity !== undefined) {
    const s = SEVERITY_STYLES[props.severity];
    return {
      label: s.label,
      className: props.solid === true ? s.solidClassName : s.className,
      icon: s.icon,
      title: s.description,
    };
  }
  if (props.state !== undefined) {
    const s = STATE_STYLES[props.state];
    return {
      label: s.label,
      className: props.solid === true ? s.solidClassName : s.className,
      icon: s.icon,
      title: s.description,
    };
  }
  if (props.evidenceMode !== undefined) {
    const s = EVIDENCE_MODE_STYLES[props.evidenceMode];
    return {
      label: s.label,
      className: props.solid === true ? s.solidClassName : s.className,
      icon: s.icon,
      title: s.tooltip,
    };
  }
  if (props.headlineStatus !== undefined) {
    const s = HEADLINE_STYLES[props.headlineStatus];
    return {
      label: s.label,
      className: props.solid === true ? s.solidClassName : s.className,
      icon: s.icon,
      title: s.description,
    };
  }
  return {
    label: "",
    className: TONES[props.tone ?? "neutral"],
    icon: null,
    title: undefined,
  };
}

export function Badge(props: BadgeProps) {
  const {
    severity: _severity,
    state: _state,
    evidenceMode: _evidenceMode,
    headlineStatus: _headlineStatus,
    tone: _tone,
    solid: _solid,
    size = "sm",
    icon,
    className,
    children,
    title,
    ...rest
  } = props;

  const resolved = resolve(props);
  const Icon = icon === null ? null : (icon ?? resolved.icon);
  const label = children ?? resolved.label;

  return (
    <span
      className={cn(BADGE_BASE, SIZES[size], resolved.className, className)}
      title={title ?? resolved.title}
      {...rest}
    >
      {Icon ? (
        <Icon size={ICON_SIZES[size]} aria-hidden="true" className="shrink-0" />
      ) : null}
      {label}
    </span>
  );
}
