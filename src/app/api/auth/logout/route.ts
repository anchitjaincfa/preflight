// POST /api/auth/logout — revoke the session and clear the cookie.
//
// Always succeeds. Logging out when you are not logged in is not an error, and
// a 401 here would only ever confuse someone whose session had already expired.
import "server-only";

import type { NextRequest } from "next/server";

import { assertSameOrigin, destroyOperatorSession } from "@/lib/auth";
import { jsonResponse, routeHandler } from "@/lib/repo";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  return routeHandler(async () => {
    assertSameOrigin(request);
    await destroyOperatorSession();
    return jsonResponse({ ok: true } as const);
  });
}
