"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ExternalLink, PackageOpen } from "lucide-react";

import {
  Alert,
  Badge,
  Card,
  CardBody,
  CardHeader,
  DemoDataBadge,
  EmptyState,
  cn,
} from "@/components/ui";
import { callApi } from "@/components/console/client";
import { SlaClock } from "@/components/console/SlaClock";
import { formatMoney } from "@/lib/ops/format";
import type { OrderCard } from "@/lib/ops/orders";
import {
  ORDER_LANES,
  ORDER_STATUS_DESCRIPTIONS,
  ORDER_STATUS_LABELS,
  allowedTransitions,
} from "@/lib/ops/vocabulary";
import type { OrderStatus } from "@/db/schema";

/** The forward move from a lane, when there is exactly one obvious one. */
function nextLane(status: OrderStatus): OrderStatus | null {
  const index = ORDER_LANES.indexOf(status);
  if (index < 0 || index >= ORDER_LANES.length - 1) return null;
  const candidate = ORDER_LANES[index + 1];
  if (candidate === undefined) return null;
  return allowedTransitions(status).includes(candidate) ? candidate : null;
}

export interface OrderBoardProps {
  readonly cards: readonly OrderCard[];
}

export function OrderBoard({ cards }: OrderBoardProps) {
  const router = useRouter();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<{ tone: "pass" | "blocker"; text: string } | null>(
    null,
  );

  const advance = React.useCallback(
    async (card: OrderCard, to: OrderStatus) => {
      setBusyId(card.id);
      setMessage(null);
      const result = await callApi<{ message: string }>(
        `/api/orders/${card.id}/event`,
        { method: "POST", body: { action: "transition", to } },
      );
      setBusyId(null);
      if (result.ok) {
        setMessage({
          tone: "pass",
          text: result.data?.message ?? `Moved to ${ORDER_STATUS_LABELS[to]}.`,
        });
        router.refresh();
      } else {
        setMessage({ tone: "blocker", text: result.error ?? "That move was refused." });
      }
    },
    [router],
  );

  if (cards.length === 0) {
    return (
      <EmptyState
        icon={PackageOpen}
        title="No orders yet"
        description="Orders placed through the public order form land here. Run the seed script to populate the board with example orders."
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {message !== null ? (
        <Alert tone={message.tone} live>
          {message.text}
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3 xl:grid-cols-5">
        {ORDER_LANES.map((lane) => {
          const laneCards = cards.filter((card) => card.status === lane);
          return (
            <section key={lane} aria-label={ORDER_STATUS_LABELS[lane]} className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between gap-2 border-b border-line pb-2">
                <h3 className="text-sm font-semibold text-ink">
                  {ORDER_STATUS_LABELS[lane]}
                </h3>
                <span className="text-xs tabular-nums text-ink-2">{laneCards.length}</span>
              </div>
              <p className="text-xs text-ink-2">{ORDER_STATUS_DESCRIPTIONS[lane]}</p>

              {laneCards.length === 0 ? (
                <p className="rounded-card border border-dashed border-line px-3 py-6 text-center text-xs text-ink-3">
                  Nothing in this lane
                </p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {laneCards.map((card) => {
                    const to = nextLane(card.status);
                    return (
                      <li key={card.id}>
                        <Card tone="raised" className="overflow-hidden">
                          <CardHeader
                            as="h4"
                            title={
                              <Link
                                href={`/console/orders/${card.id}`}
                                className="text-sm font-semibold text-ink hover:text-brand-ink"
                              >
                                {card.siteHost}
                              </Link>
                            }
                            description={
                              <span className="text-xs text-ink-2">
                                {card.packageName} · {formatMoney(card.priceCents)}
                              </span>
                            }
                          />
                          <CardBody className="flex flex-col gap-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <SlaClock initial={card.sla} />
                              {card.demo ? <DemoDataBadge /> : null}
                            </div>
                            <p className="text-xs text-ink-2">
                              {card.customerName} · {card.customerEmail}
                            </p>
                            <p className="text-xs tabular-nums text-ink-2">
                              Checklist {card.deliverablesDone}/{card.deliverablesTotal}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {to === null ? (
                                <Link
                                  href={`/console/orders/${card.id}`}
                                  className={cn(
                                    "inline-flex h-8 items-center gap-1.5 rounded-control border border-line px-3 text-xs font-medium text-ink-2",
                                    "hover:bg-surface-3 hover:text-ink",
                                  )}
                                >
                                  Open to deliver
                                  <ExternalLink size={12} aria-hidden="true" />
                                </Link>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busyId === card.id}
                                  onClick={() => {
                                    void advance(card, to);
                                  }}
                                  className={cn(
                                    "inline-flex h-8 items-center gap-1.5 rounded-control border border-line px-3 text-xs font-medium text-ink-2",
                                    "hover:bg-surface-3 hover:text-ink disabled:cursor-not-allowed disabled:opacity-60",
                                  )}
                                >
                                  {busyId === card.id
                                    ? "Moving…"
                                    : `Move to ${ORDER_STATUS_LABELS[to]}`}
                                  <ArrowRight size={12} aria-hidden="true" />
                                </button>
                              )}
                              {card.sla.breached ? (
                                <Badge severity="blocker" size="sm">
                                  SLA breached
                                </Badge>
                              ) : null}
                            </div>
                          </CardBody>
                        </Card>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
