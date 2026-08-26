// src/lib/ops/keys.ts — API keys for the public scan API.
//
// The raw key exists for exactly one HTTP response. Only the canonical
// HMAC digest (`hashToken(key, "api")`) and a display prefix are stored, so a
// lost key can be revoked but never recovered.
import "server-only";

import { desc, eq, isNull, and } from "drizzle-orm";

import { apiKeyPrefix, mintToken } from "@/contracts/tokens";
import { db } from "@/db/client";
import { apiKeys } from "@/db/schema";
import { hashToken } from "@/lib/auth";
import { trimmedString } from "@/lib/ops/url";
import {
  AVAILABLE_SCOPES,
  MAX_RATE_LIMIT,
  MIN_RATE_LIMIT,
  type ApiScope,
} from "@/lib/ops/vocabulary";

export {
  AVAILABLE_SCOPES,
  MAX_RATE_LIMIT,
  MIN_RATE_LIMIT,
  SCOPE_LABELS,
  type ApiScope,
} from "@/lib/ops/vocabulary";

export interface ApiKeyView {
  readonly id: string;
  readonly label: string;
  /** Never the key: `pf_` plus the first eight characters, as stored. */
  readonly maskedKey: string;
  readonly scopes: readonly string[];
  readonly rateLimit: number;
  readonly createdAtIso: string;
  readonly lastUsedAtIso: string | null;
  readonly revokedAtIso: string | null;
  readonly demo: boolean;
}

export async function listApiKeys(limit = 100): Promise<ApiKeyView[]> {
  const rows = await db
    .select()
    .from(apiKeys)
    .orderBy(desc(apiKeys.createdAt))
    .limit(limit);
  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    maskedKey: `${row.prefix}${"•".repeat(8)}`,
    scopes: row.scopes,
    rateLimit: row.rateLimit,
    createdAtIso: row.createdAt.toISOString(),
    lastUsedAtIso: row.lastUsedAt === null ? null : row.lastUsedAt.toISOString(),
    revokedAtIso: row.revokedAt === null ? null : row.revokedAt.toISOString(),
    demo: row.demo,
  }));
}

export interface KeyCreation {
  readonly ok: boolean;
  readonly code: "OK" | "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT";
  readonly message: string;
  /** Present exactly once, on the create response. Never stored, never re-shown. */
  readonly rawKey?: string;
  readonly key?: ApiKeyView;
}

function parseScopes(value: unknown): ApiScope[] | null {
  if (!Array.isArray(value)) return null;
  const out: ApiScope[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return null;
    if (!(AVAILABLE_SCOPES as readonly string[]).includes(entry)) return null;
    if (!out.includes(entry as ApiScope)) out.push(entry as ApiScope);
  }
  return out.length === 0 ? null : out;
}

export async function createApiKey(body: Record<string, unknown>): Promise<KeyCreation> {
  const label = trimmedString(body["label"], 60);
  if (label === null) {
    return { ok: false, code: "BAD_REQUEST", message: "Give the key a name you will recognise." };
  }
  const scopes = parseScopes(body["scopes"]);
  if (scopes === null) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: `Choose at least one scope from: ${AVAILABLE_SCOPES.join(", ")}.`,
    };
  }
  const rateLimitRaw = body["rateLimit"];
  const rateLimit =
    typeof rateLimitRaw === "number" && Number.isInteger(rateLimitRaw)
      ? rateLimitRaw
      : 20;
  if (rateLimit < MIN_RATE_LIMIT || rateLimit > MAX_RATE_LIMIT) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: `The rate limit must be between ${MIN_RATE_LIMIT} and ${MAX_RATE_LIMIT} scans per hour.`,
    };
  }

  const raw = mintToken();
  const inserted = await db
    .insert(apiKeys)
    .values({
      label,
      keyHash: hashToken(raw, "api"),
      prefix: apiKeyPrefix(raw),
      scopes: [...scopes],
      rateLimit,
      demo: false,
    })
    .returning();

  const created = inserted[0];
  if (created === undefined) {
    return { ok: false, code: "CONFLICT", message: "The key could not be created." };
  }

  return {
    ok: true,
    code: "OK",
    message: "Key created. Copy it now — it is never shown again.",
    rawKey: raw,
    key: {
      id: created.id,
      label: created.label,
      maskedKey: `${created.prefix}${"•".repeat(8)}`,
      scopes: created.scopes,
      rateLimit: created.rateLimit,
      createdAtIso: created.createdAt.toISOString(),
      lastUsedAtIso: null,
      revokedAtIso: null,
      demo: created.demo,
    },
  };
}

export async function revokeApiKey(keyId: string, now = new Date()): Promise<KeyCreation> {
  const updated = await db
    .update(apiKeys)
    .set({ revokedAt: now })
    .where(and(eq(apiKeys.id, keyId), isNull(apiKeys.revokedAt)))
    .returning({ id: apiKeys.id, label: apiKeys.label });

  const row = updated[0];
  if (row === undefined) {
    return {
      ok: false,
      code: "NOT_FOUND",
      message: "That key does not exist, or it was already revoked.",
    };
  }
  return { ok: true, code: "OK", message: `Revoked "${row.label}". It stops working immediately.` };
}
