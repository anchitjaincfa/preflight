// src/lib/demo/ids.ts — stable identity for seeded rows.
//
// The seed must be safe to run a hundred times. Every table that carries demo
// rows has a partial unique index on `seed_key`, and those are what the upserts
// conflict on — but child rows need their parent's primary key, and a fresh
// `gen_random_uuid()` on every run would orphan the previous generation.
//
// So every seeded id is DERIVED from its seed key: a UUIDv5-shaped value over a
// fixed namespace. Same key in, same uuid out, on every machine, forever.

import { createHash } from "node:crypto";

/** Fixed namespace. Changing this re-keys every seeded row — do not. */
const NAMESPACE = "preflight.demo.v1";

/**
 * A deterministic, RFC-4122-shaped UUID (version 5, variant 10xx) for a seed
 * key. Shaped correctly on purpose: the report UI tests a segment against a
 * version-and-variant-checking regex to decide whether it is a job id.
 */
export function demoUuid(seedKey: string): string {
  const digest = createHash("sha256").update(`${NAMESPACE}:${seedKey}`).digest();
  const bytes = Uint8Array.prototype.slice.call(digest, 0, 16);
  // Version 5 in the high nibble of byte 6.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  // Variant 10xx in the two high bits of byte 8.
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Buffer.from(bytes).toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

/** A deterministic lease fence for a seeded snapshot part. */
export function demoFence(seedKey: string): string {
  return demoUuid(`fence:${seedKey}`);
}

/**
 * A deterministic, well-formed capability token for a seeded row.
 *
 * These are demo tokens for a demo deployment: they are printed to stdout by
 * the seed and only their HMAC digest is stored. They are derived rather than
 * random so that re-running the seed does not silently invalidate the share
 * link somebody has already opened, and so that `/sample-report` can link to a
 * token that is a compile-time constant.
 */
export function demoToken(seedKey: string): string {
  return createHash("sha256")
    .update(`${NAMESPACE}:token:${seedKey}`)
    .digest("base64url");
}
