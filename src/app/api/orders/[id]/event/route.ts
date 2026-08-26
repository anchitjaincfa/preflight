// POST /api/orders/[id]/event — every order transition, note, delivery and
// portal-link issue goes through here, operator-authenticated and origin-checked.
import { NextResponse } from "next/server";

import {
  isSameOrigin,
  jsonError,
  jsonFailure,
  jsonOk,
  originFailure,
  readJsonObject,
  unauthorized,
} from "@/lib/ops/http";
import { applyOrderAction, parseOrderAction } from "@/lib/ops/orders";
import { actorFor, currentOperator } from "@/lib/ops/session";
import { isUuid } from "@/lib/ops/url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: RouteContext<"/api/orders/[id]/event">,
): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    if (!isSameOrigin(request)) return originFailure();

    const { id } = await context.params;
    if (!isUuid(id)) return jsonError("NOT_FOUND", "That order does not exist.");

    const body = await readJsonObject(request);
    if (body === null) return jsonError("BAD_REQUEST", "Send a JSON object.");

    const action = parseOrderAction(body);
    if (action === null) {
      return jsonError(
        "BAD_REQUEST",
        "Unknown action.",
        'Use "transition", "note", "deliver" or "issue_portal_link".',
      );
    }

    const outcome = await applyOrderAction(id, action, actorFor(session));
    if (!outcome.ok) {
      const code =
        outcome.code === "NOT_FOUND"
          ? "NOT_FOUND"
          : outcome.code === "BAD_REQUEST"
            ? "BAD_REQUEST"
            : "CONFLICT";
      return jsonError(code, outcome.message);
    }

    return jsonOk({
      orderId: id,
      status: outcome.status ?? null,
      message: outcome.message,
      // Present only when a link was just issued. Shown once, never stored raw.
      portalToken: outcome.portalToken ?? null,
      portalUrl: outcome.portalUrl ?? null,
    });
  } catch (error) {
    return jsonFailure(error);
  }
}
