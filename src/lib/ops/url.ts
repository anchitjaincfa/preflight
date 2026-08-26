// src/lib/ops/url.ts — input validation for URLs the operator or a customer
// types in. This module NEVER performs I/O: it decides whether a string is even
// eligible to become a scan target. The SafeFetcher (agent A1) remains the only
// thing allowed to open a socket to a target (COMMANDMENT 12).

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata.goog",
]);

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export interface UrlRejection {
  readonly ok: false;
  readonly reason: string;
}
export interface UrlAcceptance {
  readonly ok: true;
  readonly url: string;
  readonly host: string;
}
export type UrlCheck = UrlAcceptance | UrlRejection;

function isPrivateIpv4(hostname: string): boolean {
  const match = IPV4.exec(hostname);
  if (match === null) return false;
  const parts = [match[1], match[2], match[3], match[4]].map((part) =>
    Number.parseInt(part ?? "", 10),
  );
  const [a, b] = parts;
  if (a === undefined || b === undefined) return true;
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

/**
 * Structural eligibility only. A `true` here is NOT a promise that the target
 * is safe to fetch — the fetcher re-validates, resolves DNS and pins the
 * address. This exists so an obviously invalid row never creates a scan job.
 */
export function checkTargetUrl(input: unknown): UrlCheck {
  if (typeof input !== "string") {
    return { ok: false, reason: "Not a string." };
  }
  const trimmed = input.trim();
  if (trimmed.length === 0) return { ok: false, reason: "Empty." };
  if (trimmed.length > 2048) return { ok: false, reason: "Longer than 2048 characters." };

  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, reason: "Not a URL." };
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return { ok: false, reason: `Scheme ${parsed.protocol} is not http or https.` };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, reason: "URL carries credentials." };
  }
  if (parsed.port !== "" && parsed.port !== "80" && parsed.port !== "443") {
    return { ok: false, reason: `Port ${parsed.port} is not allowed.` };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "") return { ok: false, reason: "No hostname." };
  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith(".localhost")) {
    return { ok: false, reason: "Loopback or metadata hostname." };
  }
  if (hostname.startsWith("[")) {
    return { ok: false, reason: "IPv6 literal targets are not accepted here." };
  }
  if (isPrivateIpv4(hostname)) {
    return { ok: false, reason: "Private, loopback or reserved IPv4 literal." };
  }
  if (!hostname.includes(".")) {
    return { ok: false, reason: "Hostname has no public suffix." };
  }

  parsed.hash = "";
  return { ok: true, url: parsed.toString(), host: parsed.host };
}

/** Deliberately permissive: we validate shape, we never verify deliverability. */
const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export function isEmailShaped(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && EMAIL.test(value.trim());
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Validate BEFORE querying: Postgres raises on a malformed uuid literal. */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function trimmedString(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > max) return null;
  return trimmed;
}
