// src/lib/auth/errors.ts — typed auth failures.
//
// Every one of these carries the ApiError envelope the route will return, so a
// route handler never has to invent a status code or a message, and an
// unhandled throw can never become a bare 500.
import { apiError, type ApiError, type ApiErrorCode } from "@/contracts/api";

export class AuthError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly payload: ApiError;

  constructor(code: ApiErrorCode, status: number, message: string) {
    super(message);
    this.name = "AuthError";
    this.code = code;
    this.status = status;
    this.payload = apiError(code, message);
  }
}

/** Deliberately generic: never reveals whether the subject exists. */
export function unauthorized(message = "Authentication required."): AuthError {
  return new AuthError("UNAUTHORIZED", 401, message);
}

export function forbidden(message = "You do not have access to this resource."): AuthError {
  return new AuthError("FORBIDDEN", 403, message);
}

export function rateLimited(message = "Too many attempts. Try again shortly."): AuthError {
  return new AuthError("RATE_LIMITED", 429, message);
}

export function badOrigin(message = "Request origin is not allowed."): AuthError {
  return new AuthError("FORBIDDEN", 403, message);
}

export function isAuthError(error: unknown): error is AuthError {
  return error instanceof AuthError;
}
