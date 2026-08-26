// src/lib/ops/dashboard.ts — everything the console overview needs, in one read.
import "server-only";

import { desc } from "drizzle-orm";

import type { HeadlineStatus } from "@/contracts/ruleset";
import { db } from "@/db/client";
import { scanJobs } from "@/db/schema";
import { listOrderCards, type OrderCard } from "@/lib/ops/orders";
import { listManualQueue, type ManualQueueEntry } from "@/lib/ops/manual";
import { listMonitors, regressions, type MonitorView } from "@/lib/ops/monitors";
import { getRevenueView, type RevenueView } from "@/lib/ops/revenue";

export interface RecentScan {
  readonly jobId: string;
  readonly host: string;
  readonly status: string;
  readonly score: number | null;
  readonly headlineStatus: HeadlineStatus | null;
  readonly source: string;
  readonly demo: boolean;
  readonly createdAtIso: string;
}

export interface DashboardView {
  readonly openOrders: readonly OrderCard[];
  readonly breaches: readonly OrderCard[];
  readonly atRisk: readonly OrderCard[];
  readonly deliveredCount: number;
  readonly recentScans: readonly RecentScan[];
  readonly revenue: RevenueView;
  readonly monitors: readonly MonitorView[];
  readonly monitorRegressions: readonly MonitorView[];
  readonly manualQueue: readonly ManualQueueEntry[];
  /** True when every figure on this screen comes from seeded rows. */
  readonly allDemo: boolean;
}

export async function getDashboard(now = new Date()): Promise<DashboardView> {
  const [cards, revenue, monitors, manualQueue, scanRows] = await Promise.all([
    listOrderCards(200, now),
    getRevenueView(1000, now),
    listMonitors(50),
    listManualQueue(6),
    db
      .select({
        id: scanJobs.id,
        host: scanJobs.host,
        status: scanJobs.status,
        score: scanJobs.scoreDisplayed,
        headlineStatus: scanJobs.headlineStatus,
        source: scanJobs.source,
        demo: scanJobs.demo,
        createdAt: scanJobs.createdAt,
      })
      .from(scanJobs)
      .orderBy(desc(scanJobs.createdAt))
      .limit(8),
  ]);

  const open = cards.filter(
    (card) => card.status !== "delivered" && card.status !== "cancelled",
  );

  return {
    openOrders: open,
    breaches: open.filter((card) => card.sla.breached),
    atRisk: open.filter((card) => !card.sla.breached && card.sla.tone === "warning"),
    deliveredCount: cards.filter((card) => card.status === "delivered").length,
    recentScans: scanRows.map((row) => ({
      jobId: row.id,
      host: row.host,
      status: row.status,
      score: row.score,
      headlineStatus: row.headlineStatus,
      source: row.source,
      demo: row.demo,
      createdAtIso: row.createdAt.toISOString(),
    })),
    revenue,
    monitors,
    monitorRegressions: regressions(monitors),
    manualQueue,
    allDemo:
      cards.length > 0 &&
      cards.every((card) => card.demo) &&
      scanRows.every((row) => row.demo),
  };
}
