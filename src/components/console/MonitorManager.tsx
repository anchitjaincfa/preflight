"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, Play, Plus, Trash2 } from "lucide-react";

import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DemoDataBadge,
  EmptyState,
  Field,
  Input,
  Select,
  Toggle,
  cn,
} from "@/components/ui";
import { callApi } from "@/components/console/client";
import { formatDateTime } from "@/lib/ops/format";
import type { MonitorView } from "@/lib/ops/monitors";
import {
  CADENCES,
  CADENCE_LABELS,
  CADENCE_NOTES,
  CRON_REALITY,
} from "@/lib/ops/vocabulary";
import type { MonitorCadence } from "@/db/schema";

const CADENCE_OPTIONS = CADENCES.map((cadence) => ({
  value: cadence,
  label: CADENCE_LABELS[cadence],
}));

function DeltaCell({ monitor }: { monitor: MonitorView }) {
  if (monitor.latestDelta === null) {
    return (
      <p className="text-xs text-ink-2">
        {monitor.latestReason ?? "No comparable pair of scans yet, so no delta is shown."}
      </p>
    );
  }
  const positive = monitor.latestDelta > 0;
  return (
    <p
      className={cn(
        "text-sm font-semibold tabular-nums",
        positive ? "text-pass" : monitor.latestDelta === 0 ? "text-ink-2" : "text-blocker",
      )}
    >
      {positive ? "+" : ""}
      {monitor.latestDelta} points since the previous comparable scan
    </p>
  );
}

export function MonitorManager({ monitors }: { monitors: readonly MonitorView[] }) {
  const router = useRouter();
  const [url, setUrl] = React.useState("");
  const [label, setLabel] = React.useState("");
  const [cadence, setCadence] = React.useState<MonitorCadence>("daily");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{ tone: "pass" | "blocker"; text: string } | null>(
    null,
  );

  const run = React.useCallback(
    async (key: string, url: string, init: { method: string; body?: unknown }) => {
      setBusy(key);
      setNotice(null);
      const result = await callApi<{ message: string }>(url, init);
      setBusy(null);
      if (!result.ok) {
        setNotice({ tone: "blocker", text: result.error ?? "That was refused." });
        return false;
      }
      setNotice({ tone: "pass", text: result.data?.message ?? "Done." });
      router.refresh();
      return true;
    },
    [router],
  );

  return (
    <div className="flex flex-col gap-5">
      <Alert tone="neutral" title="How often this really runs" icon={CalendarClock}>
        {CRON_REALITY}
      </Alert>

      {notice !== null ? (
        <Alert tone={notice.tone} live>
          {notice.text}
        </Alert>
      ) : null}

      <Card>
        <CardHeader title="Add a monitor" description="One monitor per URL." />
        <CardBody>
          <form
            className="flex flex-col gap-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void run("create", "/api/monitors", {
                method: "POST",
                body: { url, label, cadence },
              }).then((ok) => {
                if (ok) {
                  setUrl("");
                  setLabel("");
                }
              });
            }}
          >
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="URL" required>
                {(control) => (
                  <Input
                    {...control}
                    mono
                    inputMode="url"
                    placeholder="https://customer.example"
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Label" hint="Defaults to the hostname.">
                {(control) => (
                  <Input
                    {...control}
                    value={label}
                    onChange={(event) => setLabel(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Cadence" hint={CADENCE_NOTES[cadence]}>
                {(control) => (
                  <Select
                    {...control}
                    options={CADENCE_OPTIONS}
                    value={cadence}
                    onChange={(event) =>
                      setCadence(event.target.value as MonitorCadence)
                    }
                  />
                )}
              </Field>
            </div>
            <div>
              <Button
                type="submit"
                icon={Plus}
                loading={busy === "create"}
                disabled={url.trim() === ""}
              >
                Add monitor
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      {monitors.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No monitors yet"
          description="Add a URL above, or run the seed script to populate the console with example monitors."
        />
      ) : (
        <ul className="flex flex-col gap-4">
          {monitors.map((monitor) => (
            <li key={monitor.id}>
              <Card>
                <CardHeader
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      {monitor.label}
                      {monitor.demo ? <DemoDataBadge /> : null}
                    </span>
                  }
                  description={
                    <span className="font-mono text-xs break-all">{monitor.url}</span>
                  }
                  actions={
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={Play}
                        loading={busy === `run:${monitor.id}`}
                        onClick={() => {
                          void run(`run:${monitor.id}`, `/api/monitors/${monitor.id}/run`, {
                            method: "POST",
                          });
                        }}
                      >
                        Run now
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={Trash2}
                        loading={busy === `delete:${monitor.id}`}
                        onClick={() => {
                          void run(`delete:${monitor.id}`, `/api/monitors/${monitor.id}`, {
                            method: "DELETE",
                          });
                        }}
                      >
                        Delete
                      </Button>
                    </div>
                  }
                />
                <CardBody className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-center gap-4">
                    <Toggle
                      checked={monitor.active}
                      disabled={busy === `toggle:${monitor.id}`}
                      label="Scheduled rescans active"
                      description={CADENCE_NOTES[monitor.cadence]}
                      onCheckedChange={(next) => {
                        void run(`toggle:${monitor.id}`, `/api/monitors/${monitor.id}`, {
                          method: "PATCH",
                          body: { active: next },
                        });
                      }}
                    />
                    <Badge tone="neutral" size="sm" icon={null}>
                      {CADENCE_LABELS[monitor.cadence]}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
                    <p className="text-sm text-ink-2">
                      Latest score:{" "}
                      <span className="font-semibold tabular-nums text-ink">
                        {monitor.latestScore ?? "—"}
                      </span>
                    </p>
                    <p className="text-sm text-ink-2">
                      Last run: {formatDateTime(monitor.lastRunAtIso)}
                    </p>
                  </div>

                  <DeltaCell monitor={monitor} />

                  <details>
                    <summary className="cursor-pointer text-sm font-medium text-ink-2">
                      Run history ({monitor.runs.length})
                    </summary>
                    <ul className="mt-2 flex flex-col gap-2">
                      {monitor.runs.map((run) => (
                        <li
                          key={run.id}
                          className="flex flex-col gap-0.5 rounded-card border border-line p-2.5"
                        >
                          <span className="flex flex-wrap items-center gap-2 text-sm text-ink">
                            <span className="tabular-nums">
                              {formatDateTime(run.createdAtIso)}
                            </span>
                            <span className="tabular-nums text-ink-2">
                              score {run.score ?? "—"}
                            </span>
                            {run.comparable && run.delta !== null ? (
                              <Badge
                                size="sm"
                                tone={run.delta < 0 ? "blocker" : "pass"}
                                icon={null}
                              >
                                {run.delta > 0 ? "+" : ""}
                                {run.delta}
                              </Badge>
                            ) : (
                              <Badge size="sm" tone="unknown" icon={null}>
                                no delta
                              </Badge>
                            )}
                            {run.demo ? <DemoDataBadge /> : null}
                          </span>
                          {run.reason !== null ? (
                            <span className="text-xs text-ink-2">{run.reason}</span>
                          ) : null}
                        </li>
                      ))}
                      {monitor.runs.length === 0 ? (
                        <li className="text-sm text-ink-2">
                          No runs recorded yet. Press Run now to queue one.
                        </li>
                      ) : null}
                    </ul>
                  </details>
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
