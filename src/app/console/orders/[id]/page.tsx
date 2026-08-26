// /console/orders/[id] — one order: SLA, timeline, checklist, delivery.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  Alert,
  Card,
  CardBody,
  CardHeader,
  DemoDataBadge,
  Stat,
} from "@/components/ui";
import { DataUnavailable } from "@/components/console/DataUnavailable";
import { OrderDetailPanel } from "@/components/console/OrderDetailPanel";
import { OrderStatusBadge } from "@/components/console/OrderStatusBadge";
import { OrderTimeline } from "@/components/console/OrderTimeline";
import { PageHeader } from "@/components/console/PageHeader";
import { SlaClock } from "@/components/console/SlaClock";
import { PACKAGES } from "@/contracts/api";
import { formatDateTime, formatMoney } from "@/lib/ops/format";
import { getOrderDetail, type OrderDetail } from "@/lib/ops/orders";
import { isUuid } from "@/lib/ops/url";
import { SIMULATED_PAYMENT_NOTICE } from "@/lib/ops/vocabulary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Order" };

export default async function OrderDetailPage(props: PageProps<"/console/orders/[id]">) {
  const { id } = await props.params;
  if (!isUuid(id)) notFound();

  let order: OrderDetail | null = null;
  let failed = false;
  try {
    order = await getOrderDetail(id);
  } catch {
    failed = true;
  }

  if (failed) {
    return (
      <>
        <PageHeader title="Order" />
        <DataUnavailable what="this order" />
      </>
    );
  }
  if (order === null) notFound();

  const pkg = PACKAGES[order.package];

  return (
    <>
      <PageHeader
        title={order.siteHost}
        description={
          <>
            {order.packageName} · {formatMoney(order.priceCents)} · ordered{" "}
            {formatDateTime(order.createdAtIso)} by {order.customerName} ({order.customerEmail})
          </>
        }
        demo={order.demo}
        actions={
          <>
            <OrderStatusBadge status={order.status} size="md" />
            <SlaClock initial={order.sla} size="md" />
          </>
        }
      />

      <Alert tone="neutral">{SIMULATED_PAYMENT_NOTICE}</Alert>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="SLA" value={order.sla.label} hint={order.sla.detail} size="sm" />
        <Stat
          label="Checklist"
          value={`${order.deliverablesDone}/${order.deliverablesTotal}`}
          hint="Items ticked"
          size="sm"
        />
        <Stat
          label="Delivered"
          value={order.deliveredAtIso === null ? "Not yet" : formatDateTime(order.deliveredAtIso)}
          size="sm"
        />
        <Stat
          label="Portal link"
          value={order.hasPortalLink ? "Issued" : "None"}
          hint="Stored hashed — it can be re-issued, never re-read"
          size="sm"
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <OrderDetailPanel order={order} />

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title="The brief" />
            <CardBody className="flex flex-col gap-3">
              <p className="font-mono text-xs break-all text-ink-2">{order.siteUrl}</p>
              <p className="text-sm text-ink">
                {order.notes ?? "The customer left no notes."}
              </p>
              <div>
                <p className="text-xs font-medium tracking-wide text-ink-2 uppercase">
                  What this package includes
                </p>
                <ul className="mt-1 list-disc pl-5 text-sm text-ink-2">
                  {pkg.includes.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </CardBody>
          </Card>

          {order.scan !== null ? (
            <Card>
              <CardHeader title="Baseline scan" />
              <CardBody className="flex flex-col gap-2">
                <p className="text-sm text-ink-2">
                  Status <span className="text-ink">{order.scan.status}</span> · score{" "}
                  <span className="font-semibold tabular-nums text-ink">
                    {order.scan.score ?? "—"}
                  </span>
                </p>
                <p className="text-xs text-ink-3">
                  Finished {formatDateTime(order.scan.finishedAtIso)}
                </p>
                <Link
                  href={`/console/manual/${order.scan.jobId}`}
                  className="text-sm font-medium text-brand-ink"
                >
                  Open the manual review checklist
                </Link>
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardHeader title="Timeline" description="Everything that happened to this order." />
            <CardBody>
              <OrderTimeline events={order.events} />
            </CardBody>
          </Card>

          {order.demo ? (
            <DemoDataBadge withNote />
          ) : null}
        </div>
      </div>
    </>
  );
}
