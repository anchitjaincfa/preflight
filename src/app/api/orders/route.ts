// POST /api/orders — the public order form. This is the ONE mutation in this
// agent's surface that does not require an operator session.
//
// PAYMENT IS SIMULATED. No card is collected, no processor is contacted and no
// charge is made. The response type is literally `demo: true`, the order row is
// stored with `demo = true`, and the form says so on screen.
import { NextResponse } from "next/server";

import type { CreateOrderResponse } from "@/contracts/api";
import {
  isSameOrigin,
  jsonError,
  jsonFailure,
  jsonOk,
  originFailure,
  readJsonObject,
  unauthorized,
} from "@/lib/ops/http";
import { createOrder, listOrderCards } from "@/lib/ops/orders";
import { currentOperator } from "@/lib/ops/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    if (!isSameOrigin(request)) return originFailure();

    const body = await readJsonObject(request);
    if (body === null) {
      return jsonError("BAD_REQUEST", "Send a JSON object.");
    }

    const result = await createOrder({
      package: body["package"],
      siteUrl: body["siteUrl"],
      customerName: body["customerName"],
      customerEmail: body["customerEmail"],
      notes: body["notes"],
      requestId: body["requestId"],
    });

    if (!result.ok) {
      const first = result.failures[0];
      return jsonError(
        "BAD_REQUEST",
        first?.message ?? "That order could not be accepted.",
        result.failures.map((failure) => `${failure.field}: ${failure.message}`).join(" "),
      );
    }

    const response: CreateOrderResponse = result.response;
    return jsonOk(response, 201);
  } catch (error) {
    return jsonFailure(error);
  }
}

/** GET /api/orders — the board, for the console only. */
export async function GET(): Promise<NextResponse> {
  try {
    const session = await currentOperator();
    if (session === null) return unauthorized();
    return jsonOk({ orders: await listOrderCards() });
  } catch (error) {
    return jsonFailure(error);
  }
}
