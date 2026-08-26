// POST /api/leads/[batchId] — freeze the drafts onto the batch, or archive it.
// Both actions are local database writes. Neither contacts anybody.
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
import { archiveBatch, getBatchView, saveBatchDrafts } from "@/lib/ops/leads";
import { currentOperator } from "@/lib/ops/session";
import { isUuid } from "@/lib/ops/url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: RouteContext<"/api/leads/[batchId]">,
): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    const { batchId } = await context.params;
    if (!isUuid(batchId)) return jsonError("NOT_FOUND", "That batch does not exist.");
    const view = await getBatchView(batchId);
    if (view === null) return jsonError("NOT_FOUND", "That batch does not exist.");
    return jsonOk({ batch: view });
  } catch (error) {
    return jsonFailure(error);
  }
}

export async function POST(
  request: Request,
  context: RouteContext<"/api/leads/[batchId]">,
): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    if (!isSameOrigin(request)) return originFailure();

    const { batchId } = await context.params;
    if (!isUuid(batchId)) return jsonError("NOT_FOUND", "That batch does not exist.");

    const body = await readJsonObject(request);
    if (body === null) return jsonError("BAD_REQUEST", "Send a JSON object.");

    const action = body["action"];
    if (action === "save-drafts") {
      const saved = await saveBatchDrafts(batchId);
      return jsonOk({
        batchId,
        saved,
        message: `${saved} draft${saved === 1 ? "" : "s"} saved to this batch. Nothing was sent.`,
      });
    }
    if (action === "archive") {
      const archived = await archiveBatch(batchId);
      return jsonOk({ batchId, archived, message: `${archived} leads archived.` });
    }
    return jsonError(
      "BAD_REQUEST",
      "Unknown action.",
      'Use "save-drafts" or "archive". There is no send action.',
    );
  } catch (error) {
    return jsonFailure(error);
  }
}
