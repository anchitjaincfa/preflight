// src/lib/repo/url.ts — accepting a scan target.
//
// This is admission control, not SSRF defence. The real fail-closed decision
// (DNS resolution, address classification, redirect revalidation, address
// pinning) belongs to the SafeFetcher and happens again at fetch time for every
// hop. What happens here is only: is this a thing we are willing to enqueue?
import "server-only";

import { ALLOWED_PORTS } from "@/contracts/fetcher";
import { computeSelfHostnames, normalizeTarget } from "@/lib/fetcher";
import { invalidUrl, targetNotAllowed } from "./http";

export interface AcceptedTarget {
  readonly requestedUrl: string;
  readonly normalizedUrl: string;
  readonly host: string;
}

const MAX_URL_CHARS = 2048;

/**
 * Normalise and admit a user-supplied target. Throws a `RouteError` carrying
 * INVALID_URL (it is not a web address) or TARGET_NOT_ALLOWED (it is, but we
 * will not scan it) so the caller never has to map reasons to status codes.
 */
export function acceptTarget(raw: unknown): AcceptedTarget {
  if (typeof raw !== "string") throw invalidUrl("A site address is required.");
  const trimmed = raw.trim();
  if (trimmed.length === 0) throw invalidUrl("A site address is required.");
  if (trimmed.length > MAX_URL_CHARS) throw invalidUrl("That address is too long.");

  const result = normalizeTarget(trimmed, {
    allowedPorts: ALLOWED_PORTS,
    selfHostnames: computeSelfHostnames(process.env),
    assumeHttps: true,
  });

  if (!result.ok) {
    // `SELF_TARGET` and the address-shaped refusals are "we won't scan that",
    // everything else is "that is not a usable address".
    const notAllowed =
      result.reason === "SELF_TARGET" ||
      result.reason === "HOST_NOT_ALLOWED" ||
      result.reason === "PRIVATE_ADDRESS" ||
      result.reason === "SPECIAL_PURPOSE_ADDRESS";
    throw notAllowed ? targetNotAllowed(result.message) : invalidUrl(result.message);
  }

  return {
    requestedUrl: trimmed,
    normalizedUrl: result.target.url,
    host: result.target.hostname,
  };
}
