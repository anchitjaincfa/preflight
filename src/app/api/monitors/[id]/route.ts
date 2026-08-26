// PATCH/DELETE /api/monitors/[id] — toggle, rename, change cadence, delete.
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
import { deleteMonitor, updateMonitor } from "@/lib/ops/monitors";
import { currentOperator } from "@/lib/ops/session";
import { isUuid } from "@/lib/ops/url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: RouteContext<"/api/monitors/[id]">,
): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    if (!isSameOrigin(request)) return originFailure();

    const { id } = await context.params;
    if (!isUuid(id)) return jsonError("NOT_FOUND", "That monitor does not exist.");

    const body = await readJsonObject(request);
    if (body === null) return jsonError("BAD_REQUEST", "Send a JSON object.");

    const result = await updateMonitor(id, body);
    if (!result.ok) {
      return jsonError(result.code === "NOT_FOUND" ? "NOT_FOUND" : "BAD_REQUEST", result.message);
    }
    return jsonOk({ monitorId: id, message: result.message });
  } catch (error) {
    return jsonFailure(error);
  }
}

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/monitors/[id]">,
): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    if (!isSameOrigin(request)) return originFailure();

    const { id } = await context.params;
    if (!isUuid(id)) return jsonError("NOT_FOUND", "That monitor does not exist.");

    const result = await deleteMonitor(id);
    if (!result.ok) return jsonError("NOT_FOUND", result.message);
    return jsonOk({ monitorId: id, message: result.message });
  } catch (error) {
    return jsonFailure(error);
  }
}
