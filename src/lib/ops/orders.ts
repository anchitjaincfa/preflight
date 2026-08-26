// src/lib/ops/orders.ts — order intake, the delivery board and the client portal.
//
// Pricing is NEVER written here: `PACKAGES` in `@/contracts/api` is the single
// source of truth for price, SLA hours and what a package includes. The
// deliverable checklist is generated from `PACKAGES[...].includes` so the board
// and the pricing page can never drift apart.
import "server-only";

import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import {
  PACKAGES,
  type CreateOrderResponse,
  type PackageId,
} from "@/contracts/api";
import { publicEnv } from "@/contracts/env";
import type { JsonValue } from "@/contracts/scanner";
import {
  isWellFormedToken,
  mintToken,
  tokensMatch,
} from "@/contracts/tokens";
import { db } from "@/db/client";
import {
  deliverables,
  orderEvents,
  orders,
  scanJobs,
  type Deliverable,
  type Order,
  type OrderEvent,
  type OrderStatus,
} from "@/db/schema";
import { hashToken } from "@/lib/auth";
import { hostOf, slugify } from "@/lib/ops/format";
import { computeSla, type SlaState } from "@/lib/ops/sla";
import { checkTargetUrl, isEmailShaped, trimmedString } from "@/lib/ops/url";
import {
  ORDER_STATUS_LABELS,
  allowedTransitions,
  isPackageId,
  parseOrderStatus,
} from "@/lib/ops/vocabulary";

/* -------------------------------------------------------------------------- */
/* Status vocabulary — defined once in @/lib/ops/vocabulary, re-exported here   */
/* so a caller only needs one import.                                          */
/* -------------------------------------------------------------------------- */

export {
  ALL_ORDER_STATUSES,
  SIMULATED_PAYMENT_NOTICE,
  ORDER_LANES,
  ORDER_STATUS_CLASSES,
  ORDER_STATUS_DESCRIPTIONS,
  ORDER_STATUS_LABELS,
  allowedTransitions,
  isPackageId,
  parseOrderStatus,
} from "@/lib/ops/vocabulary";

/* -------------------------------------------------------------------------- */
/* Views                                                                       */
/* -------------------------------------------------------------------------- */

export interface OrderCard {
  readonly id: string;
  readonly package: PackageId;
  readonly packageName: string;
  readonly priceCents: number;
  readonly status: OrderStatus;
  readonly siteUrl: string;
  readonly siteHost: string;
  readonly customerName: string;
  readonly customerEmail: string;
  readonly jobId: string | null;
  readonly createdAtIso: string;
  readonly deliveredAtIso: string | null;
  readonly demo: boolean;
  readonly sla: SlaState;
  readonly deliverablesDone: number;
  readonly deliverablesTotal: number;
  readonly hasPortalLink: boolean;
}

export interface OrderDetail extends OrderCard {
  readonly notes: string | null;
  readonly events: readonly {
    readonly id: string;
    readonly kind: string;
    readonly note: string;
    readonly actor: string;
    readonly createdAtIso: string;
  }[];
  readonly deliverables: readonly {
    readonly id: string;
    readonly kind: string;
    readonly label: string;
    readonly url: string | null;
    readonly checked: boolean;
  }[];
  readonly transitions: readonly OrderStatus[];
  readonly scan: {
    readonly jobId: string;
    readonly status: string;
    readonly score: number | null;
    readonly finishedAtIso: string | null;
  } | null;
}

function notesOf(intake: JsonValue): string | null {
  if (typeof intake === "object" && intake !== null && !Array.isArray(intake)) {
    const value = (intake as Record<string, JsonValue>)["notes"];
    if (typeof value === "string" && value.trim().length > 0) return value;
  }
  return null;
}

