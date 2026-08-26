// GET/PUT /api/settings — white-label brand settings for delivered reports.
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
import { getSettings, saveSettings } from "@/lib/ops/settings";
import { currentOperator } from "@/lib/ops/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    return jsonOk({ settings: await getSettings() });
  } catch (error) {
    return jsonFailure(error);
  }
}

export async function PUT(request: Request): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    if (!isSameOrigin(request)) return originFailure();

    const body = await readJsonObject(request);
    if (body === null) return jsonError("BAD_REQUEST", "Send a JSON object.");

    const result = await saveSettings(body);
    if (!result.ok) {
      const first = result.errors[0];
      return jsonError(
        "BAD_REQUEST",
        first?.message ?? "Those settings could not be saved.",
        result.errors.map((error) => `${error.field}: ${error.message}`).join(" "),
      );
    }
    return jsonOk({ settings: result.settings, message: result.message });
  } catch (error) {
    return jsonFailure(error);
  }
}
