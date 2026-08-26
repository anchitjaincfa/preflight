"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Radar, ShieldOff } from "lucide-react";

import { Alert, Button, Field, Input, Textarea } from "@/components/ui";
import { callApi } from "@/components/console/client";
import { summarizeCsv } from "@/lib/ops/csv";
import {
  MAX_CSV_BYTES,
  MAX_CSV_ROWS,
  MAX_SCANNED_ROWS,
  NEVER_SENT_NOTICE,
} from "@/lib/ops/vocabulary";

interface BatchCreated {
  readonly batchId: string;
  readonly message: string;
}

/**
 * The preview under the paste box runs the same parser the server runs, so the
 * operator sees before they commit exactly which rows will be scanned, which
 * are held back by the cap and which are rejected. An invalid URL never becomes
 * a scan, here or on the server.
 */
export function LeadBatchForm() {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [csv, setCsv] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const summary = React.useMemo(() => summarizeCsv(csv), [csv]);
  const oversize = csv.length > MAX_CSV_BYTES;

  const submit = React.useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setBusy(true);
      setError(null);
      const result = await callApi<BatchCreated>("/api/leads", {
        method: "POST",
        body: { name, csv },
      });
      setBusy(false);
      if (!result.ok || result.data === null) {
        setError(result.error ?? "That batch could not be created.");
        return;
      }
      router.push(`/console/leads/${result.data.batchId}`);
      router.refresh();
    },
    [csv, name, router],
  );

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <Alert tone="neutral" title="Nothing here can contact anyone" icon={ShieldOff}>
        {NEVER_SENT_NOTICE}
      </Alert>

      {error !== null ? (
        <Alert tone="critical" live>
          {error}
        </Alert>
      ) : null}

      <Field label="Batch name" required hint="How you will find this batch later.">
        {(control) => (
          <Input
            {...control}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Directory scrape — August"
          />
        )}
      </Field>

      <Field
        label="Candidate URLs"
        required
        hint={`One per line, or CSV as "url,label". At most ${MAX_CSV_ROWS} rows are read and at most ${MAX_SCANNED_ROWS} become scans.`}
      >
        {(control) => (
          <Textarea
            {...control}
            mono
            rows={10}
            value={csv}
            onChange={(event) => setCsv(event.target.value)}
            placeholder={"https://example.com,Example Co\nhttps://another.example"}
          />
        )}
      </Field>

      {csv.trim() !== "" ? (
        <div className="rounded-card border border-line bg-surface-2 p-4">
          <p className="text-sm font-medium text-ink">What this batch will do</p>
          <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-sm text-ink-2 sm:grid-cols-3">
            <li className="tabular-nums">Rows read: {summary.parsed}</li>
            <li className="tabular-nums">Valid: {summary.valid}</li>
            <li className="tabular-nums">Duplicate hosts: {summary.duplicates}</li>
            <li className="tabular-nums">Will be scanned: {summary.willScan}</li>
            <li className="tabular-nums">Held back by the cap: {summary.heldBack}</li>
            <li className="tabular-nums">Rejected: {summary.invalid.length}</li>
          </ul>
          {summary.truncated ? (
            <p className="mt-2 text-xs text-warning">
              More than {MAX_CSV_ROWS} rows were pasted. Everything after row {MAX_CSV_ROWS} is
              ignored.
            </p>
          ) : null}
          {summary.invalid.length > 0 ? (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-medium text-ink-2">
                Show the {summary.invalid.length} rejected rows
              </summary>
              <ul className="mt-2 flex flex-col gap-1">
                {summary.invalid.slice(0, 20).map((row) => (
                  <li key={row.line} className="font-mono text-xs text-ink-2">
                    line {row.line}: {row.raw} — {row.reason}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}

      {oversize ? (
        <Alert tone="critical">
          That paste is over the {Math.round(MAX_CSV_BYTES / 1024)} KB limit.
        </Alert>
      ) : null}

      <div>
        <Button
          type="submit"
          icon={Radar}
          loading={busy}
          loadingLabel="Creating scans"
          disabled={name.trim() === "" || summary.willScan === 0 || oversize}
        >
          Create batch and scan {summary.willScan} site
          {summary.willScan === 1 ? "" : "s"}
        </Button>
      </div>
    </form>
  );
}
