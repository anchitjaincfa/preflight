// POST /api/leads — create a Lead Radar batch from pasted CSV.
//
// There is no send endpoint in this directory, and there never will be: Lead
// Radar validates rows, creates bounded scans and drafts text. Delivery of that
// text is the operator's job, from their own mailbox.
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
import { createLeadBatch, listBatches } from "@/lib/ops/leads";
import { currentOperator } from "@/lib/ops/session";
import { trimmedString } from "@/lib/ops/url";
import { MAX_CSV_BYTES } from "@/lib/ops/vocabulary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    return jsonOk({ batches: await listBatches() });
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

    const name = trimmedString(body["name"], 80);
    if (name === null) {
      return jsonError("BAD_REQUEST", "Give the batch a name you will recognise.");
    }

    const csv = body["csv"];
    if (typeof csv !== "string" || csv.trim().length === 0) {
      return jsonError("BAD_REQUEST", "Paste at least one candidate URL.");
    }
    if (csv.length > MAX_CSV_BYTES) {
      return jsonError(
        "BAD_REQUEST",
        `That is larger than the ${Math.round(MAX_CSV_BYTES / 1024)} KB paste limit.`,
      );
    }

    const created = await createLeadBatch(name, csv);
    return jsonOk(
      {
        ...created,
        message: `${created.scanned} scans started, ${created.heldBack} held back by the batch cap, ${created.rejected} rejected, ${created.duplicates} duplicate hosts skipped. Nothing was sent to anyone.`,
      },
      201,
    );
  } catch (error) {
    return jsonFailure(error);
  }
}
