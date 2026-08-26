import { formatDateTime } from "@/lib/ops/format";

export interface TimelineEvent {
  readonly id?: string;
  readonly kind: string;
  readonly note: string;
  readonly actor?: string;
  readonly createdAtIso: string;
}

const KIND_LABELS: Readonly<Record<string, string>> = {
  created: "Order placed",
  status: "Status change",
  note: "Note",
  delivered: "Delivered",
  portal_link_issued: "Portal link issued",
  deliverable: "Checklist",
};

export function OrderTimeline({
  events,
  showActor = true,
}: {
  events: readonly TimelineEvent[];
  showActor?: boolean;
}) {
  if (events.length === 0) {
    return <p className="text-sm text-ink-2">No events recorded yet.</p>;
  }

  return (
    <ol className="flex flex-col gap-0">
      {events.map((event, index) => (
        <li
          key={event.id ?? `${event.createdAtIso}-${index}`}
          className="relative flex gap-3 pb-4 last:pb-0"
        >
          <div className="flex flex-col items-center">
            <span
              aria-hidden="true"
              className="mt-1.5 size-2 shrink-0 rounded-pill bg-line-strong"
            />
            {index < events.length - 1 ? (
              <span aria-hidden="true" className="w-px flex-1 bg-line" />
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="text-xs font-medium tracking-wide text-ink-2 uppercase">
              {KIND_LABELS[event.kind] ?? event.kind}
            </p>
            <p className="text-sm text-ink">{event.note}</p>
            <p className="text-xs tabular-nums text-ink-3">
              {formatDateTime(event.createdAtIso)}
              {showActor && event.actor !== undefined ? ` · ${event.actor}` : ""}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
