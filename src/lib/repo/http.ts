// src/lib/repo/http.ts — the one way a route handler answers.
//
// COMMANDMENT 17: never throw a bare 500. Every route body runs inside
// `routeHandler`, which converts a missing database, an auth failure, a
// validation failure and an unexpected throw into the `ApiError` envelope from
// `@/contracts/api`.
import "server-only";

import { NextResponse } from "next/server";

import { apiError, type ApiError, type ApiErrorCode } from "@/contracts/api";
import { isDatabaseUnavailable } from "@/db/client";
import { isAuthError } from "@/lib/auth";

/** Reports and any token-bearing payload must never be cached by a proxy. */
export const PRIVATE_CACHE_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "private, no-store",
};

export const NO_STORE_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
};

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

/** A failure a route raises on purpose. Carries its own envelope. */
export class RouteError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly payload: ApiError;
  readonly headers: Readonly<Record<string, string>>;

  constructor(
    code: ApiErrorCode,
    message: string,
    options?: { readonly detail?: string; readonly headers?: Readonly<Record<string, string>> },
  ) {
    super(message);
    this.name = "RouteError";
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.payload =
      options?.detail === undefined ? apiError(code, message) : apiError(code, message, options.detail);
    this.headers = options?.headers ?? {};
  }
}

export function badRequest(message: string, detail?: string): RouteError {
  return detail === undefined
    ? new RouteError("BAD_REQUEST", message)
    : new RouteError("BAD_REQUEST", message, { detail });
}

export function notFound(message = "Not found."): RouteError {
  return new RouteError("NOT_FOUND", message);
}

export function conflict(message: string): RouteError {
  return new RouteError("CONFLICT", message);
}

export function invalidUrl(message: string, detail?: string): RouteError {
  return detail === undefined
    ? new RouteError("INVALID_URL", message)
    : new RouteError("INVALID_URL", message, { detail });
}

export function targetNotAllowed(message: string): RouteError {
  return new RouteError("TARGET_NOT_ALLOWED", message);
}

export function tooManyRequests(message: string, retryAfterSeconds: number): RouteError {
  return new RouteError("RATE_LIMITED", message, {
    headers: { "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))) },
  });
}

export function jsonResponse<T>(
  body: T,
  init?: { readonly status?: number; readonly headers?: Readonly<Record<string, string>> },
): NextResponse {
  return NextResponse.json(body, {
    status: init?.status ?? 200,
    headers: { ...NO_STORE_HEADERS, ...(init?.headers ?? {}) },
  });
}

export function errorResponse(
  code: ApiErrorCode,
  message: string,
  detail?: string,
): NextResponse {
  const payload = detail === undefined ? apiError(code, message) : apiError(code, message, detail);
  return NextResponse.json(payload, {
    status: STATUS_BY_CODE[code],
    headers: NO_STORE_HEADERS,
  });
}

/**
 * Convert anything thrown inside a route into the contracted envelope. The
 * generic INTERNAL branch never echoes the thrown message: an exception string
 * is the classic way a connection string ends up in a browser.
 */
export function toErrorResponse(error: unknown): NextResponse {
  if (error instanceof RouteError) {
    return NextResponse.json(error.payload, {
      status: error.status,
      headers: { ...NO_STORE_HEADERS, ...error.headers },
    });
  }
  if (isAuthError(error)) {
    return NextResponse.json(error.payload, { status: error.status, headers: NO_STORE_HEADERS });
  }
  if (isDatabaseUnavailable(error)) {
    return NextResponse.json(error.payload, { status: error.status, headers: NO_STORE_HEADERS });
  }
  // `redirect()` and `notFound()` from next/navigation signal by throwing.
  // Re-throw so the framework can do its job.
  if (isFrameworkSignal(error)) throw error;
  return errorResponse("INTERNAL", "Something went wrong handling that request.");
}

function isFrameworkSignal(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const digest = (error as { digest?: unknown }).digest;
  return typeof digest === "string" && digest.startsWith("NEXT_");
}

/** Wrap a route body. Nothing escapes as an unhandled throw. */
export async function routeHandler(
  body: () => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    return await body();
  } catch (error) {
    return toErrorResponse(error);
  }
}

/**
 * The caller's IP as the platform reports it. `x-forwarded-for` is only
 * trustworthy because Vercel rewrites it at the edge; the left-most entry is
 * the client. Falls back to a constant so a rate-limit bucket always exists.
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded !== null) {
    const first = forwarded.split(",")[0]?.trim();
    if (first !== undefined && first.length > 0) return first.slice(0, 64);
  }
  const real = request.headers.get("x-real-ip");
  if (real !== null && real.length > 0) return real.slice(0, 64);
  return "unknown";
}

/** Parse a JSON body defensively. An unparsable body is a 400, not a 500. */
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    throw badRequest("Could not read the request body.");
  }
  if (text.length === 0) return {};
  if (text.length > 64 * 1024) throw badRequest("Request body is too large.");
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw badRequest("Request body must be a JSON object.");
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof RouteError) throw error;
    throw badRequest("Request body is not valid JSON.");
  }
}
