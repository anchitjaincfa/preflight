// src/lib/auth/tokens.ts — the pepper-bound view of the canonical token scheme.
//
// `@/contracts/tokens` owns the algorithm; this module owns only the binding of
// that algorithm to `TOKEN_PEPPER`. Agents A7 and A9 must match hashes that A6
// minted, so they import `hashToken` from here and get the same bytes.
//
// COMMANDMENT 9: this file reads a secret. It must never reach a client bundle.
import "server-only";

import { serverEnv } from "@/contracts/env";
import {
  MAX_TOKEN_CHARS,
  TOKEN_BYTES,
  apiKeyPrefix,
  hashToken as hashTokenWithPepper,
  isWellFormedToken,
  mintToken,
  tokensMatch,
  type TokenKind,
} from "@/contracts/tokens";

export { MAX_TOKEN_CHARS, TOKEN_BYTES, apiKeyPrefix, isWellFormedToken, mintToken, tokensMatch };
export type { TokenKind };

/**
 * The convenience binding: `hashToken(token, kind)` with the pepper supplied
 * from the environment. There is exactly one digest in this codebase.
 */
export function hashToken(token: string, kind: TokenKind): Buffer {
  return hashTokenWithPepper(token, serverEnv.tokenPepper, kind);
}

/**
 * Hash a token presented by a caller, refusing malformed or oversized input
 * BEFORE doing any HMAC work. Returns null when the token could not possibly be
 * one of ours — the caller then answers with the same generic error it would
 * give for a wrong-but-well-formed token.
 */
export function hashPresentedToken(token: unknown, kind: TokenKind): Buffer | null {
  if (!isWellFormedToken(token)) return null;
  return hashToken(token, kind);
}

/**
 * Compare a presented token against a stored digest in constant time.
 * A null stored digest (token never minted, or revoked) still runs the same
 * shape of comparison and returns false.
 */
export function verifyToken(
  presented: unknown,
  storedHash: Buffer | null | undefined,
  kind: TokenKind,
): boolean {
  const presentedHash = hashPresentedToken(presented, kind);
  if (presentedHash === null) return false;
  if (storedHash === null || storedHash === undefined) return false;
  return tokensMatch(presentedHash, Buffer.from(storedHash));
}

/** Mint a token and its stored digest together, so the two never drift. */
export function mintTokenPair(kind: TokenKind): { token: string; hash: Buffer } {
  const token = mintToken();
  return { token, hash: hashToken(token, kind) };
}
