// src/lib/scoring/canonical.ts — deterministic serialisation + hashing.
//
// There is exactly ONE canonical JSON serialiser in this codebase and it lives
// in the collection layer (`@/lib/collectors`), because that is what stabilises
// snapshot parts across serverless invocations. The ruleset hash re-uses it
// rather than defining a second one: two serialisers would mean two hashes, and
// two hashes mean scans that silently refuse to compare.
import { canonicalJson } from "@/lib/collectors";
import { createHash } from "node:crypto";

export { canonicalJson };

export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

export function sha256Bytes(input: string | Buffer): Buffer {
  return createHash("sha256").update(input).digest();
}

/** Byte length of a UTF-8 string — the unit every cap in `jobs.ts` is stated in. */
export function utf8Bytes(input: string): number {
  return Buffer.byteLength(input, "utf8");
}

/**
 * Round half away from zero to `digits` decimals. `Math.round` is round-half-up,
 * which is asymmetric for negatives; scores are non-negative but coverage
 * arithmetic runs through the same helper so it is written correctly once.
 */
export function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  const scaled = value * factor;
  const rounded = scaled < 0 ? -Math.round(-scaled) : Math.round(scaled);
  return rounded / factor;
}
