// src/contracts/tokens.ts — foundation-owned. The ONE canonical token-hashing scheme.
// Published here (not in @/lib/auth) so that every agent that must MATCH a token hash
// agrees with the agent that MINTS it. Changing this invalidates every stored token.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Raw token length in bytes before base64url encoding. */
export const TOKEN_BYTES = 32;
/** Reject anything longer than this BEFORE hashing — cheap DoS guard. */
export const MAX_TOKEN_CHARS = 128;

export type TokenKind = "run" | "share" | "portal" | "session" | "api";

/** Mint a new high-entropy token. Store ONLY hashToken(token, pepper). */
export function mintToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

/**
 * The canonical digest: HMAC-SHA256(pepper, `${kind}:${token}`).
 * Domain-separated by kind so a share token can never be replayed as a run token.
 */
export function hashToken(token: string, pepper: string, kind: TokenKind): Buffer {
  return createHmac("sha256", pepper).update(`${kind}:${token}`).digest();
}

/** Structural validation before any hashing or database work. */
export function isWellFormedToken(token: unknown): token is string {
  return (
    typeof token === "string" &&
    token.length > 0 &&
    token.length <= MAX_TOKEN_CHARS &&
    /^[A-Za-z0-9_-]+$/.test(token)
  );
}

/** Constant-time compare. Never use === on a secret. */
export function tokensMatch(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** API keys are shown once; only the hash and a display prefix are stored. */
export function apiKeyPrefix(token: string): string {
  return `pf_${token.slice(0, 8)}`;
}
