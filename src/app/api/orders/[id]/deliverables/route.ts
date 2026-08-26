// PATCH /api/orders/[id]/deliverables — tick a checklist item or attach the
// link the customer will open from their portal.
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
import { patchDeliverable } from "@/lib/ops/orders";
import { actorFor, currentOperator } from "@/lib/ops/session";
import { isUuid } from "@/lib/ops/url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: RouteContext<"/api/orders/[id]/deliverables">,
): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    if (!isSameOrigin(request)) return originFailure();

    const { id } = await context.params;
    if (!isUuid(id)) return jsonError("NOT_FOUND", "That order does not exist.");

    const body = await readJsonObject(request);
    if (body === null) return jsonError("BAD_REQUEST", "Send a JSON object.");

    const deliverableId = body["deliverableId"];
    if (typeof deliverableId !== "string" || !isUuid(deliverableId)) {
      return jsonError("BAD_REQUEST", "Name the checklist item to change.");
    }

    const outcome = await patchDeliverable(
      id,
      {
        deliverableId,
        ...(typeof body["checked"] === "boolean" ? { checked: body["checked"] } : {}),
        ...(body["url"] === undefined
          ? {}
          : { url: typeof body["url"] === "string" ? body["url"] : null }),
      },
      actorFor(session),
    );

    if (!outcome.ok) {
      const code = outcome.code === "NOT_FOUND" ? "NOT_FOUND" : "BAD_REQUEST";
      return jsonError(code, outcome.message);
    }
    return jsonOk({ orderId: id, message: outcome.message });
  } catch (error) {
    return jsonFailure(error);
  }
}
