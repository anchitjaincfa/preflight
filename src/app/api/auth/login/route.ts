// POST /api/auth/login — the single operator account.
//
// Every failure returns the same message and the same status. There is no
// "unknown email" branch, and the password check runs a real bcrypt comparison
// against a dummy hash when the account does not exist, so neither the response
// body nor the response time tells an attacker whether an address is valid.
import "server-only";

import { sql as drizzleSql } from "drizzle-orm";
import type { NextRequest } from "next/server";

import { getDb } from "@/db/client";
import { operators } from "@/db/schema";
import {
  assertSameOrigin,
  createOperatorSession,
  unauthorized,
  verifyPassword,
} from "@/lib/auth";
import {
  badRequest,
  clientIp,
  enforceRateLimit,
  jsonResponse,
  readJson,
  routeHandler,
} from "@/lib/repo";

export const runtime = "nodejs";
export const maxDuration = 60;

export interface LoginResponse {
  readonly ok: true;
  readonly operator: { readonly email: string; readonly displayName: string };
  readonly expiresAt: string;
}

const GENERIC = "That email and password combination did not work.";

export async function POST(request: NextRequest) {
  return routeHandler(async () => {
    // A cookie-setting mutation. A browser always sends Origin on a cross-site
    // POST, so a present-and-foreign Origin is a forgery.
    assertSameOrigin(request);

    const body = await readJson(request);
    const email = body["email"];
    const password = body["password"];
    if (typeof email !== "string" || typeof password !== "string") {
      throw badRequest("Email and password are required.");
    }
    if (email.length > 254 || password.length > 1024) throw unauthorized(GENERIC);

    const normalized = email.trim().toLowerCase();

    // Two buckets: one stops a single IP grinding, the other stops a
    // distributed grind against the one account that exists.
    await enforceRateLimit(
      { bucket: `login:ip:${clientIp(request)}`, limit: 10, windowMs: 15 * 60 * 1000 },
      "Too many attempts. Try again in a few minutes.",
    );
    await enforceRateLimit(
      { bucket: `login:account:${normalized}`, limit: 20, windowMs: 15 * 60 * 1000 },
      "Too many attempts. Try again in a few minutes.",
    );

    const db = getDb();
    const rows = await db
      .select({
        id: operators.id,
        email: operators.email,
        displayName: operators.displayName,
        passwordHash: operators.passwordHash,
      })
      .from(operators)
      .where(drizzleSql`lower(${operators.email}) = ${normalized}`)
      .limit(1);
    const operator = rows[0] ?? null;

    // Always runs a real bcrypt comparison, account or no account.
    const ok = await verifyPassword(password, operator?.passwordHash ?? null);
    if (!ok || operator === null) throw unauthorized(GENERIC);

    const session = await createOperatorSession(operator.id);
    const payload: LoginResponse = {
      ok: true,
      operator: { email: operator.email, displayName: operator.displayName },
      expiresAt: session.expiresAt.toISOString(),
    };
    return jsonResponse(payload);
  });
}
