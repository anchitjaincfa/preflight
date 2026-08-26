// src/lib/auth/origin.ts — CSRF defence for cookie-authenticated mutations.
//
// Browsers always send `Origin` on a cross-site POST, so an Origin that is
// present and foreign is a forgery and gets refused. An absent Origin is a
// non-browser client (curl, a server, our own cron) which cannot be riding a
// victim's cookie, so it is allowed through to whatever auth the route uses.
import "server-only";

import { publicEnv } from "@/contracts/env";
import { badOrigin } from "./errors";

function hostOf(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value.length === 0) return null;
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/** Every host we consider "us" for this deployment. */
export function allowedOrigins(request: Request): readonly string[] {
  const hosts = new Set<string>();
  const appHost = hostOf(publicEnv.appUrl);
  if (appHost !== null) hosts.add(appHost);

  // The host the request actually arrived on — preview deployments and custom
  // domains are legitimately not the configured app URL.
  const forwarded = request.headers.get("x-forwarded-host");
  const host = forwarded ?? request.headers.get("host");
  if (host !== null && host.length > 0) hosts.add(host.toLowerCase());

  for (const name of ["VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"]) {
    const value = process.env[name];
    if (value !== undefined && value.length > 0) hosts.add(value.toLowerCase());
  }
  return [...hosts];
}

export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  // No Origin header: not a browser cross-site POST. Nothing to forge with.
  if (origin === null || origin.length === 0) return true;
  if (origin === "null") return false;
  const originHost = hostOf(origin);
  if (originHost === null) return false;
  return allowedOrigins(request).includes(originHost);
}

/** Throws an `AuthError` (403) when the Origin header names another site. */
export function assertSameOrigin(request: Request): void {
  if (!isSameOrigin(request)) throw badOrigin();
}
