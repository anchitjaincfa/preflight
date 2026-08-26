// /console/leads — Lead Radar. Paste candidates, scan a bounded set, rank them.
import type { Metadata } from "next";
import Link from "next/link";

import {
  Card,
  CardBody,
  CardHeader,
  DemoDataBadge,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import { DataUnavailable } from "@/components/console/DataUnavailable";
import { LeadBatchForm } from "@/components/console/LeadBatchForm";
import { PageHeader } from "@/components/console/PageHeader";
import { formatDateTime } from "@/lib/ops/format";
import { listBatches, type BatchSummary } from "@/lib/ops/leads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Lead Radar" };

export default async function LeadsPage() {
  let batches: readonly BatchSummary[] | null = null;
  try {
    batches = await listBatches();
  } catch {
    batches = null;
  }

  return (
    <>
      <PageHeader
        title="Lead Radar"
        description="Paste candidate URLs, scan a bounded set of them, rank by how broken they are, and draft outreach you send yourself."
        demo={batches !== null && batches.length > 0 && batches.every((batch) => batch.demo)}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader title="New batch" />
          <CardBody>
            <LeadBatchForm />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Batches" />
          <CardBody flush>
            {batches === null ? (
              <div className="p-4">
                <DataUnavailable what="your lead batches" />
              </div>
            ) : batches.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  title="No batches yet"
                  description="Create one on the left, or run the seed script for an example batch."
                />
              </div>
            ) : (
              <Table caption="Lead batches" captionHidden>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Batch</TableHeaderCell>
                    <TableHeaderCell numeric>Rows</TableHeaderCell>
                    <TableHeaderCell>Created</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {batches.map((batch) => (
                    <TableRow key={batch.id}>
                      <TableCell>
                        <Link
                          href={`/console/leads/${batch.id}`}
                          className="font-medium text-ink hover:text-brand-ink"
                        >
                          {batch.name}
                        </Link>
                        {batch.demo ? <DemoDataBadge className="ml-2" /> : null}
                      </TableCell>
                      <TableCell numeric>{batch.total}</TableCell>
                      <TableCell>{formatDateTime(batch.createdAtIso)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}
