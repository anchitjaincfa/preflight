// /portal/[portalToken] — the customer's view of their order.
//
// Token auth only. The token's shape is checked before any hashing or database
// work, it is compared as an HMAC digest in constant time, and anything that
// does not resolve is a plain 404 — never "invalid token", which would confirm
// that the order exists.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CircleCheck, Circle, ExternalLink, Info } from "lucide-react";

import {
  Alert,
  Card,
  CardBody,
  CardHeader,
  DemoDataBadge,
  Stat,
} from "@/components/ui";
import { OrderStatusBadge } from "@/components/console/OrderStatusBadge";
import { OrderTimeline } from "@/components/console/OrderTimeline";
import { SlaClock } from "@/components/console/SlaClock";
import { formatDateTime, formatMoney } from "@/lib/ops/format";
import { resolvePortal, type PortalView } from "@/lib/ops/orders";
import {
  ORDER_STATUS_DESCRIPTIONS,
  SIMULATED_PAYMENT_NOTICE,
} from "@/lib/ops/vocabulary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your Preflight order",
  robots: { index: false, follow: false, nocache: true },
};

/** Report and rescan links are deliverables the operator attached. */
const PROOF_KINDS = ["before-after-rescan-proof", "full-launch-readiness-report"];

export default async function PortalPage(props: PageProps<"/portal/[portalToken]">) {
  const { portalToken } = await props.params;

  let view: PortalView | null = null;
  try {
    view = await resolvePortal(portalToken);
  } catch {
    view = null;
  }
  if (view === null) notFound();

  const { order } = view;
  const linked = view.deliverables.filter((item) => item.url !== null);
  const proof = linked.filter((item) => PROOF_KINDS.includes(item.kind));

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-12">
      <header className="flex flex-col gap-3">
        <p className="text-sm font-medium tracking-wide text-ink-2 uppercase">
          Your Preflight order
        </p>
        <h1 className="text-3xl font-semibold text-ink">{order.siteHost}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <OrderStatusBadge status={order.status} size="md" />
          <SlaClock initial={order.sla} size="md" />
          {order.demo ? <DemoDataBadge size="md" /> : null}
        </div>
        <p className="text-sm text-ink-2">{ORDER_STATUS_DESCRIPTIONS[order.status]}</p>
      </header>

      <Alert tone="warning" title="No payment was taken" icon={Info}>
        {SIMULATED_PAYMENT_NOTICE}
      </Alert>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Package" value={order.packageName} size="sm" />
        <Stat label="Price" value={formatMoney(order.priceCents)} size="sm" hint="Simulated" />
        <Stat
          label="Deadline"
          value={order.sla.dueAtIso === null ? "No SLA" : formatDateTime(order.sla.dueAtIso)}
          size="sm"
        />
        <Stat
          label="Delivered"
          value={order.deliveredAtIso === null ? "Not yet" : formatDateTime(order.deliveredAtIso)}
          size="sm"
        />
      </section>

      {proof.length > 0 ? (
        <Card>
          <CardHeader title="Your report and rescan proof" />
          <CardBody className="flex flex-col gap-2">
            {proof.map((item) => (
              <a
                key={item.kind}
                href={item.url ?? "#"}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-ink hover:underline"
              >
                {item.label}
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            ))}
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader
          title="What is included"
          description="Ticked once it is done. Anything with a link opens the deliverable itself."
        />
        <CardBody>
          {view.deliverables.length === 0 ? (
            <ul className="list-disc pl-5 text-sm text-ink-2">
              {view.includes.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {view.deliverables.map((item) => (
                <li key={item.kind} className="flex items-start gap-2.5">
                  {item.checked ? (
                    <CircleCheck
                      size={16}
                      aria-hidden="true"
                      className="mt-0.5 shrink-0 text-pass"
                    />
                  ) : (
                    <Circle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-3" />
                  )}
                  <span className="flex min-w-0 flex-col">
                    <span className={item.checked ? "text-sm text-ink" : "text-sm text-ink-2"}>
                      {item.label}
                    </span>
                    {item.url === null ? null : (
                      <a
                        href={item.url}
                        className="font-mono text-xs break-all text-brand-ink hover:underline"
                      >
                        {item.url}
                      </a>
                    )}
                  </span>
                  <span className="sr-only">
                    {item.checked ? "Done" : "Not done yet"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      {view.notes === null ? null : (
        <Card>
          <CardHeader title="The brief you sent us" />
          <CardBody>
            <p className="text-sm text-ink-2">{view.notes}</p>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader title="Progress" description="Everything that has happened to your order." />
        <CardBody>
          <OrderTimeline events={view.events} showActor={false} />
        </CardBody>
      </Card>

      <p className="text-xs text-ink-3">
        This page is reachable only with the link you were given. Keep it private — anyone with
        the link can see this page.
      </p>
    </main>
  );
}
