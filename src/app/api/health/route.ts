// Integrator-owned readiness probe. Reports each subsystem independently so a
// failure is attributable instead of collapsing into one opaque 500.
import { NextResponse } from "next/server";
import { getClient, hasDb } from "@/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

type Probe = { ok: boolean; detail: string };

async function probeDatabase(): Promise<Probe> {
  if (!hasDb()) return { ok: false, detail: "DATABASE_URL is not set" };
  try {
    const client = getClient();
    const rows = await client<{ tables: number }[]>`
      SELECT count(*)::int AS tables FROM pg_tables WHERE schemaname = 'preflight'
    `;
    return { ok: true, detail: `connected; ${rows[0]?.tables ?? 0} tables` };
  } catch (error) {
    return { ok: false, detail: String(error).slice(0, 300) };
  }
}

async function probeTransaction(): Promise<Probe> {
  // Supавisor pools per TRANSACTION. postgres.js reserves a connection for
  // begin(); if that combination misbehaves, job creation fails while every
  // single-statement query still works — worth probing separately.
  if (!hasDb()) return { ok: false, detail: "no database" };
  try {
    const client = getClient();
    await client.begin(async (tx) => {
      await tx`SELECT 1`;
    });
    return { ok: true, detail: "begin/commit works through the pooler" };
  } catch (error) {
    return { ok: false, detail: String(error).slice(0, 300) };
  }
}

async function probeRegistry(): Promise<Probe> {
  // The registry validates itself at module load and THROWS on a duplicate id
  // or a mis-weighted check. An import-time throw here would surface as an
  // opaque INTERNAL on every scan route.
  try {
    const mod = await import("@/lib/checks/registry");
    return { ok: true, detail: `${mod.CHECK_COUNT} checks registered` };
  } catch (error) {
    return { ok: false, detail: String(error).slice(0, 400) };
  }
}

export async function GET() {
  const started = Date.now();
  const [database, transaction, registry] = await Promise.all([
    probeDatabase(),
    probeTransaction(),
    probeRegistry(),
  ]);

  const ok = database.ok && transaction.ok && registry.ok;
  return NextResponse.json(
    { ok, database, transaction, registry, latencyMs: Date.now() - started },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
