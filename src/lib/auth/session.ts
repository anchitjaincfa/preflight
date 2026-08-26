// src/lib/auth/session.ts — the single operator session.
//
// Shape of the scheme:
//   * The session token is minted by `@/contracts/tokens` and stored only as an
//     HMAC digest, so a database dump is not a set of live sessions.
//   * The cookie carries a `jose` JWS over `{ sid, t }` signed with AUTH_SECRET.
//     The signature is a cheap filter that lets us reject garbage before any
//     database work; the digest lookup is what actually authenticates.
//   * A token never appears in a URL, a query string, or a log line.
import "server-only";

import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { and, eq, gt, isNull, lt, or, sql as drizzleSql } from "drizzle-orm";

import { serverEnv } from "@/contracts/env";
import { getDb, isDatabaseUnavailable } from "@/db/client";
import { operators, sessions } from "@/db/schema";
import { unauthorized } from "./errors";
import { hashToken, mintTokenPair, verifyToken } from "./tokens";

export const SESSION_COOKIE = "pf_session";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const JWS_ALGORITHM = "HS256";

export interface OperatorSession {
  readonly sessionId: string;
  readonly operatorId: string;
  readonly email: string;
  readonly displayName: string;
  readonly expiresAt: Date;
}

function signingKey(): Uint8Array {
  return new TextEncoder().encode(serverEnv.authSecret);
}

/**
 * `secure` is on everywhere except an explicit local development run — a Secure
 * cookie is simply never sent over plain http, which would make local login
 * impossible while pretending to be a configuration bug.
 */
function secureCookie(): boolean {
  return process.env.NODE_ENV !== "development";
}

interface CookieClaims {
  readonly sid: string;
  readonly t: string;
}

async function sealCookie(claims: CookieClaims, expiresAt: Date): Promise<string> {
  return new SignJWT({ sid: claims.sid, t: claims.t })
    .setProtectedHeader({ alg: JWS_ALGORITHM })
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(signingKey());
}

async function openCookie(value: string): Promise<CookieClaims | null> {
  // Cheap structural guard before any crypto: a JWS is three dot-separated
  // segments and ours is never anywhere near this long.
  if (value.length === 0 || value.length > 4096) return null;
  try {
    const { payload } = await jwtVerify(value, signingKey(), {
      algorithms: [JWS_ALGORITHM],
    });
    const sid = payload["sid"];
    const token = payload["t"];
    if (typeof sid !== "string" || typeof token !== "string") return null;
    return { sid, t: token };
  } catch {
    return null;
  }
}

/**
 * Resolve the current operator session, or null. Never throws for an absent,
 * malformed, expired or revoked session — those are all simply "not logged in".
 * A missing database is also null: the console degrades to a login page rather
 * than a stack trace.
 */
export async function getOperatorSession(): Promise<OperatorSession | null> {
  let cookieValue: string | undefined;
  try {
    const jar = await cookies();
    cookieValue = jar.get(SESSION_COOKIE)?.value;
  } catch {
    return null;
  }
  if (cookieValue === undefined) return null;

  const claims = await openCookie(cookieValue);
  if (claims === null) return null;

  try {
    const db = getDb();
    const rows = await db
      .select({
        sessionId: sessions.id,
        tokenHash: sessions.tokenHash,
        expiresAt: sessions.expiresAt,
        operatorId: operators.id,
        email: operators.email,
        displayName: operators.displayName,
      })
      .from(sessions)
      .innerJoin(operators, eq(operators.id, sessions.operatorId))
      .where(
        and(
          eq(sessions.id, claims.sid),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (row === undefined) return null;
    // The id narrowed the row; the digest is what authenticates it.
    if (!verifyToken(claims.t, row.tokenHash, "session")) return null;

    return {
      sessionId: row.sessionId,
      operatorId: row.operatorId,
      email: row.email,
      displayName: row.displayName,
      expiresAt: row.expiresAt,
    };
  } catch (error) {
    if (isDatabaseUnavailable(error)) return null;
    return null;
  }
}

/**
 * For console PAGES. Sends an anonymous visitor to the login screen rather than
 * rendering an error. Route handlers want `requireOperatorApi()` instead, which
 * produces a JSON 401.
 */
export async function requireOperator(nextPath?: string): Promise<OperatorSession> {
  const session = await getOperatorSession();
  if (session !== null) return session;
  const target =
    nextPath === undefined || nextPath.length === 0
      ? "/login"
      : `/login?next=${encodeURIComponent(nextPath)}`;
  // Imported lazily on purpose. `next/navigation` pulls in the React client
  // runtime, and the job runner reaches this module through `@/lib/repo`; a
  // top-level import would drag React into every worker and every unit test.
  const { redirect } = await import("next/navigation");
  return redirect(target);
}

/** For route handlers. Throws an `AuthError` carrying the ApiError envelope. */
export async function requireOperatorApi(): Promise<OperatorSession> {
  const session = await getOperatorSession();
  if (session === null) throw unauthorized();
  return session;
}

/**
 * Mint a session for an operator and set the cookie. Also opportunistically
 * clears sessions that expired more than a day ago — cheap, idempotent, and it
 * keeps the table from growing without a dedicated job.
 */
export async function createOperatorSession(operatorId: string): Promise<OperatorSession> {
  const db = getDb();
  const { token, hash } = mintTokenPair("session");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  const inserted = await db
    .insert(sessions)
    .values({ operatorId, tokenHash: hash, expiresAt })
    .returning({ id: sessions.id });

  const row = inserted[0];
  if (row === undefined) throw unauthorized("Could not start a session.");

  const jar = await cookies();
  jar.set(SESSION_COOKIE, await sealCookie({ sid: row.id, t: token }, expiresAt), {
    httpOnly: true,
    secure: secureCookie(),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });

  await db
    .delete(sessions)
    .where(
      or(
        lt(sessions.expiresAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
        and(
          drizzleSql`${sessions.revokedAt} is not null`,
          lt(sessions.revokedAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
        ),
      ),
    );

  const operatorRows = await db
    .select({ email: operators.email, displayName: operators.displayName })
    .from(operators)
    .where(eq(operators.id, operatorId))
    .limit(1);
  const operator = operatorRows[0];

  return {
    sessionId: row.id,
    operatorId,
    email: operator?.email ?? serverEnv.operatorEmail,
    displayName: operator?.displayName ?? "Operator",
    expiresAt,
  };
}

/** Revoke the current session and clear the cookie. Safe to call when absent. */
export async function destroyOperatorSession(): Promise<void> {
  const jar = await cookies();
  const cookieValue = jar.get(SESSION_COOKIE)?.value;
  jar.set(SESSION_COOKIE, "", {
    httpOnly: true,
    secure: secureCookie(),
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  if (cookieValue === undefined) return;
  const claims = await openCookie(cookieValue);
  if (claims === null) return;
  try {
    const db = getDb();
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, claims.sid), eq(sessions.tokenHash, hashToken(claims.t, "session"))));
  } catch {
    // Logging out is best-effort on the server; the cookie is already gone.
  }
}
