// src/contracts/env.ts — foundation-owned. The ONLY place env vars are declared.
// COMMANDMENT 5: agents must not invent environment variables. Request additions.
import "server-only";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function optional(name: string): string | null {
  return process.env[name] ?? null;
}

/** Server-only configuration. NEVER import this from a "use client" module. */
export const serverEnv = {
  get databaseUrl() {
    return required("DATABASE_URL");
  },
  get authSecret() {
    return required("AUTH_SECRET");
  },
  get tokenPepper() {
    return required("TOKEN_PEPPER");
  },
  get cronSecret() {
    return optional("CRON_SECRET");
  },
  get operatorEmail() {
    return optional("OPERATOR_EMAIL") ?? "operator@preflight.demo";
  },
  get psiApiKey() {
    return optional("PSI_API_KEY");
  },
  get aiGatewayKey() {
    return optional("AI_GATEWAY_API_KEY");
  },
  get scannerBuildSha() {
    return optional("VERCEL_GIT_COMMIT_SHA") ?? "dev";
  },
} as const;

/** Public configuration. Safe to reference from client components. */
export const publicEnv = {
  appUrl:
    process.env.NEXT_PUBLIC_APP_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "http://localhost:3000"),
} as const;

/** Capability probes — drive the OPTIONAL evidence mode. Never throw. */
export function hasDatabase(): boolean {
  return Boolean(process.env.DATABASE_URL);
}
export function hasPsi(): boolean {
  return Boolean(process.env.PSI_API_KEY);
}
export function hasLlm(): boolean {
  return Boolean(process.env.AI_GATEWAY_API_KEY);
}
