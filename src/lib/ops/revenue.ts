// src/lib/ops/revenue.ts — every figure on the revenue screen is derived from
// the `orders` table. Nothing here is invented, projected or annualised from a
// guess, and because payment is simulated the whole screen is labelled as such.
import "server-only";

import { desc } from "drizzle-orm";

import { PACKAGES, type PackageId } from "@/contracts/api";
import { db } from "@/db/client";
import { orders, type OrderStatus } from "@/db/schema";
import { computeSla } from "@/lib/ops/sla";

export interface PackageLine {
  readonly packageId: PackageId;
  readonly name: string;
  readonly unitPriceCents: number;
  readonly cadence: "once" | "monthly";
  readonly count: number;
  readonly deliveredCount: number;
  readonly bookedCents: number;
  readonly deliveredCents: number;
}

export interface MonthLine {
  readonly month: string;
  readonly count: number;
  readonly bookedCents: number;
}

export interface RevenueView {
  readonly orderCount: number;
  readonly demoCount: number;
  readonly bookedCents: number;
  readonly deliveredCents: number;
  readonly pipelineCents: number;
  readonly cancelledCents: number;
  /** Monthly packages only, counted once per non-cancelled subscription. */
  readonly monthlyRecurringCents: number;
  readonly byPackage: readonly PackageLine[];
  readonly byMonth: readonly MonthLine[];
  readonly byStatus: Readonly<Record<OrderStatus, number>>;
  readonly slaMet: number;
  readonly slaMissed: number;
  readonly openBreaches: number;
  readonly averageDeliveryMs: number | null;
}

function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export async function getRevenueView(
  limit = 1000,
  now = new Date(),
): Promise<RevenueView> {
  const rows = await db
    .select()
    .from(orders)
    .orderBy(desc(orders.createdAt))
    .limit(limit);

  const byStatus: Record<OrderStatus, number> = {
    intake: 0,
    queued: 0,
    in_progress: 0,
    qa: 0,
    delivered: 0,
    cancelled: 0,
  };

  const packageTotals = new Map<PackageId, {
    count: number;
    deliveredCount: number;
    bookedCents: number;
    deliveredCents: number;
  }>();
  const monthTotals = new Map<string, { count: number; bookedCents: number }>();

  let bookedCents = 0;
  let deliveredCents = 0;
  let pipelineCents = 0;
  let cancelledCents = 0;
  let monthlyRecurringCents = 0;
  let demoCount = 0;
  let slaMet = 0;
  let slaMissed = 0;
  let openBreaches = 0;
  let deliveryMsTotal = 0;
  let deliveryMsCount = 0;

  for (const row of rows) {
    byStatus[row.status] += 1;
    if (row.demo) demoCount += 1;

    const pkg = PACKAGES[row.package];
    const totals = packageTotals.get(row.package) ?? {
      count: 0,
      deliveredCount: 0,
      bookedCents: 0,
      deliveredCents: 0,
    };
    totals.count += 1;

    if (row.status === "cancelled") {
      cancelledCents += row.priceCents;
    } else {
      bookedCents += row.priceCents;
      totals.bookedCents += row.priceCents;
      if (pkg !== undefined && pkg.cadence === "monthly") {
        monthlyRecurringCents += row.priceCents;
      }
      if (row.status === "delivered") {
        deliveredCents += row.priceCents;
        totals.deliveredCents += row.priceCents;
        totals.deliveredCount += 1;
      } else {
        pipelineCents += row.priceCents;
      }

      const key = monthKey(row.createdAt);
      const month = monthTotals.get(key) ?? { count: 0, bookedCents: 0 };
      month.count += 1;
      month.bookedCents += row.priceCents;
      monthTotals.set(key, month);
    }
    packageTotals.set(row.package, totals);

    const sla = computeSla(row.slaDueAt, row.deliveredAt, now);
    if (row.status === "delivered") {
      if (sla.tone === "met") slaMet += 1;
      if (sla.tone === "missed") slaMissed += 1;
      if (row.deliveredAt !== null) {
        deliveryMsTotal += row.deliveredAt.getTime() - row.createdAt.getTime();
        deliveryMsCount += 1;
      }
    } else if (row.status !== "cancelled" && sla.tone === "breached") {
      openBreaches += 1;
    }
  }

  const byPackage: PackageLine[] = (Object.keys(PACKAGES) as PackageId[]).map(
    (packageId) => {
      const pkg = PACKAGES[packageId];
      const totals = packageTotals.get(packageId) ?? {
        count: 0,
        deliveredCount: 0,
        bookedCents: 0,
        deliveredCents: 0,
      };
      return {
        packageId,
        name: pkg.name,
        unitPriceCents: pkg.priceCents,
        cadence: pkg.cadence,
        count: totals.count,
        deliveredCount: totals.deliveredCount,
        bookedCents: totals.bookedCents,
        deliveredCents: totals.deliveredCents,
      };
    },
  );

  const byMonth: MonthLine[] = [...monthTotals.entries()]
    .map(([month, totals]) => ({ month, count: totals.count, bookedCents: totals.bookedCents }))
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-6);

  return {
    orderCount: rows.length,
    demoCount,
    bookedCents,
    deliveredCents,
    pipelineCents,
    cancelledCents,
    monthlyRecurringCents,
    byPackage,
    byMonth,
    byStatus,
    slaMet,
    slaMissed,
    openBreaches,
    averageDeliveryMs:
      deliveryMsCount === 0 ? null : Math.round(deliveryMsTotal / deliveryMsCount),
  };
}
