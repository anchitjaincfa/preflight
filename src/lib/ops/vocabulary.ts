// src/lib/ops/vocabulary.ts — labels, classes and parsers shared by the server
// modules in `src/lib/ops` and the client components in
// `src/components/console`. Deliberately free of "server-only" and of any
// database import, so one vocabulary serves both sides and the console can
// never label the same state two different ways.

import { PACKAGES, type PackageId } from "@/contracts/api";
import type {
  ManualTaskStatus,
  MonitorCadence,
  OrderStatus,
} from "@/db/schema";

/* -------------------------------------------------------------------------- */
/* Orders                                                                      */
/* -------------------------------------------------------------------------- */

/** The kanban lanes, left to right. `cancelled` is deliberately not a lane. */
export const ORDER_LANES: readonly OrderStatus[] = [
  "intake",
  "queued",
  "in_progress",
  "qa",
  "delivered",
];

export const ALL_ORDER_STATUSES: readonly OrderStatus[] = [
  ...ORDER_LANES,
  "cancelled",
];

export const ORDER_STATUS_LABELS: Readonly<Record<OrderStatus, string>> = {
  intake: "Intake",
  queued: "Queued",
  in_progress: "In progress",
  qa: "QA",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export const ORDER_STATUS_DESCRIPTIONS: Readonly<Record<OrderStatus, string>> = {
  intake: "Order received. Baseline scan and brief not started yet.",
  queued: "Brief accepted and the work is scheduled.",
  in_progress: "Fixes are being applied to the customer's site.",
  qa: "Fixes applied. Rescan and review before it goes back to the customer.",
  delivered: "Handed over with the portal link and the rescan proof.",
  cancelled: "Closed without delivery.",
};

export const ORDER_STATUS_CLASSES: Readonly<Record<OrderStatus, string>> = {
  intake: "bg-surface-3 text-ink-2 border-line",
  queued: "bg-info-soft text-info border-info/25",
  in_progress: "bg-brand-soft text-brand-ink border-brand/25",
  qa: "bg-warning-soft text-warning border-warning/30",
  delivered: "bg-pass-soft text-pass border-pass/25",
  cancelled: "bg-na-soft text-ink-3 border-na/30",
};

/** Adjacent moves only, plus cancel from anything that is not delivered. */
const ALLOWED_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  intake: ["queued", "cancelled"],
  queued: ["intake", "in_progress", "cancelled"],
  in_progress: ["queued", "qa", "cancelled"],
  qa: ["in_progress", "delivered", "cancelled"],
  delivered: ["qa"],
  cancelled: ["intake"],
};

export function allowedTransitions(from: OrderStatus): readonly OrderStatus[] {
  return ALLOWED_TRANSITIONS[from];
}

export function parseOrderStatus(value: unknown): OrderStatus | null {
  return typeof value === "string" &&
    (ALL_ORDER_STATUSES as readonly string[]).includes(value)
    ? (value as OrderStatus)
    : null;
}

export function isPackageId(value: unknown): value is PackageId {
  return typeof value === "string" && Object.hasOwn(PACKAGES, value);
}

/* -------------------------------------------------------------------------- */
/* Monitors — cadence copy is the honesty surface, so it lives with the labels  */
/* -------------------------------------------------------------------------- */

export const CADENCES: readonly MonitorCadence[] = ["daily", "weekly", "manual"];

export const CADENCE_LABELS: Readonly<Record<MonitorCadence, string>> = {
  daily: "Daily (at most once a day)",
  weekly: "Weekly (at most once every 7 days)",
  manual: "Manual only",
};

export const CADENCE_NOTES: Readonly<Record<MonitorCadence, string>> = {
  daily:
    "Vercel Hobby runs our scheduled job once a day, at a time we do not control. This is an at-most-once-a-day rescan — not hourly, and not at a guaranteed hour.",
  weekly:
    "The same once-a-day job checks whether seven days have passed, so a weekly monitor rescans on the first daily run after the week is up.",
  manual:
    "Nothing is scheduled. This monitor only rescans when you press Run now.",
};

/** Said once, on every screen that mentions scheduling. */
export const CRON_REALITY =
  "Scheduled rescans run on Vercel Hobby cron: at most once per day, at a time the platform chooses. We do not offer hourly monitoring because we could not deliver it.";

export function parseCadence(value: unknown): MonitorCadence | null {
  return typeof value === "string" && (CADENCES as readonly string[]).includes(value)
    ? (value as MonitorCadence)
    : null;
}

/* -------------------------------------------------------------------------- */
/* Manual review                                                               */
/* -------------------------------------------------------------------------- */

export const MANUAL_STATUSES: readonly ManualTaskStatus[] = [
  "todo",
  "pass",
  "fail",
  "skipped",
];

export const MANUAL_STATUS_LABELS: Readonly<Record<ManualTaskStatus, string>> = {
  todo: "Not checked yet",
  pass: "Checked — looks right",
  fail: "Checked — problem found",
  skipped: "Skipped (not applicable)",
};

export const MANUAL_STATUS_CLASSES: Readonly<Record<ManualTaskStatus, string>> = {
  todo: "bg-surface-3 text-ink-2 border-line",
  pass: "bg-pass-soft text-pass border-pass/25",
  fail: "bg-blocker-soft text-blocker border-blocker/25",
  skipped: "bg-na-soft text-ink-3 border-na/30",
};

export const MAX_MANUAL_NOTE = 1000;

export function parseManualStatus(value: unknown): ManualTaskStatus | null {
  return typeof value === "string" &&
    (MANUAL_STATUSES as readonly string[]).includes(value)
    ? (value as ManualTaskStatus)
    : null;
}

/* -------------------------------------------------------------------------- */
/* API keys                                                                    */
/* -------------------------------------------------------------------------- */

export const AVAILABLE_SCOPES = ["scan:read", "scan:write", "report:read"] as const;
export type ApiScope = (typeof AVAILABLE_SCOPES)[number];

export const SCOPE_LABELS: Readonly<Record<ApiScope, string>> = {
  "scan:read": "Read scan status and reports",
  "scan:write": "Create new scans",
  "report:read": "Read finished reports",
};

export const MAX_RATE_LIMIT = 120;
export const MIN_RATE_LIMIT = 1;

/* -------------------------------------------------------------------------- */
/* Bounds the operator is shown, not just enforced against                     */
/* -------------------------------------------------------------------------- */

/** Rows read from a pasted CSV before we stop reading. */
export const MAX_CSV_ROWS = 200;
/** Rows in one batch that may become scans. */
export const MAX_SCANNED_ROWS = 25;
export const MAX_CSV_BYTES = 64 * 1024;

/** Said once, wherever Lead Radar output appears. */
export const NEVER_SENT_NOTICE =
  "Drafted only — copy it and send it yourself. Preflight has no mail, DM or CRM integration, so nothing here can be sent from this screen.";

/** Said once, wherever an order or a revenue figure appears. */
export const SIMULATED_PAYMENT_NOTICE =
  "Payment is simulated in this build. No card is collected and no charge is made, so every order is recorded as demo data.";
