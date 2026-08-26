// GET/POST /api/keys — API keys for the public scan API.
// The raw key is in the create response and nowhere else, ever.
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
import { createApiKey, listApiKeys } from "@/lib/ops/keys";
import { currentOperator } from "@/lib/ops/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    return jsonOk({ keys: await listApiKeys() });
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

    const result = await createApiKey(body);
    if (!result.ok) {
      return jsonError(result.code === "CONFLICT" ? "CONFLICT" : "BAD_REQUEST", result.message);
    }
    return jsonOk(
      { key: result.key, rawKey: result.rawKey, message: result.message },
      201,
    );
  } catch (error) {
    return jsonFailure(error);
  }
}
