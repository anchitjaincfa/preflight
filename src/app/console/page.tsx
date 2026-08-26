// /console — the operator's first screen. Seeded data means this is never blank
// on a fresh install; every figure states where it came from.
import type { Metadata } from "next";
import Link from "next/link";
import {
  ClipboardList,
  Gauge,
  Radar,
  ScanLine,
  TrendingDown,
  TriangleAlert,
} from "lucide-react";

import {
  Alert,
  Badge,
  Card,
  CardBody,
  CardHeader,
  DemoDataBadge,
  EmptyState,
  Stat,
} from "@/components/ui";
import { DataUnavailable } from "@/components/console/DataUnavailable";
import { OrderStatusBadge } from "@/components/console/OrderStatusBadge";
import { PageHeader } from "@/components/console/PageHeader";
import { SlaClock } from "@/components/console/SlaClock";
import { getDashboard, type DashboardView } from "@/lib/ops/dashboard";
import { formatDateTime, formatMoney } from "@/lib/ops/format";
import { SIMULATED_PAYMENT_NOTICE } from "@/lib/ops/vocabulary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Overview" };

export default async function ConsoleOverviewPage() {
  let view: DashboardView | null = null;
  try {
    view = await getDashboard();
  } catch {
    view = null;
  }

  if (view === null) {
    return (
      <>
        <PageHeader title="Overview" />
        <DataUnavailable what="orders, scans, monitors and revenue" />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Overview"
        description="Open work, the SLA clock, what the scanner has been doing and what it has booked."
        demo={view.allDemo}
      />

      <Alert tone="neutral" title="About the money on this screen">
        {SIMULATED_PAYMENT_NOTICE}
      </Alert>

      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat
          label="Open orders"
          value={view.openOrders.length}
          icon={ClipboardList}
          hint="Not delivered and not cancelled"
        />
        <Stat
          label="SLA breached"
          value={view.breaches.length}
          icon={TriangleAlert}
          valueClassName={view.breaches.length > 0 ? "text-blocker" : undefined}
          hint="Deadline passed, still open"
        />
        <Stat
          label="Under 12h left"
          value={view.atRisk.length}
          valueClassName={view.atRisk.length > 0 ? "text-warning" : undefined}
          hint="Inside the amber window"
        />
        <Stat
          label="Booked"
          value={formatMoney(view.revenue.bookedCents)}
          hint="Sum of non-cancelled order prices"
        />
        <Stat
          label="Monitor regressions"
          value={view.monitorRegressions.length}
          icon={TrendingDown}
          valueClassName={view.monitorRegressions.length > 0 ? "text-blocker" : undefined}
          hint="Negative comparable delta"
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            icon={TriangleAlert}
            title="Needs attention"
            description="Breached first, then everything inside twelve hours of its deadline."
            actions={
              <Link href="/console/orders" className="text-sm font-medium text-brand-ink">
                All orders
              </Link>
            }
          />
          <CardBody>
            {view.breaches.length === 0 && view.atRisk.length === 0 ? (
              <EmptyState
                size="sm"
                title="Nothing is late"
                description="Every open order is more than twelve hours from its deadline."
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {[...view.breaches, ...view.atRisk].map((card) => (
                  <li key={card.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex min-w-0 flex-col">
                      <Link
                        href={`/console/orders/${card.id}`}
                        className="text-sm font-medium text-ink hover:text-brand-ink"
                      >
                        {card.siteHost}
                      </Link>
                      <span className="text-xs text-ink-2">
                        {card.packageName} · {card.customerName}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <OrderStatusBadge status={card.status} />
                      <SlaClock initial={card.sla} />
                      {card.demo ? <DemoDataBadge /> : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            icon={ScanLine}
            title="Recent scans"
            description="The last eight jobs the scanner picked up, whoever started them."
          />
          <CardBody>
            {view.recentScans.length === 0 ? (
              <EmptyState size="sm" title="No scans yet" />
            ) : (
              <ul className="flex flex-col gap-2.5">
                {view.recentScans.map((scan) => (
                  <li key={scan.jobId} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-sm font-medium text-ink">{scan.host}</span>
                      <span className="text-xs text-ink-2">
                        {scan.source} · {formatDateTime(scan.createdAtIso)}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      {scan.headlineStatus === null ? (
                        <Badge tone="unknown" size="sm" icon={null}>
                          {scan.status}
                        </Badge>
                      ) : (
                        <Badge headlineStatus={scan.headlineStatus} size="sm" />
                      )}
                      <span className="text-sm font-semibold tabular-nums text-ink">
                        {scan.score ?? "—"}
                      </span>
                      {scan.demo ? <DemoDataBadge /> : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            icon={Gauge}
            title="Monitor regressions"
            description="Only shown where the two scans are genuinely comparable."
            actions={
              <Link href="/console/monitors" className="text-sm font-medium text-brand-ink">
                Monitors
              </Link>
            }
          />
          <CardBody>
            {view.monitorRegressions.length === 0 ? (
              <EmptyState
                size="sm"
                title="No regressions"
                description={
                  view.monitors.length === 0
                    ? "No monitors exist yet."
                    : "No monitor has a negative delta against a comparable previous scan."
                }
              />
            ) : (
              <ul className="flex flex-col gap-2.5">
                {view.monitorRegressions.map((monitor) => (
                  <li key={monitor.id} className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 flex-col">
                      <span className="text-sm font-medium text-ink">{monitor.label}</span>
                      <span className="truncate font-mono text-xs text-ink-2">{monitor.url}</span>
                    </span>
                    <Badge tone="blocker" size="sm" icon={null}>
                      {monitor.latestDelta}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            icon={Radar}
            title="Manual review queue"
            description="Scans with browser checks a human still has to do."
          />
          <CardBody>
            {view.manualQueue.length === 0 ? (
              <EmptyState size="sm" title="Nothing waiting on a human" />
            ) : (
              <ul className="flex flex-col gap-2.5">
                {view.manualQueue.map((entry) => (
                  <li key={entry.jobId} className="flex items-center justify-between gap-2">
                    <Link
                      href={`/console/manual/${entry.jobId}`}
                      className="truncate text-sm font-medium text-ink hover:text-brand-ink"
                    >
                      {entry.host}
                    </Link>
                    <span className="text-xs tabular-nums text-ink-2">
                      {entry.outstanding} of {entry.total} outstanding
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}
