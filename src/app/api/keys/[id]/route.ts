// DELETE /api/keys/[id] — revoke. The key can never be recovered, only revoked.
import { NextResponse } from "next/server";

import {
  isSameOrigin,
  jsonError,
  jsonFailure,
  jsonOk,
  originFailure,
  unauthorized,
} from "@/lib/ops/http";
import { revokeApiKey } from "@/lib/ops/keys";
import { currentOperator } from "@/lib/ops/session";
import { isUuid } from "@/lib/ops/url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/keys/[id]">,
): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    if (!isSameOrigin(request)) return originFailure();

    const { id } = await context.params;
    if (!isUuid(id)) return jsonError("NOT_FOUND", "That key does not exist.");

    const result = await revokeApiKey(id);
    if (!result.ok) return jsonError("NOT_FOUND", result.message);
    return jsonOk({ keyId: id, message: result.message });
  } catch (error) {
    return jsonFailure(error);
  }
}
