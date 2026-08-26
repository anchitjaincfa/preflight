// src/lib/auth/api-keys.ts — bearer-key auth for the public v1 API.
//
// Keys are shown once at creation. Only the HMAC digest and a display prefix
// are stored, so the lookup is: parse -> prefix match -> constant-time digest
// compare. A revoked key fails at the same point a wrong key does, and neither
// answer distinguishes "no such key" from "wrong key".
import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { getDb } from "@/db/client";
import { apiKeys } from "@/db/schema";
import { unauthorized } from "./errors";
import { apiKeyPrefix, hashToken, isWellFormedToken, tokensMatch } from "./tokens";

export interface ApiKeyIdentity {
  readonly id: string;
  readonly label: string;
  readonly scopes: readonly string[];
  /** Requests per minute allowed for this key. */
  readonly rateLimit: number;
}

/**
 * Pull the presented key out of the request. `Authorization: Bearer <key>` is
 * the documented form; `x-api-key` is accepted because half the world sends it.
 * Never read from the query string — a key in a URL ends up in access logs.
 */
export function readPresentedKey(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (authorization !== null) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match !== null && match[1] !== undefined) return match[1].trim();
  }
  const header = request.headers.get("x-api-key");
  if (header !== null && header.length > 0) return header.trim();
  return null;
}

/**
 * Resolve the presented key to an identity, or null. Malformed and oversized
 * tokens are rejected before any hashing or database work.
 */
export async function resolveApiKey(request: Request): Promise<ApiKeyIdentity | null> {
  const presented = readPresentedKey(request);
  if (!isWellFormedToken(presented)) return null;

  const digest = hashToken(presented, "api");
  const db = getDb();
  const rows = await db
    .select({
      id: apiKeys.id,
      label: apiKeys.label,
      scopes: apiKeys.scopes,
      rateLimit: apiKeys.rateLimit,
      keyHash: apiKeys.keyHash,
    })
    .from(apiKeys)
    .where(and(eq(apiKeys.prefix, apiKeyPrefix(presented)), isNull(apiKeys.revokedAt)))
    .limit(8);

  for (const row of rows) {
    if (!tokensMatch(digest, Buffer.from(row.keyHash))) continue;
    // Best-effort usage stamp. A failure here must not fail the request.
    try {
      await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, row.id));
    } catch {
      /* ignore */
    }
    return {
      id: row.id,
      label: row.label,
      scopes: row.scopes,
      rateLimit: row.rateLimit,
    };
  }
  return null;
}

export async function requireApiKey(
  request: Request,
  scope: string,
): Promise<ApiKeyIdentity> {
  const identity = await resolveApiKey(request);
  if (identity === null) throw unauthorized("A valid API key is required.");
  if (!identity.scopes.includes(scope) && !identity.scopes.includes("*")) {
    throw unauthorized("A valid API key is required.");
  }
  return identity;
}
