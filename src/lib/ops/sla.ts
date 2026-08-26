// src/lib/ops/sla.ts — the 48-hour promise, expressed once.
// Pure: the clock is always passed in, so the server render and the client
// countdown can never disagree about the rule (only about the instant).
import { formatDuration } from "@/lib/ops/format";

/** Amber below this much time remaining, red once it is gone. */
export const SLA_WARNING_MS = 12 * 60 * 60 * 1000;

export type SlaTone = "none" | "ok" | "warning" | "breached" | "met" | "missed";

export interface SlaState {
  /** null when the package carries no SLA (monitoring is a subscription). */
  readonly dueAtIso: string | null;
  readonly deliveredAtIso: string | null;
  readonly msRemaining: number | null;
  readonly breached: boolean;
  readonly tone: SlaTone;
  /** Short label for a badge, e.g. "11h 20m left" or "4h 02m over". */
  readonly label: string;
  /** One sentence a human can read without decoding the badge. */
  readonly detail: string;
}

const TONE_CLASSES: Readonly<Record<SlaTone, string>> = {
  none: "bg-surface-3 text-ink-2 border-line",
  ok: "bg-pass-soft text-pass border-pass/25",
  warning: "bg-warning-soft text-warning border-warning/30",
  breached: "bg-blocker-soft text-blocker border-blocker/30",
  met: "bg-pass-soft text-pass border-pass/25",
  missed: "bg-blocker-soft text-blocker border-blocker/30",
};

export function slaToneClass(tone: SlaTone): string {
  return TONE_CLASSES[tone];
}

export function computeSla(
  dueAt: Date | string | null,
  deliveredAt: Date | string | null,
  now: Date,
): SlaState {
  const due = dueAt === null ? null : new Date(dueAt);
  const delivered = deliveredAt === null ? null : new Date(deliveredAt);
  const dueValid = due !== null && !Number.isNaN(due.getTime());
  const deliveredValid = delivered !== null && !Number.isNaN(delivered.getTime());

  if (!dueValid) {
    return {
      dueAtIso: null,
      deliveredAtIso: deliveredValid ? delivered.toISOString() : null,
      msRemaining: null,
      breached: false,
      tone: "none",
      label: "No SLA",
      detail: "This package is a subscription, so it carries no delivery deadline.",
    };
  }

  const dueIso = due.toISOString();

  if (deliveredValid) {
    const margin = due.getTime() - delivered.getTime();
    const met = margin >= 0;
    return {
      dueAtIso: dueIso,
      deliveredAtIso: delivered.toISOString(),
      msRemaining: margin,
      breached: !met,
      tone: met ? "met" : "missed",
      label: met
        ? `Met with ${formatDuration(margin)} to spare`
        : `Missed by ${formatDuration(margin)}`,
      detail: met
        ? `Delivered with ${formatDuration(margin)} left on the clock.`
        : `Delivered ${formatDuration(margin)} after the deadline.`,
    };
  }

  const remaining = due.getTime() - now.getTime();
  if (remaining <= 0) {
    return {
      dueAtIso: dueIso,
      deliveredAtIso: null,
      msRemaining: remaining,
      breached: true,
      tone: "breached",
      label: `${formatDuration(remaining)} over`,
      detail: "The SLA deadline has passed and this order is not delivered.",
    };
  }
  const warning = remaining < SLA_WARNING_MS;
  return {
    dueAtIso: dueIso,
    deliveredAtIso: null,
    msRemaining: remaining,
    breached: false,
    tone: warning ? "warning" : "ok",
    label: `${formatDuration(remaining)} left`,
    detail: warning
      ? "Under twelve hours remain on the SLA for this order."
      : "This order is inside its SLA window.",
  };
}
