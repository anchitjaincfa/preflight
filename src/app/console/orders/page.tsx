// /console/orders — the delivery board.
import type { Metadata } from "next";

import { Alert } from "@/components/ui";
import { DataUnavailable } from "@/components/console/DataUnavailable";
import { OrderBoard } from "@/components/console/OrderBoard";
import { PageHeader } from "@/components/console/PageHeader";
import { listOrderCards, type OrderCard } from "@/lib/ops/orders";
import { SIMULATED_PAYMENT_NOTICE } from "@/lib/ops/vocabulary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Orders" };

export default async function OrdersPage() {
  let cards: readonly OrderCard[] | null = null;
  try {
    cards = await listOrderCards();
  } catch {
    cards = null;
  }

  if (cards === null) {
    return (
      <>
        <PageHeader title="Orders" />
        <DataUnavailable what="the order board" />
      </>
    );
  }

  const breached = cards.filter(
    (card) => card.sla.breached && card.status !== "delivered" && card.status !== "cancelled",
  );

  return (
    <>
      <PageHeader
        title="Orders"
        description="Intake to delivery. The clock on each card is the package SLA: amber under twelve hours, red once the deadline has passed."
        demo={cards.length > 0 && cards.every((card) => card.demo)}
      />

      {breached.length > 0 ? (
        <Alert tone="blocker" title={`${breached.length} order${breached.length === 1 ? "" : "s"} past the SLA deadline`}>
          {breached.map((card) => card.siteHost).join(", ")}
        </Alert>
      ) : null}

      <Alert tone="neutral">{SIMULATED_PAYMENT_NOTICE}</Alert>

      <OrderBoard cards={cards} />
    </>
  );
}
