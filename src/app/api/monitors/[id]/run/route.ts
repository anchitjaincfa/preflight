// POST /api/monitors/[id]/run — the honest "Run now".
//
// It queues a scan and records a run with NO score, because at this instant
// there is no score. The number appears on the monitors screen once the job
// runner finishes the scan; nothing is fabricated in the meantime.
import { NextResponse } from "next/server";

import {
  isSameOrigin,
  jsonError,
  jsonFailure,
  jsonOk,
  originFailure,
  unauthorized,
} from "@/lib/ops/http";
import { runMonitorNow } from "@/lib/ops/monitors";
import { currentOperator } from "@/lib/ops/session";
import { isUuid } from "@/lib/ops/url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: RouteContext<"/api/monitors/[id]/run">,
): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    if (!isSameOrigin(request)) return originFailure();

    const { id } = await context.params;
    if (!isUuid(id)) return jsonError("NOT_FOUND", "That monitor does not exist.");

    const result = await runMonitorNow(id);
    if (!result.ok) {
      return jsonError(result.code === "NOT_FOUND" ? "NOT_FOUND" : "CONFLICT", result.message);
    }
    return jsonOk({ monitorId: id, message: result.message });
  } catch (error) {
    return jsonFailure(error);
  }
}
