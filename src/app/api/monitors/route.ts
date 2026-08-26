// GET/POST /api/monitors — the monitor list and monitor creation.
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
import { createMonitor, listMonitors } from "@/lib/ops/monitors";
import { currentOperator } from "@/lib/ops/session";
import { CRON_REALITY } from "@/lib/ops/vocabulary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    return jsonOk({ monitors: await listMonitors(), cadenceNote: CRON_REALITY });
  } catch (error) {
    return jsonFailure(error);
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    if (!isSameOrigin(request)) return originFailure();

    const body = await readJsonObject(request);
    if (body === null) return jsonError("BAD_REQUEST", "Send a JSON object.");

    const result = await createMonitor(body);
    if (!result.ok) {
      return jsonError(
        result.code === "CONFLICT" ? "CONFLICT" : "BAD_REQUEST",
        result.message,
      );
    }
    return jsonOk({ monitorId: result.monitorId, message: result.message, cadenceNote: CRON_REALITY }, 201);
  } catch (error) {
    return jsonFailure(error);
  }
}