function toCard(
  order: Order,
  rows: readonly Deliverable[],
  now: Date,
): OrderCard {
  const pkg = PACKAGES[order.package];
  const done = rows.filter((row) => row.checked).length;
  return {
    id: order.id,
    package: order.package,
    packageName: pkg?.name ?? order.package,
    priceCents: order.priceCents,
    status: order.status,
    siteUrl: order.siteUrl,
    siteHost: hostOf(order.siteUrl),
    customerName: order.customerName,
    customerEmail: order.customerEmail,
    jobId: order.jobId,
    createdAtIso: order.createdAt.toISOString(),
    deliveredAtIso: order.deliveredAt === null ? null : order.deliveredAt.toISOString(),
    demo: order.demo,
    sla: computeSla(order.slaDueAt, order.deliveredAt, now),
    deliverablesDone: done,
    deliverablesTotal: rows.length,
    hasPortalLink: order.portalTokenHash !== null,
  };
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                       */
/* -------------------------------------------------------------------------- */

export async function listOrderCards(limit = 200, now = new Date()): Promise<OrderCard[]> {
  const orderRows = await db
    .select()
    .from(orders)
    .orderBy(desc(orders.createdAt))
    .limit(limit);
  if (orderRows.length === 0) return [];

  const ids = orderRows.map((row) => row.id);
  const deliverableRows = await db
    .select()
    .from(deliverables)
    .where(inArray(deliverables.orderId, ids));

  const byOrder = new Map<string, Deliverable[]>();
  for (const row of deliverableRows) {
    const bucket = byOrder.get(row.orderId);
    if (bucket === undefined) byOrder.set(row.orderId, [row]);
    else bucket.push(row);
  }

  return orderRows.map((row) => toCard(row, byOrder.get(row.id) ?? [], now));
}

export async function getOrderDetail(
  orderId: string,
  now = new Date(),
): Promise<OrderDetail | null> {
  const found = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  const order = found[0];
  if (order === undefined) return null;

  const [deliverableRows, eventRows] = await Promise.all([
    db
      .select()
      .from(deliverables)
      .where(eq(deliverables.orderId, orderId))
      .orderBy(deliverables.ordering),
    db
      .select()
      .from(orderEvents)
      .where(eq(orderEvents.orderId, orderId))
      .orderBy(desc(orderEvents.createdAt))
      .limit(100),
  ]);

  let scan: OrderDetail["scan"] = null;
  if (order.jobId !== null) {
    const jobRows = await db
      .select({
        id: scanJobs.id,
        status: scanJobs.status,
        score: scanJobs.scoreDisplayed,
        finishedAt: scanJobs.finishedAt,
      })
      .from(scanJobs)
      .where(eq(scanJobs.id, order.jobId))
      .limit(1);
    const job = jobRows[0];
    if (job !== undefined) {
      scan = {
        jobId: job.id,
        status: job.status,
        score: job.score,
        finishedAtIso: job.finishedAt === null ? null : job.finishedAt.toISOString(),
      };
    }
  }

  return {
    ...toCard(order, deliverableRows, now),
    notes: notesOf(order.intake),
    events: eventRows.map((row) => ({
      id: row.id,
      kind: row.kind,
      note: row.note,
      actor: row.actor,
      createdAtIso: row.createdAt.toISOString(),
    })),
    deliverables: deliverableRows.map((row) => ({
      id: row.id,
      kind: row.kind,
      label: row.label,
      url: row.url,
      checked: row.checked,
    })),
    transitions: allowedTransitions(order.status),
    scan,
  };
}

/* -------------------------------------------------------------------------- */
/* Portal links                                                                */
/* -------------------------------------------------------------------------- */

export function portalUrlFor(token: string): string {
  return new URL(`/portal/${token}`, publicEnv.appUrl).toString();
}

/**
 * Issue a fresh portal token. Only the HMAC digest is stored, so an existing
 * link cannot be recovered — re-issuing therefore invalidates the old one, and
 * every caller says so out loud.
 */
export async function issuePortalToken(orderId: string): Promise<string> {
  const token = mintToken();
  await db
    .update(orders)
    .set({ portalTokenHash: hashToken(token, "portal") })
    .where(eq(orders.id, orderId));
  return token;
}

export interface PortalView {
  readonly order: OrderCard;
  readonly notes: string | null;
  readonly deliverables: readonly {
    readonly kind: string;
    readonly label: string;
    readonly url: string | null;
    readonly checked: boolean;
  }[];
  readonly events: readonly {
    readonly kind: string;
    readonly note: string;
    readonly createdAtIso: string;
  }[];
  readonly includes: readonly string[];
  readonly summary: string;
}

/** Token auth only. Shape is validated before any hashing or database work. */
export async function resolvePortal(
  rawToken: string,
  now = new Date(),
): Promise<PortalView | null> {
  if (!isWellFormedToken(rawToken)) return null;
  const digest = hashToken(rawToken, "portal");

  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.portalTokenHash, digest), isNotNull(orders.portalTokenHash)))
    .limit(1);
  const order = rows[0];
  if (order === undefined || order.portalTokenHash === null) return null;
  // Belt and braces: constant-time compare even though the index matched.
  if (!tokensMatch(order.portalTokenHash, digest)) return null;

  const [deliverableRows, eventRows] = await Promise.all([
    db
      .select()
      .from(deliverables)
      .where(eq(deliverables.orderId, order.id))
      .orderBy(deliverables.ordering),
    db
      .select()
      .from(orderEvents)
      .where(eq(orderEvents.orderId, order.id))
      .orderBy(desc(orderEvents.createdAt))
      .limit(30),
  ]);

  const pkg = PACKAGES[order.package];
  return {
    order: toCard(order, deliverableRows, now),
    notes: notesOf(order.intake),
    deliverables: deliverableRows.map((row) => ({
      kind: row.kind,
      label: row.label,
      url: row.url,
      checked: row.checked,
    })),
    events: eventRows.map((row) => ({
      kind: row.kind,
      note: row.note,
      createdAtIso: row.createdAt.toISOString(),
    })),
    includes: pkg?.includes ?? [],
    summary: pkg?.summary ?? "",
  };
}

