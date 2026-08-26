// /console/leads/[batchId] — one batch: ranking and drafts.
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DataUnavailable } from "@/components/console/DataUnavailable";
import { LeadResults } from "@/components/console/LeadResults";
import { PageHeader } from "@/components/console/PageHeader";
import { formatDateTime } from "@/lib/ops/format";
import { getBatchView, type BatchView } from "@/lib/ops/leads";
import { isUuid } from "@/lib/ops/url";
import { MAX_SCANNED_ROWS } from "@/lib/ops/vocabulary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Lead batch" };

export default async function LeadBatchPage(props: PageProps<"/console/leads/[batchId]">) {
  const { batchId } = await props.params;
  if (!isUuid(batchId)) notFound();

  let batch: BatchView | null = null;
  let failed = false;
  try {
    batch = await getBatchView(batchId);
  } catch {
    failed = true;
  }

  if (failed) {
    return (
      <>
        <PageHeader title="Lead batch" />
        <DataUnavailable what="this batch" />
      </>
    );
  }
  if (batch === null) notFound();

  const invalid = batch.counts.invalid;
  const scanned = batch.leads.filter((lead) => lead.jobId !== null).length;

  return (
    <>
      <PageHeader
        title={batch.name}
        description={
          <>
            {batch.total} rows read · {scanned} scanned (capped at {MAX_SCANNED_ROWS} per batch) ·{" "}
            {invalid} rejected before any scan · created {formatDateTime(batch.createdAtIso)}
          </>
        }
        demo={batch.demo}
      />
      <LeadResults batch={batch} />
    </>
  );
}
