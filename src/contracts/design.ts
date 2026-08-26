// src/contracts/design.ts — the design token maps.
//
// Every agent that renders a severity, a check state, an evidence mode, a
// headline status or a pillar MUST read its label, colour classes and icon from
// here. Never hardcode a hex value or invent a label: the honesty model depends
// on "SAMPLED" reading as sampled and "DEMO_DATA" reading as seeded everywhere
// in the product, and colour is never allowed to carry the meaning on its own —
// every style below ships with both an icon and a text label.
//
// The class names resolve against the tokens in src/app/globals.css.

import {
  Accessibility,
  Bot,
  ChartColumn,
  CircleAlert,
  CircleCheck,
  CircleMinus,
  CircleQuestionMark,
  CircleX,
  Cpu,
  Eye,
  FlaskConical,
  Gauge,
  Info,
  KeyRound,
  KeySquare,
  Layers,
  MousePointerClick,
  OctagonAlert,
  Rocket,
  Scale,
  ScanLine,
  Search,
  Server,
  Share2,
  ShieldCheck,
  Smartphone,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

import type {
  CheckState,
  EvidenceMode,
  Pillar,
  Severity,
} from "@/contracts/scanner";
import type { HeadlineStatus } from "@/contracts/ruleset";

/** Canonical pillar labels live in the ruleset. Re-exported so a component
 *  only ever needs one import to render a pillar. */
export { PILLAR_LABELS } from "@/contracts/ruleset";

/** The shape every token map shares: a human label, colour classes, an icon. */
export interface TokenStyle {
  /** Always rendered next to the colour. Colour alone is never the signal. */
  readonly label: string;
  /** Tailwind colour classes: background, text and border. */
  readonly className: string;
  /** Solid-fill variant, for the rare case a badge must read at a glance. */
  readonly solidClassName: string;
  /** Foreground-only variant, for inline icons and text. */
  readonly textClassName: string;
  /** Border/stroke-only variant, for dials, rails and rules. */
  readonly strokeClassName: string;
  readonly icon: LucideIcon;
}

/* -------------------------------------------------------------------------- */
/* Severity                                                                    */
/* -------------------------------------------------------------------------- */

export interface SeverityStyle extends TokenStyle {
  /** Plain-English explanation for a non-technical founder. */
  readonly description: string;
  /** Display order, most urgent first. */
  readonly rank: number;
}

export const SEVERITY_STYLES: Readonly<Record<Severity, SeverityStyle>> = {
  blocker: {
    label: "Blocker",
    description:
      "Stops the site working or stops it being found at all. Fix before launch.",
    className: "bg-blocker-soft text-blocker border-blocker/25",
    solidClassName: "bg-blocker text-surface border-blocker",
    textClassName: "text-blocker",
    strokeClassName: "stroke-blocker",
    icon: OctagonAlert,
    rank: 0,
  },
  critical: {
    label: "Critical",
    description: "Costs you traffic, trust or conversions today. Fix this week.",
    className: "bg-critical-soft text-critical border-critical/25",
    solidClassName: "bg-critical text-surface border-critical",
    textClassName: "text-critical",
    strokeClassName: "stroke-critical",
    icon: TriangleAlert,
    rank: 1,
  },
  warning: {
    label: "Warning",
    description: "Worth fixing, but it will not stop you launching.",
    className: "bg-warning-soft text-warning border-warning/25",
    solidClassName: "bg-warning text-surface border-warning",
    textClassName: "text-warning",
    strokeClassName: "stroke-warning",
    icon: CircleAlert,
    rank: 2,
  },
  info: {
    label: "Info",
    description: "Context about your site. Carries no score weight.",
    className: "bg-info-soft text-info border-info/25",
    solidClassName: "bg-info text-surface border-info",
    textClassName: "text-info",
    strokeClassName: "stroke-info",
    icon: Info,
    rank: 3,
  },
} as const;

/** Most urgent first. Safe to use directly for sorting and filter rows. */
export const SEVERITY_ORDER: readonly Severity[] = [
  "blocker",
  "critical",
  "warning",
  "info",
];

/* -------------------------------------------------------------------------- */
/* Check state                                                                 */
/* -------------------------------------------------------------------------- */

export interface StateStyle extends TokenStyle {
  readonly description: string;
  /** True for PASS and FAIL — the only states that move the score. */
  readonly known: boolean;
  /** True for PASS, FAIL and UNKNOWN — the states that count for coverage. */
  readonly applicable: boolean;
}

export const STATE_STYLES: Readonly<Record<CheckState, StateStyle>> = {
  PASS: {
    label: "Pass",
    description: "We checked this and your site is doing it correctly.",
    className: "bg-pass-soft text-pass border-pass/25",
    solidClassName: "bg-pass text-surface border-pass",
    textClassName: "text-pass",
    strokeClassName: "stroke-pass",
    icon: CircleCheck,
    known: true,
    applicable: true,
  },
  FAIL: {
    label: "Fail",
    description: "We checked this and found a problem, with the evidence below.",
    className: "bg-blocker-soft text-blocker border-blocker/25",
    solidClassName: "bg-blocker text-surface border-blocker",
    textClassName: "text-blocker",
    strokeClassName: "stroke-blocker",
    icon: CircleX,
    known: true,
    applicable: true,
  },
  UNKNOWN: {
    label: "Unknown",
    description:
      "We could not gather enough evidence to judge this. It lowers coverage, never your score — we will not guess.",
    className: "bg-unknown-soft text-unknown border-unknown/25",
    solidClassName: "bg-unknown text-surface border-unknown",
    textClassName: "text-unknown",
    strokeClassName: "stroke-unknown",
    icon: CircleQuestionMark,
    known: false,
    applicable: true,
  },
  NOT_APPLICABLE: {
    label: "Not applicable",
    description:
      "This check does not apply to your site, so it is excluded from both the score and coverage.",
    className: "bg-na-soft text-ink-3 border-na/30",
    solidClassName: "bg-na text-ink border-na",
    textClassName: "text-ink-3",
    strokeClassName: "stroke-na",
    icon: CircleMinus,
    known: false,
    applicable: false,
  },
} as const;

export const STATE_ORDER: readonly CheckState[] = [
  "FAIL",
  "UNKNOWN",
  "PASS",
  "NOT_APPLICABLE",
];

/* -------------------------------------------------------------------------- */
/* Evidence mode                                                               */
/* -------------------------------------------------------------------------- */

export interface EvidenceModeStyle extends TokenStyle {
  /**
   * The honest sentence. This is the whole point of the evidence mode: it must
   * say exactly what we did and did not observe. Rendered as tooltip copy and
   * as the accessible description — never shortened by a caller.
   */
  readonly tooltip: string;
  /** True when the result is anything other than a plain automated observation. */
  readonly qualified: boolean;
}

export const EVIDENCE_MODE_STYLES: Readonly<
  Record<EvidenceMode, EvidenceModeStyle>
> = {
  AUTOMATED: {
    label: "Automated",
    tooltip:
      "Observed directly by an automated request to your live site. The raw evidence is shown with the finding.",
    className: "bg-surface-3 text-ink-2 border-line",
    solidClassName: "bg-ink-3 text-surface border-ink-3",
    textClassName: "text-ink-2",
    strokeClassName: "stroke-ink-3",
    icon: ScanLine,
    qualified: false,
  },
  SAMPLED: {
    label: "Sampled",
    tooltip:
      "Observed in a bounded sample, not sitewide. The sample size and how pages were selected are shown with the finding — pages we did not fetch are not covered by this result.",
    className: "bg-info-soft text-info border-info/25",
    solidClassName: "bg-info text-surface border-info",
    textClassName: "text-info",
    strokeClassName: "stroke-info",
    icon: Layers,
    qualified: true,
  },
  OPTIONAL: {
    label: "Optional provider",
    tooltip:
      "Needs an API key that is not configured, so this result is missing or partial. It is not a finding about your site.",
    className: "bg-unknown-soft text-unknown border-unknown/25",
    solidClassName: "bg-unknown text-surface border-unknown",
    textClassName: "text-unknown",
    strokeClassName: "stroke-unknown",
    icon: KeyRound,
    qualified: true,
  },
  MANUAL_REVIEW: {
    label: "Manual review",
    tooltip:
      "A browser check a human must do — we did not automate this. One HTTP request cannot prove it, so we will not pretend it did.",
    className: "bg-warning-soft text-warning border-warning/25",
    solidClassName: "bg-warning text-surface border-warning",
    textClassName: "text-warning",
    strokeClassName: "stroke-warning",
    icon: Eye,
    qualified: true,
  },
  DEMO_DATA: {
    label: "Demo data",
    tooltip:
      "Seeded example data, not a real result. Nothing here was observed on your site.",
    className: "bg-critical-soft text-critical border-critical/40",
    solidClassName: "bg-critical text-surface border-critical",
    textClassName: "text-critical",
    strokeClassName: "stroke-critical",
    icon: FlaskConical,
    qualified: true,
  },
} as const;

export const EVIDENCE_MODE_ORDER: readonly EvidenceMode[] = [
  "AUTOMATED",
  "SAMPLED",
  "MANUAL_REVIEW",
  "OPTIONAL",
  "DEMO_DATA",
];

/* -------------------------------------------------------------------------- */
/* Confirmation                                                                */
/* -------------------------------------------------------------------------- */

export type Confirmation = "CONFIRMED" | "INFERRED";

export interface ConfirmationStyle {
  readonly label: string;
  readonly tooltip: string;
  readonly className: string;
  readonly icon: LucideIcon;
}

export const CONFIRMATION_STYLES: Readonly<
  Record<Confirmation, ConfirmationStyle>
> = {
  CONFIRMED: {
    label: "Confirmed",
    tooltip:
      "Directly observed in the evidence attached to this finding. Only a confirmed blocker can cap your headline score.",
    className: "bg-surface-3 text-ink-2 border-line",
    icon: ScanLine,
    },
  INFERRED: {
    label: "Inferred",
    tooltip:
      "Strongly indicated by what we observed, but not directly proven. An inferred failure never caps your headline score.",
    className: "bg-warning-soft text-warning border-warning/25",
    icon: KeySquare,
  },
} as const;

/* -------------------------------------------------------------------------- */
/* Headline status                                                             */
/* -------------------------------------------------------------------------- */

export interface HeadlineStyle {
  readonly label: string;
  /** One line a founder can read without knowing what a check is. */
  readonly description: string;
  readonly className: string;
  readonly solidClassName: string;
  /** Colour for the ScoreRing arc and the score figure. */
  readonly strokeClassName: string;
  readonly textClassName: string;
  readonly icon: LucideIcon;
  /** True when the dial must not show a cheerful number. */
  readonly suppressScore: boolean;
}

export const HEADLINE_STYLES: Readonly<Record<HeadlineStatus, HeadlineStyle>> = {
  BLOCKED: {
    label: "Blocked",
    description:
      "A confirmed blocker is live on your site. Your score is capped until it is fixed.",
    className: "bg-blocker-soft text-blocker border-blocker/30",
    solidClassName: "bg-blocker text-surface border-blocker",
    strokeClassName: "stroke-blocker",
    textClassName: "text-blocker",
    icon: OctagonAlert,
    suppressScore: true,
  },
  NOT_READY: {
    label: "Not ready",
    description:
      "Real problems are costing you traffic, trust or conversions. Worth fixing before you drive traffic here.",
    className: "bg-critical-soft text-critical border-critical/30",
    solidClassName: "bg-critical text-surface border-critical",
    strokeClassName: "stroke-critical",
    textClassName: "text-critical",
    icon: TriangleAlert,
    suppressScore: false,
  },
  NEARLY_READY: {
    label: "Nearly ready",
    description:
      "The foundations are there. A short list of fixes stands between you and launch.",
    className: "bg-warning-soft text-warning border-warning/30",
    solidClassName: "bg-warning text-surface border-warning",
    strokeClassName: "stroke-warning",
    textClassName: "text-warning",
    icon: CircleAlert,
    suppressScore: false,
  },
  LAUNCH_READY: {
    label: "Launch ready",
    description:
      "No blockers and no criticals in what we could check. Cleared for launch.",
    className: "bg-pass-soft text-pass border-pass/30",
    solidClassName: "bg-pass text-surface border-pass",
    strokeClassName: "stroke-pass",
    textClassName: "text-pass",
    icon: Rocket,
    suppressScore: false,
  },
  INSUFFICIENT_EVIDENCE: {
    label: "Insufficient evidence",
    description:
      "We could not gather enough evidence to score this site honestly. A number here would be a guess, so we are not showing one.",
    className: "bg-unknown-soft text-unknown border-unknown/30",
    solidClassName: "bg-unknown text-surface border-unknown",
    strokeClassName: "stroke-unknown",
    textClassName: "text-unknown",
    icon: CircleQuestionMark,
    suppressScore: true,
  },
} as const;

/* -------------------------------------------------------------------------- */
/* Pillars                                                                     */
/* -------------------------------------------------------------------------- */

export const PILLAR_ICONS: Readonly<Record<Pillar, LucideIcon>> = {
  seo: Search,
  security: ShieldCheck,
  performance: Gauge,
  infrastructure: Server,
  a11y: Accessibility,
  mobile: Smartphone,
  metadata: Share2,
  aeo: Bot,
  analytics: ChartColumn,
  cro: MousePointerClick,
  trust: Scale,
  stack: Cpu,
} as const;

/** Report order: what a founder loses money on first. `stack` is diagnostic. */
export const PILLAR_ORDER: readonly Pillar[] = [
  "seo",
  "security",
  "performance",
  "infrastructure",
  "a11y",
  "mobile",
  "metadata",
  "aeo",
  "analytics",
  "cro",
  "trust",
  "stack",
];

/* -------------------------------------------------------------------------- */
/* Shared class fragments                                                      */
/* -------------------------------------------------------------------------- */

/** Base pill styling. Compose with a `className` from any map above. */
export const BADGE_BASE =
  "inline-flex items-center gap-1.5 rounded-pill border font-medium whitespace-nowrap align-middle";

/** Card chrome, so a panel outside src/components/ui still matches. */
export const CARD_BASE =
  "rounded-card border border-line bg-surface shadow-card";

/** The focus treatment used by every interactive primitive. */
export const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand focus-visible:outline-solid";

/** Numbers that must not jitter as they update. */
export const NUMERIC = "font-sans tabular-nums";

/** Evidence, URLs and code. */
export const MONO = "font-mono text-sm";
