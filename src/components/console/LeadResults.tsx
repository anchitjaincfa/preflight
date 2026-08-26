"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Archive, Save, ShieldOff } from "lucide-react";

import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CopyButton,
  DemoDataBadge,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import { callApi } from "@/components/console/client";
import type { BatchView } from "@/lib/ops/leads";
import { NEVER_SENT_NOTICE } from "@/lib/ops/vocabulary";

export function LeadResults({ batch }: { batch: BatchView }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{ tone: "pass" | "blocker"; text: string } | null>(
    null,
  );

  const act = React.useCallback(
    async (action: "save-drafts" | "archive") => {
      setBusy(action);
      setNotice(null);
      const result = await callApi<{ message: string }>(`/api/leads/${batch.id}`, {
        method: "POST",
        body: { action },
      });
      setBusy(null);
      if (!result.ok) {
        setNotice({ tone: "blocker", text: result.error ?? "That was refused." });
        return;
      }
      setNotice({ tone: "pass", text: result.data?.message ?? "Done." });
      router.refresh();
    },
    [batch.id, router],
  );

  const drafted = batch.leads.filter((lead) => lead.draft !== null);

  return (
    <div className="flex flex-col gap-5">
      <Alert tone="neutral" title="Drafted, never sent" icon={ShieldOff}>
        {NEVER_SENT_NOTICE}
      </Alert>

      {notice !== null ? (
        <Alert tone={notice.tone} live>
          {notice.text}
        </Alert>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          icon={Save}
          loading={busy === "save-drafts"}
          disabled={drafted.length === 0}
          onClick={() => {
            void act("save-drafts");
          }}
        >
          Save {drafted.length} draft{drafted.length === 1 ? "" : "s"} to this batch
        </Button>
        <Button
          variant="ghost"
          size="sm"
          icon={Archive}
          loading={busy === "archive"}
          onClick={() => {
            void act("archive");
          }}
        >
          Archive batch
        </Button>
      </div>

      <Card>
        <CardHeader
          title="Ranked by how broken the site is"
          description="Lowest score first, then blockers, then criticals. A lead with no finished scan yet is ranked last and says so."
        />
        <CardBody flush>
          <Table caption={`Leads in ${batch.name}`} captionHidden>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Site</TableHeaderCell>
                <TableHeaderCell numeric>Score</TableHeaderCell>
                <TableHeaderCell>State</TableHeaderCell>
                <TableHeaderCell>Worst issues</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {batch.leads.map((lead) => (
                <TableRow key={lead.id}>
                  <TableCell>
                    <span className="font-medium text-ink">{lead.displayHost}</span>
                    <span className="block font-mono text-xs break-all text-ink-3">
                      {lead.url}
                    </span>
                    {lead.demo ? <DemoDataBadge className="mt-1" /> : null}
                  </TableCell>
                  <TableCell numeric>
                    {lead.score === null ? (
                      <span className="text-ink-3">—</span>
                    ) : (
                      lead.score
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge
                      size="sm"
                      tone={lead.status === "invalid" ? "critical" : "neutral"}
                      icon={null}
                    >
                      {lead.status}
                    </Badge>
                    {lead.reason !== null ? (
                      <span className="mt-1 block text-xs text-ink-2">{lead.reason}</span>
                    ) : null}
                    {lead.jobStatus !== null ? (
                      <span className="mt-1 block text-xs text-ink-3">
                        scan: {lead.jobStatus}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {lead.issues.length === 0 ? (
                      <span className="text-xs text-ink-2">
                        No failed checks recorded yet.
                      </span>
                    ) : (
                      <ul className="flex flex-col gap-0.5">
                        {lead.issues.map((issue) => (
                          <li key={issue.checkId} className="text-xs text-ink-2">
                            <Badge severity={issue.severity} size="sm" className="mr-1.5" />
                            {issue.title}
                          </li>
                        ))}
                      </ul>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardBody>
      </Card>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold text-ink">Outreach drafts</h2>
        {drafted.length === 0 ? (
          <EmptyState
            title="No drafts yet"
            description="A draft appears once a lead's scan has finished and produced at least one failed check."
          />
        ) : (
          drafted.map((lead) => (
            <Card key={lead.id}>
              <CardHeader
                title={lead.displayHost}
                description={
                  lead.reportUrl === null
                    ? "No mini-report link yet — the scan has not produced one."
                    : `Mini-report: ${lead.reportUrl}`
                }
                actions={
                  <CopyButton
                    value={`${lead.draft?.subject ?? ""}\n\n${lead.draft?.body ?? ""}`}
                    label="Copy draft"
                  />
                }
              />
              <CardBody className="flex flex-col gap-2">
                <p className="text-sm font-medium text-ink">{lead.draft?.subject}</p>
                <pre className="overflow-x-auto rounded-card border border-line bg-surface-2 p-3 font-mono text-xs whitespace-pre-wrap text-ink-2">
                  {lead.draft?.body}
                </pre>
                <p className="text-xs text-ink-3">
                  Drafted — copy to send yourself. Preflight does not send this.
                </p>
              </CardBody>
            </Card>
          ))
        )}
      </section>
    </div>
  );
}
