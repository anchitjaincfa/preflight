// src/lib/ops/session.ts — the operator console's only view of agent A6's auth.
// Password hashing, cookies and session storage all live in `@/lib/auth`; this
// module adds nothing but a display name for the audit trail.
import "server-only";

import { getOperatorSession, requireOperator } from "@/lib/auth";

export type OperatorSession = Awaited<ReturnType<typeof getOperatorSession>>;

/** Pages: redirects to the login screen when there is no session. */
export async function requireConsoleOperator() {
  return requireOperator();
}

/** Routes: never redirects — the caller returns a 401 envelope instead. */
export async function currentOperator(): Promise<OperatorSession> {
  return getOperatorSession();
}

const NAME_KEYS = ["email", "displayName", "name", "operatorEmail"] as const;

/**
 * Written defensively on purpose: `order_events.actor` is an audit string, and
 * it must not break if A6's session shape names its fields differently.
 */
export function actorFor(session: unknown): string {
  if (typeof session === "object" && session !== null) {
    const record = session as Record<string, unknown>;
    for (const key of NAME_KEYS) {
      const value = record[key];
      if (typeof value === "string" && value.trim().length > 0) {
        return value.trim().slice(0, 120);
      }
    }
  }
  return "operator";
}
