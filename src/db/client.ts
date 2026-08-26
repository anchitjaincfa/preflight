// src/db/client.ts — the single Postgres client for the whole app.
//
// POOLER CONSTRAINTS. On Vercel this connects through the Supabase
// transaction-mode pooler (Supavisor, port 6543). A connection is handed back
// to the pool at the end of every statement/transaction, so nothing may rely on
// connection identity or session state:
//
//   * NO prepared statements  -> `prepare: false` is mandatory, not an option.
//   * NO session-level `SET`  -> use `SET LOCAL` inside a transaction instead.
//   * NO advisory locks       -> leases use the `scan_steps.fence` column.
//   * NO LISTEN / NOTIFY      -> the job runner polls.
//   * NO temporary tables, no cursors held open across statements.
//   * NO transaction held across network I/O (COMMANDMENT 15). Collect first,
//     then persist in one short transaction.
//
// The pool is deliberately `max: 1` with a short lifetime: serverless
// invocations are single-threaded and connection slots are the scarce resource.

import "server-only";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { apiError, type ApiError } from "@/contracts/api";
import { hasDatabase, serverEnv } from "@/contracts/env";
import * as schema from "@/db/schema";

export { schema };

function createClient(url: string) {
  return postgres(url, {
    // MANDATORY on a transaction pooler — prepared statements are per-session
    // and the pooler will hand the next statement to a different backend.
    prepare: false,
    ssl: "require",
    max: 1,
    idle_timeout: 20,
    connect_timeout: 10,
    max_lifetime: 60 * 30,
    onnotice: () => {},
  });
}

function createDb(client: RawSql) {
  return drizzle(client, { schema });
}

/** The raw postgres.js tag type, derived from the factory so it cannot drift. */
export type RawSql = ReturnType<typeof createClient>;
/** The Drizzle handle type, schema-aware so relational queries are typed. */
export type PreflightDb = ReturnType<typeof createDb>;

/**
 * Thrown by `getDb()` / `getClient()` when DATABASE_URL is absent. Routes catch
 * this and return `error.payload` with HTTP 503 rather than crashing, so a
 * deployment without a database degrades instead of 500-ing.
 */
export class DatabaseUnavailableError extends Error {
  readonly code = "DATABASE_UNAVAILABLE" as const;
  readonly status = 503 as const;
  readonly payload: ApiError;

  constructor(message = "The database is not configured for this deployment.") {
    super(message);
    this.name = "DatabaseUnavailableError";
    this.payload = apiError("DATABASE_UNAVAILABLE", message);
  }
}

export function isDatabaseUnavailable(error: unknown): error is DatabaseUnavailableError {
  return error instanceof DatabaseUnavailableError;
}

/** True when a database is configured. Never throws — safe in any code path. */
export function hasDb(): boolean {
  return hasDatabase();
}

// Module-scope singleton. Cached on globalThis so Next.js dev HMR reuses the
// same pool instead of leaking a connection on every reload.
interface DbGlobal {
  __preflightSql?: RawSql;
  __preflightDb?: PreflightDb;
}
const globalForDb = globalThis as unknown as DbGlobal;

/** The raw postgres.js tag. Needed for the atomic step-lease statement. */
export function getClient(): RawSql {
  if (!hasDatabase()) throw new DatabaseUnavailableError();
  const cached = globalForDb.__preflightSql;
  if (cached !== undefined) return cached;
  const created = createClient(serverEnv.databaseUrl);
  globalForDb.__preflightSql = created;
  return created;
}

/** The Drizzle handle. Throws `DatabaseUnavailableError` when unconfigured. */
export function getDb(): PreflightDb {
  if (!hasDatabase()) throw new DatabaseUnavailableError();
  const cached = globalForDb.__preflightDb;
  if (cached !== undefined) return cached;
  const created = createDb(getClient());
  globalForDb.__preflightDb = created;
  return created;
}

function forward<T extends object>(resolve: () => T) {
  return (property: string | symbol): unknown => {
    const target = resolve() as unknown as Record<string | symbol, unknown>;
    const value = target[property];
    return typeof value === "function" ? value.bind(target) : value;
  };
}

/**
 * `db` is a lazy view over `getDb()`. Importing this module must never open a
 * connection or read env at module-evaluation time — a build-time import in a
 * deployment without DATABASE_URL would otherwise blow up the whole build.
 */
export const db: PreflightDb = new Proxy({} as PreflightDb, {
  get: (_target, property) => forward(getDb)(property),
  has: (_target, property) => property in (getDb() as object),
});

/**
 * `sql` is the raw postgres.js template tag, lazily resolved the same way.
 * Use it only where Drizzle cannot express the statement — e.g. the atomic
 * `UPDATE ... WHERE ... RETURNING` step lease in the job runner.
 */
export const sql: RawSql = new Proxy(
  ((): undefined => undefined) as unknown as RawSql,
  {
    apply: (_target, _thisArg, argumentsList: unknown[]) =>
      Reflect.apply(
        getClient() as unknown as (...args: unknown[]) => unknown,
        undefined,
        argumentsList,
      ),
    get: (_target, property) => forward(getClient)(property),
  },
);
