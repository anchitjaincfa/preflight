// /console/revenue — derived entirely from the `orders` table.
import type { Metadata } from "next";

import {
  Alert,
  Card,
  CardBody,
  CardHeader,
  DemoDataBadge,
  Stat,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import { DataUnavailable } from "@/components/console/DataUnavailable";
import { PageHeader } from "@/components/console/PageHeader";
import { formatDuration, formatMoney } from "@/lib/ops/format";
import { getRevenueView, type RevenueView } from "@/lib/ops/revenue";
import { ORDER_STATUS_LABELS, SIMULATED_PAYMENT_NOTICE } from "@/lib/ops/vocabulary";
import type { OrderStatus } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Revenue" };

export default async function RevenuePage() {
  let view: RevenueView | null = null;
  try {
    view = await getRevenueView();
  } catch {
    view = null;
  }

  if (view === null) {
    return (
      <>
        <PageHeader title="Revenue" />
        <DataUnavailable what="revenue" />
      </>
    );
  }

  const allDemo = view.orderCount > 0 && view.demoCount === view.orderCount;

  return (
    <>
      <PageHeader
        title="Revenue"
        description="Every figure here is a sum over the orders table at the prices stored on those orders. Nothing is projected, annualised or estimated."
        demo={allDemo}
      />

      <Alert tone="warning" title="These are not collected payments">
        {SIMULATED_PAYMENT_NOTICE} {view.demoCount} of {view.orderCount} orders are marked as
        demo data.
      </Alert>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Booked" value={formatMoney(view.bookedCents)} hint="Non-cancelled orders" />
        <Stat label="Delivered" value={formatMoney(view.deliveredCents)} hint="Orders marked delivered" />
        <Stat label="In flight" value={formatMoney(view.pipelineCents)} hint="Booked but not delivered" />
        <Stat
          label="Monthly recurring"
          value={formatMoney(view.monthlyRecurringCents)}
          hint="Monthly-cadence packages only"
        />
        <Stat
          label="Cancelled"
          value={formatMoney(view.cancelledCents)}
          hint="Excluded from every figure above"
        />
      </section>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="SLA met" value={view.slaMet} hint="Delivered before the deadline" />
        <Stat
          label="SLA missed"
          value={view.slaMissed}
          valueClassName={view.slaMissed > 0 ? "text-blocker" : undefined}
          hint="Delivered after the deadline"
        />
        <Stat
          label="Open breaches"
          value={view.openBreaches}
          valueClassName={view.openBreaches > 0 ? "text-blocker" : undefined}
          hint="Past the deadline, still open"
        />
        <Stat
          label="Average time to deliver"
          value={view.averageDeliveryMs === null ? null : formatDuration(view.averageDeliveryMs)}
          hint="Order placed to delivered"
        />
      </section>

      <Card>
        <CardHeader
          title="By package"
          description="Unit prices come from the package definitions, not from this screen."
        />
        <CardBody flush>
          <Table caption="Revenue by package" captionHidden>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Package</TableHeaderCell>
                <TableHeaderCell numeric>List price</TableHeaderCell>
                <TableHeaderCell numeric>Orders</TableHeaderCell>
                <TableHeaderCell numeric>Delivered</TableHeaderCell>
                <TableHeaderCell numeric>Booked</TableHeaderCell>
                <TableHeaderCell numeric>Delivered value</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {view.byPackage.map((line) => (
                <TableRow key={line.packageId}>
                  <TableCell>
                    {line.name}
                    {line.cadence === "monthly" ? (
                      <span className="ml-1 text-xs text-ink-2">(monthly)</span>
                    ) : null}
                  </TableCell>
                  <TableCell numeric>{formatMoney(line.unitPriceCents)}</TableCell>
                  <TableCell numeric>{line.count}</TableCell>
                  <TableCell numeric>{line.deliveredCount}</TableCell>
                  <TableCell numeric>{formatMoney(line.bookedCents)}</TableCell>
                  <TableCell numeric>{formatMoney(line.deliveredCents)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardBody>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="By month" description="The last six months that have orders in them." />
          <CardBody flush>
            <Table caption="Revenue by month" captionHidden>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Month</TableHeaderCell>
                  <TableHeaderCell numeric>Orders</TableHeaderCell>
                  <TableHeaderCell numeric>Booked</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {view.byMonth.map((line) => (
                  <TableRow key={line.month}>
                    <TableCell>{line.month}</TableCell>
                    <TableCell numeric>{line.count}</TableCell>
                    <TableCell numeric>{formatMoney(line.bookedCents)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="By status" description="Where the order book currently sits." />
          <CardBody>
            <ul className="flex flex-col gap-2">
              {(Object.keys(view.byStatus) as OrderStatus[]).map((status) => (
                <li key={status} className="flex items-center justify-between gap-3">
                  <span className="text-sm text-ink-2">{ORDER_STATUS_LABELS[status]}</span>
                  <span className="text-sm font-semibold tabular-nums text-ink">
                    {view.byStatus[status]}
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>

      {allDemo ? <DemoDataBadge withNote size="md" /> : null}
    </>
  );
}
