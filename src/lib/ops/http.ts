// src/lib/ops/http.ts — the response contract for every route this agent owns.
// COMMANDMENT 17: never throw a bare 500. Every failure leaves here as the
// foundation `ApiError` envelope with a matching status code.
import "server-only";

import { NextResponse } from "next/server";

import { apiError, type ApiErrorCode } from "@/contracts/api";
import { publicEnv } from "@/contracts/env";
import { isDatabaseUnavailable } from "@/db/client";

/** Console, portal and order responses must never be cached by a shared cache. */
export const PRIVATE_NO_STORE = "private, no-store";

const STATUS_BY_CODE: Readonly<Record<ApiErrorCode, number>> = {
  BAD_REQUEST: 400,
  INVALID_URL: 400,
  TARGET_NOT_ALLOWED: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  RATE_LIMITED: 429,
  CONFLICT: 409,
  DATABASE_UNAVAILABLE: 503,
  INTERNAL: 500,
};

function baseHeaders(): Headers {
  const headers = new Headers();
  headers.set("Cache-Control", PRIVATE_NO_STORE);
  headers.set("X-Robots-Tag", "noindex, nofollow");
  return headers;
}

export function jsonOk<T>(body: T, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: baseHeaders() });
}

export function jsonError(
  code: ApiErrorCode,
  message: string,
  detail?: string,
): NextResponse {
  return NextResponse.json(apiError(code, message, detail), {
    status: STATUS_BY_CODE[code],
    headers: baseHeaders(),
  });
}

/**
 * The single catch-all. A database outage degrades to 503 with the envelope the
 * foundation client already built; anything else becomes a generic INTERNAL so
 * a driver message never leaks to a caller.
 */
export function jsonFailure(error: unknown): NextResponse {
  if (isDatabaseUnavailable(error)) {
    return NextResponse.json(error.payload, {
      status: error.status,
      headers: baseHeaders(),
    });
  }
  console.error("[ops] unhandled route error", error);
  return jsonError(
    "INTERNAL",
    "Something went wrong handling that request. Nothing was changed.",
  );
}

/** Parse a JSON body into a plain object, or null when it is not one. */
export async function readJsonObject(
  request: Request,
): Promise<Record<string, unknown> | null> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) return null;
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  return parsed as Record<string, unknown>;
}

function hostOfOrigin(value: string | null): string | null {
  if (value === null || value === "null") return null;
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * CSRF guard for every mutation. A browser always sends `Origin` on a
 * cross-site POST, so requiring it to match our own host is enough; a request
 * with no usable Origin is refused rather than trusted.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = hostOfOrigin(request.headers.get("origin"));
  if (origin === null) return false;
  const candidates = new Set<string>();
  const host = request.headers.get("host");
  if (host !== null) candidates.add(host.toLowerCase());
  const configured = hostOfOrigin(publicEnv.appUrl);
  if (configured !== null) candidates.add(configured);
  return candidates.has(origin);
}

export function originFailure(): NextResponse {
  return jsonError(
    "FORBIDDEN",
    "This request did not come from the Preflight app.",
    "Mutations require a same-origin Origin header.",
  );
}

export function unauthorized(): NextResponse {
  return jsonError("UNAUTHORIZED", "Sign in to the operator console first.");
}