/* -------------------------------------------------------------------------- */
/* Intake                                                                      */
/* -------------------------------------------------------------------------- */

export interface OrderIntakeInput {
  readonly package: unknown;
  readonly siteUrl: unknown;
  readonly customerName: unknown;
  readonly customerEmail: unknown;
  readonly notes?: unknown;
  readonly requestId?: unknown;
}

export type IntakeFailure = { readonly field: string; readonly message: string };

export interface IntakeRejected {
  readonly ok: false;
  readonly failures: readonly IntakeFailure[];
}
export interface IntakeAccepted {
  readonly ok: true;
  readonly response: CreateOrderResponse;
}
export type IntakeResult = IntakeAccepted | IntakeRejected;

export const MAX_NOTES_CHARS = 2000;

export async function createOrder(
  input: OrderIntakeInput,
  now = new Date(),
): Promise<IntakeResult> {
  const failures: IntakeFailure[] = [];

  const packageId = isPackageId(input.package) ? input.package : null;
  if (packageId === null) {
    failures.push({ field: "package", message: "Choose one of the listed packages." });
  }

  const site = checkTargetUrl(input.siteUrl);
  if (!site.ok) {
    failures.push({ field: "siteUrl", message: `That is not a public site URL: ${site.reason}` });
  }

  const name = trimmedString(input.customerName, 120);
  if (name === null) {
    failures.push({ field: "customerName", message: "Tell us who to address the work to." });
  }

  const email =
    typeof input.customerEmail === "string" ? input.customerEmail.trim() : "";
  if (!isEmailShaped(email)) {
    failures.push({ field: "customerEmail", message: "Enter an email address we can reply to." });
  }

  const rawNotes = typeof input.notes === "string" ? input.notes.trim() : "";
  if (rawNotes.length > MAX_NOTES_CHARS) {
    failures.push({
      field: "notes",
      message: `Keep the brief under ${MAX_NOTES_CHARS} characters.`,
    });
  }

  const requestId = trimmedString(input.requestId, 100);

  if (failures.length > 0 || packageId === null || !site.ok || name === null) {
    return { ok: false, failures };
  }

  const pkg = PACKAGES[packageId];

  // Idempotency (COMMANDMENT 16): a resubmitted form carries the same
  // requestId, and the first order wins.
  if (requestId !== null) {
    const existing = await db
      .select({ id: orders.id })
      .from(orders)
      .where(sql`${orders.intake} ->> 'requestId' = ${requestId}`)
      .limit(1);
    if (existing[0] !== undefined) {
      return {
        ok: false,
        failures: [
          {
            field: "requestId",
            message: "This order was already submitted. Use the link you were given.",
          },
        ],
      };
    }
  }

  const slaDueAt =
    pkg.slaHours === null
      ? null
      : new Date(now.getTime() + pkg.slaHours * 60 * 60 * 1000);

  const token = mintToken();
  const intake: JsonValue = {
    notes: rawNotes,
    requestId: requestId ?? "",
    submittedAt: now.toISOString(),
    // Stated in the row itself so nothing downstream can mistake this for a
    // captured payment.
    payment: "simulated-demo-no-charge",
  };

  const inserted = await db
    .insert(orders)
    .values({
      package: packageId,
      priceCents: pkg.priceCents,
      status: "intake",
      siteUrl: site.url,
      customerName: name,
      customerEmail: email,
      intake,
      portalTokenHash: hashToken(token, "portal"),
      slaDueAt,
      // Payment is simulated, so every order taken through this form is
      // recorded as demo data. Nothing here represents money received.
      demo: true,
    })
    .returning({ id: orders.id });

  const created = inserted[0];
  if (created === undefined) {
    return {
      ok: false,
      failures: [{ field: "package", message: "The order could not be recorded." }],
    };
  }

  await db.insert(deliverables).values(
    pkg.includes.map((label, index) => ({
      orderId: created.id,
      kind: slugify(label).slice(0, 60) || `item-${index + 1}`,
      label,
      checked: false,
      ordering: index,
    })),
  );

  await db.insert(orderEvents).values({
    orderId: created.id,
    kind: "created",
    note: `Order placed for ${pkg.name}. Payment is simulated in this demo — no charge was made.`,
    actor: "customer",
  });

  return {
    ok: true,
    response: {
      orderId: created.id,
      portalToken: token,
      portalUrl: portalUrlFor(token),
      slaDueAt: (slaDueAt ?? now).toISOString(),
      demo: true,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Operator actions                                                            */
/* -------------------------------------------------------------------------- */

export type OrderAction =
  | { readonly action: "transition"; readonly to: OrderStatus; readonly note: string | null }
  | { readonly action: "note"; readonly note: string }
  | { readonly action: "deliver"; readonly note: string | null }
  | { readonly action: "issue_portal_link" };

export interface ActionOutcome {
  readonly ok: boolean;
  readonly code: "OK" | "NOT_FOUND" | "CONFLICT" | "BAD_REQUEST";
  readonly message: string;
  readonly status?: OrderStatus;
  /** Present only on the single response that issues a link. Shown once. */
  readonly portalToken?: string;
  readonly portalUrl?: string;
}

export function parseOrderAction(body: Record<string, unknown>): OrderAction | null {
  const action = body["action"];
  const note = trimmedString(body["note"], 500);
  if (action === "transition") {
    const to = parseOrderStatus(body["to"]);
    return to === null ? null : { action: "transition", to, note };
  }
  if (action === "note") {
    return note === null ? null : { action: "note", note };
  }
  if (action === "deliver") return { action: "deliver", note };
  if (action === "issue_portal_link") return { action: "issue_portal_link" };
  return null;
}

export async function applyOrderAction(
  orderId: string,
  action: OrderAction,
  actor: string,
  now = new Date(),
): Promise<ActionOutcome> {
  const rows = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  const order = rows[0];
  if (order === undefined) {
    return { ok: false, code: "NOT_FOUND", message: "That order does not exist." };
  }

  if (action.action === "note") {
    await db.insert(orderEvents).values({
      orderId,
      kind: "note",
      note: action.note,
      actor,
    });
    return { ok: true, code: "OK", message: "Note added.", status: order.status };
  }

  if (action.action === "issue_portal_link") {
    const token = await issuePortalToken(orderId);
    await db.insert(orderEvents).values({
      orderId,
      kind: "portal_link_issued",
      note: "A new client portal link was issued. Any previous link stopped working.",
      actor,
    });
    return {
      ok: true,
      code: "OK",
      message:
        "New portal link issued. It is shown once — any previous link no longer works.",
      status: order.status,
      portalToken: token,
      portalUrl: portalUrlFor(token),
    };
  }

  if (action.action === "transition") {
    if (action.to === order.status) {
      return {
        ok: false,
        code: "CONFLICT",
        message: `This order is already in ${ORDER_STATUS_LABELS[action.to]}.`,
      };
    }
    if (!allowedTransitions(order.status).includes(action.to)) {
      return {
        ok: false,
        code: "CONFLICT",
        message: `${ORDER_STATUS_LABELS[order.status]} cannot move straight to ${ORDER_STATUS_LABELS[action.to]}.`,
      };
    }
    if (action.to === "delivered") {
      return {
        ok: false,
        code: "CONFLICT",
        message: "Use the Deliver action so the portal link is issued with it.",
      };
    }

    await db
      .update(orders)
      .set({
        status: action.to,
        ...(order.status === "delivered" ? { deliveredAt: null } : {}),
      })
      .where(eq(orders.id, orderId));

    await db.insert(orderEvents).values({
      orderId,
      kind: "status",
      note:
        action.note ??
        `Moved from ${ORDER_STATUS_LABELS[order.status]} to ${ORDER_STATUS_LABELS[action.to]}.`,
      actor,
    });
    return {
      ok: true,
      code: "OK",
      message: `Moved to ${ORDER_STATUS_LABELS[action.to]}.`,
      status: action.to,
    };
  }

  // deliver
  if (order.status === "delivered") {
    return { ok: false, code: "CONFLICT", message: "This order is already delivered." };
  }
  if (order.status !== "qa") {
    return {
      ok: false,
      code: "CONFLICT",
      message: "An order can only be delivered from QA.",
    };
  }

  const checklist = await db
    .select()
    .from(deliverables)
    .where(eq(deliverables.orderId, orderId));
  const outstanding = checklist.filter((row) => !row.checked);
  if (outstanding.length > 0) {
    return {
      ok: false,
      code: "CONFLICT",
      message: `Still outstanding: ${outstanding.map((row) => row.label).join(", ")}.`,
    };
  }

  const token = mintToken();
  await db
    .update(orders)
    .set({
      status: "delivered",
      deliveredAt: now,
      portalTokenHash: hashToken(token, "portal"),
    })
    .where(eq(orders.id, orderId));

  const sla = computeSla(order.slaDueAt, now, now);
  await db.insert(orderEvents).values([
    {
      orderId,
      kind: "delivered",
      note: action.note ?? `Delivered. ${sla.label}.`,
      actor,
    },
    {
      orderId,
      kind: "portal_link_issued",
      note: "The client portal link was issued with delivery. Any previous link stopped working.",
      actor,
    },
  ]);

  return {
    ok: true,
    code: "OK",
    message: `Delivered. ${sla.detail} The portal link is shown once below.`,
    status: "delivered",
    portalToken: token,
    portalUrl: portalUrlFor(token),
  };
}

export interface DeliverablePatch {
  readonly deliverableId: string;
  readonly checked?: boolean;
  readonly url?: string | null;
}

export async function patchDeliverable(
  orderId: string,
  patch: DeliverablePatch,
  actor: string,
): Promise<ActionOutcome> {
  const rows = await db
    .select()
    .from(deliverables)
    .where(
      and(eq(deliverables.id, patch.deliverableId), eq(deliverables.orderId, orderId)),
    )
    .limit(1);
  const row = rows[0];
  if (row === undefined) {
    return { ok: false, code: "NOT_FOUND", message: "That checklist item does not exist." };
  }

  const next: { checked?: boolean; url?: string | null } = {};
  if (patch.checked !== undefined) next.checked = patch.checked;
  if (patch.url !== undefined) {
    if (patch.url === null || patch.url.trim() === "") {
      next.url = null;
    } else {
      const checked = checkTargetUrl(patch.url);
      if (!checked.ok) {
        return {
          ok: false,
          code: "BAD_REQUEST",
          message: `That link is not usable: ${checked.reason}`,
        };
      }
      next.url = checked.url;
    }
  }
  if (Object.keys(next).length === 0) {
    return { ok: false, code: "BAD_REQUEST", message: "Nothing to change." };
  }

  await db.update(deliverables).set(next).where(eq(deliverables.id, row.id));
  await db.insert(orderEvents).values({
    orderId,
    kind: "deliverable",
    note:
      next.checked === undefined
        ? `Link updated for "${row.label}".`
        : `"${row.label}" marked ${next.checked ? "done" : "not done"}.`,
    actor,
  });
  return { ok: true, code: "OK", message: "Checklist updated." };
}

export type { OrderEvent };
