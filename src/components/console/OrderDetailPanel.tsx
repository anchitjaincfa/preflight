"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, Link2, Send, TriangleAlert } from "lucide-react";

import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  CopyButton,
  Field,
  Input,
  Textarea,
  cn,
} from "@/components/ui";
import { callApi } from "@/components/console/client";
import { formatMoney } from "@/lib/ops/format";
import type { OrderDetail } from "@/lib/ops/orders";
import { ORDER_STATUS_LABELS } from "@/lib/ops/vocabulary";
import type { OrderStatus } from "@/db/schema";

interface EventResponse {
  readonly message: string;
  readonly status: OrderStatus | null;
  readonly portalToken: string | null;
  readonly portalUrl: string | null;
}

type Notice = { readonly tone: "pass" | "blocker" | "warning"; readonly text: string };

export function OrderDetailPanel({ order }: { order: OrderDetail }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<Notice | null>(null);
  const [issuedUrl, setIssuedUrl] = React.useState<string | null>(null);
  const [note, setNote] = React.useState("");
  const [links, setLinks] = React.useState<Record<string, string>>(() =>
    Object.fromEntries(order.deliverables.map((item) => [item.id, item.url ?? ""])),
  );

  const outstanding = order.deliverables.filter((item) => !item.checked);
  const canDeliver = order.status === "qa" && outstanding.length === 0;

  const post = React.useCallback(
    async (label: string, body: Record<string, unknown>) => {
      setBusy(label);
      setNotice(null);
      const result = await callApi<EventResponse>(`/api/orders/${order.id}/event`, {
        method: "POST",
        body,
      });
      setBusy(null);
      if (!result.ok) {
        setNotice({ tone: "blocker", text: result.error ?? "That action was refused." });
        return false;
      }
      if (result.data?.portalUrl != null) setIssuedUrl(result.data.portalUrl);
      setNotice({ tone: "pass", text: result.data?.message ?? "Done." });
      router.refresh();
      return true;
    },
    [order.id, router],
  );

  const patchDeliverable = React.useCallback(
    async (deliverableId: string, body: Record<string, unknown>) => {
      setBusy(deliverableId);
      setNotice(null);
      const result = await callApi<{ message: string }>(
        `/api/orders/${order.id}/deliverables`,
        { method: "PATCH", body: { deliverableId, ...body } },
      );
      setBusy(null);
      if (!result.ok) {
        setNotice({ tone: "blocker", text: result.error ?? "That change was refused." });
        return;
      }
      setNotice({ tone: "pass", text: result.data?.message ?? "Checklist updated." });
      router.refresh();
    },
    [order.id, router],
  );

  return (
    <div className="flex flex-col gap-4">
      {notice !== null ? (
        <Alert tone={notice.tone} live>
          {notice.text}
        </Alert>
      ) : null}

      {issuedUrl !== null ? (
        <Alert
          tone="warning"
          title="Client portal link — shown once"
          icon={Link2}
          actions={<CopyButton value={issuedUrl} label="Copy link" />}
        >
          <span className="font-mono text-sm break-all">{issuedUrl}</span>
          <span className="mt-1 block text-xs">
            Only the hash of this token is stored, so this link cannot be shown again. Issuing
            another one immediately stops this one working.
          </span>
        </Alert>
      ) : null}

      <Card>
        <CardHeader
          title="Move this order"
          description={`Currently ${ORDER_STATUS_LABELS[order.status]} · ${order.packageName} · ${formatMoney(order.priceCents)}`}
        />
        <CardBody className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {order.transitions
              .filter((to) => to !== "delivered")
              .map((to) => (
                <Button
                  key={to}
                  variant={to === "cancelled" ? "danger" : "secondary"}
                  size="sm"
                  loading={busy === `to:${to}`}
                  onClick={() => {
                    void post(`to:${to}`, { action: "transition", to });
                  }}
                >
                  Move to {ORDER_STATUS_LABELS[to]}
                </Button>
              ))}
            {order.transitions.length === 0 ? (
              <p className="text-sm text-ink-2">
                There is no move available from {ORDER_STATUS_LABELS[order.status]}.
              </p>
            ) : null}
          </div>

          <div className="border-t border-line pt-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="primary"
                icon={Send}
                disabled={!canDeliver}
                loading={busy === "deliver"}
                onClick={() => {
                  void post("deliver", { action: "deliver" });
                }}
              >
                Deliver &amp; issue portal link
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon={Link2}
                loading={busy === "issue"}
                onClick={() => {
                  void post("issue", { action: "issue_portal_link" });
                }}
              >
                Re-issue portal link
              </Button>
            </div>
            {canDeliver ? (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-pass">
                <CircleCheck size={13} aria-hidden="true" />
                Every checklist item is done — delivery will mark this order delivered and issue
                the customer&rsquo;s link.
              </p>
            ) : (
              <p className="mt-2 flex items-start gap-1.5 text-xs text-warning">
                <TriangleAlert size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
                {order.status !== "qa"
                  ? `Delivery is only available from QA. This order is ${ORDER_STATUS_LABELS[order.status]}.`
                  : `Still outstanding: ${outstanding.map((item) => item.label).join(", ")}.`}
              </p>
            )}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Deliverables"
          description="Tick each item as it is done, and paste the link the customer should open. The portal shows exactly what is here."
        />
        <CardBody className="flex flex-col gap-3">
          {order.deliverables.length === 0 ? (
            <p className="text-sm text-ink-2">
              This order has no checklist items. They are generated from the package contents at
              intake.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {order.deliverables.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-col gap-2 rounded-card border border-line p-3"
                >
                  <label className="flex items-start gap-2.5 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={item.checked}
                      disabled={busy === item.id}
                      onChange={(event) => {
                        void patchDeliverable(item.id, { checked: event.target.checked });
                      }}
                      className="mt-0.5 size-4 shrink-0 rounded-[4px] accent-brand"
                    />
                    <span className={cn(item.checked ? "text-ink" : "text-ink-2")}>
                      {item.label}
                    </span>
                  </label>
                  <div className="flex flex-wrap items-end gap-2">
                    <Field
                      label="Customer-facing link"
                      hint="Optional. Shown in the portal for this item."
                      className="min-w-64 flex-1"
                    >
                      {(control) => (
                        <Input
                          {...control}
                          mono
                          value={links[item.id] ?? ""}
                          placeholder="https://…"
                          onChange={(event) => {
                            const next = event.target.value;
                            setLinks((current) => ({ ...current, [item.id]: next }));
                          }}
                        />
                      )}
                    </Field>
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={busy === item.id}
                      onClick={() => {
                        void patchDeliverable(item.id, { url: links[item.id] ?? "" });
                      }}
                    >
                      Save link
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Add a note"
          description="Notes are appended to the order timeline. The customer sees the timeline in their portal."
        />
        <CardBody className="flex flex-col gap-3">
          <Field label="Note" hint="Up to 500 characters.">
            {(control) => (
              <Textarea
                {...control}
                rows={3}
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Applied the security headers and re-ran the scan."
              />
            )}
          </Field>
          <div>
            <Button
              variant="secondary"
              size="sm"
              disabled={note.trim().length === 0}
              loading={busy === "note"}
              onClick={() => {
                void post("note", { action: "note", note }).then((ok) => {
                  if (ok) setNote("");
                });
              }}
            >
              Add note
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
