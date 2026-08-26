// Integrator-owned. Verifies the deployment can actually reach Postgres —
// this is how we confirm the Supabase pooler hostname without a local client.
import { NextResponse } from "next/server";
import { getClient, hasDb } from "@/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET() {
  const started = Date.now();

  if (!hasDb()) {
    return NextResponse.json(
      { ok: false, database: "unconfigured", detail: "DATABASE_URL is not set" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const client = getClient();
    const rows = await client<{ tables: number }[]>`
      SELECT count(*)::int AS tables
      FROM pg_tables
      WHERE schemaname = 'preflight'
    `;
    return NextResponse.json(
      {
        ok: true,
        database: "connected",
        schema: "preflight",
        tables: rows[0]?.tables ?? 0,
        latencyMs: Date.now() - started,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    // Surface the failure class so a wrong pooler host is diagnosable,
    // without leaking the connection string.
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      {
        ok: false,
        database: "unreachable",
        errorClass: message.slice(0, 200),
        latencyMs: Date.now() - started,
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
