// tests/platform/tokens.test.ts — the token scheme.
//
// The pepper is set here so the pepper-bound wrapper in `@/lib/auth` is exercised
// exactly as it runs in production, not as a special test path.
import { beforeAll, describe, expect, it } from "vitest";

import {
  MAX_TOKEN_CHARS,
  apiKeyPrefix,
  hashToken as hashWithPepper,
  isWellFormedToken,
  mintToken,
  tokensMatch,
} from "@/contracts/tokens";

beforeAll(() => {
  process.env.TOKEN_PEPPER = "test-pepper-0123456789abcdef0123456789abcdef";
});

describe("minting", () => {
  it("produces url-safe, well-formed, high-entropy tokens", () => {
    const token = mintToken();
    expect(isWellFormedToken(token)).toBe(true);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    // 32 random bytes base64url-encoded.
    expect(token.length).toBeGreaterThanOrEqual(42);
  });

  it("does not repeat", () => {
    const tokens = new Set(Array.from({ length: 200 }, () => mintToken()));
    expect(tokens.size).toBe(200);
  });
});

describe("structural validation happens BEFORE hashing", () => {
  it("rejects non-strings, empties, oversize and out-of-alphabet tokens", () => {
    expect(isWellFormedToken(undefined)).toBe(false);
    expect(isWellFormedToken(null)).toBe(false);
    expect(isWellFormedToken(42)).toBe(false);
    expect(isWellFormedToken({})).toBe(false);
    expect(isWellFormedToken("")).toBe(false);
    expect(isWellFormedToken("a".repeat(MAX_TOKEN_CHARS + 1))).toBe(false);
    expect(isWellFormedToken("has spaces")).toBe(false);
    expect(isWellFormedToken("has/slash")).toBe(false);
    expect(isWellFormedToken("has+plus")).toBe(false);
  });

  it("accepts a token exactly at the length limit", () => {
    expect(isWellFormedToken("a".repeat(MAX_TOKEN_CHARS))).toBe(true);
  });
});

describe("the digest is domain-separated by kind", () => {
  const pepper = "pepper";

  it("the same token hashes differently per kind", () => {
    const token = mintToken();
    const run = hashWithPepper(token, pepper, "run");
    const share = hashWithPepper(token, pepper, "share");
    const session = hashWithPepper(token, pepper, "session");
    const api = hashWithPepper(token, pepper, "api");
    const portal = hashWithPepper(token, pepper, "portal");
    const digests = new Set([run, share, session, api, portal].map((d) => d.toString("hex")));
    expect(digests.size).toBe(5);
    // A share token can never be replayed as a run token.
    expect(tokensMatch(run, share)).toBe(false);
  });

  it("is stable for the same (token, pepper, kind)", () => {
    const token = mintToken();
    expect(hashWithPepper(token, pepper, "run").toString("hex")).toBe(
      hashWithPepper(token, pepper, "run").toString("hex"),
    );
  });

  it("changing the pepper changes every digest", () => {
    const token = mintToken();
    expect(tokensMatch(hashWithPepper(token, "a", "run"), hashWithPepper(token, "b", "run"))).toBe(
      false,
    );
  });

  it("is a 32-byte SHA-256 HMAC", () => {
    expect(hashWithPepper(mintToken(), pepper, "run")).toHaveLength(32);
  });
});

describe("constant-time comparison", () => {
  it("matches identical digests and rejects different ones", () => {
    const a = hashWithPepper("token-a", "p", "run");
    const b = hashWithPepper("token-a", "p", "run");
    const c = hashWithPepper("token-b", "p", "run");
    expect(tokensMatch(a, b)).toBe(true);
    expect(tokensMatch(a, c)).toBe(false);
  });

  it("returns false rather than throwing on a length mismatch", () => {
    const a = hashWithPepper("token-a", "p", "run");
    expect(tokensMatch(a, Buffer.alloc(8))).toBe(false);
    expect(tokensMatch(a, Buffer.alloc(0))).toBe(false);
  });
});

describe("api key prefix", () => {
  it("is derived from the token and is not enough to reconstruct it", () => {
    const token = mintToken();
    const prefix = apiKeyPrefix(token);
    expect(prefix).toBe(`pf_${token.slice(0, 8)}`);
    expect(prefix.length).toBeLessThan(token.length);
  });
});

describe("the pepper-bound wrapper in @/lib/auth", () => {
  it("agrees byte-for-byte with the contract function", async () => {
    const auth = await import("@/lib/auth/tokens");
    const token = mintToken();
    const pepper = process.env.TOKEN_PEPPER ?? "";
    expect(auth.hashToken(token, "run").toString("hex")).toBe(
      hashWithPepper(token, pepper, "run").toString("hex"),
    );
  });

  it("refuses to hash a malformed token at all", async () => {
    const auth = await import("@/lib/auth/tokens");
    expect(auth.hashPresentedToken("not a token", "run")).toBeNull();
    expect(auth.hashPresentedToken("x".repeat(500), "run")).toBeNull();
    expect(auth.hashPresentedToken(undefined, "run")).toBeNull();
  });

  it("verifyToken is false for a missing stored digest, a wrong token and a wrong kind", async () => {
    const auth = await import("@/lib/auth/tokens");
    const { token, hash } = auth.mintTokenPair("run");
    expect(auth.verifyToken(token, hash, "run")).toBe(true);
    expect(auth.verifyToken(token, hash, "share")).toBe(false);
    expect(auth.verifyToken(mintToken(), hash, "run")).toBe(false);
    expect(auth.verifyToken(token, null, "run")).toBe(false);
    expect(auth.verifyToken("!!!", hash, "run")).toBe(false);
  });
});
