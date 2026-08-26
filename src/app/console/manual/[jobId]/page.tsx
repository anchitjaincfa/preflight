// /console/manual/[jobId] — the human half of the evidence.
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ProgressBar } from "@/components/ui";
import { DataUnavailable } from "@/components/console/DataUnavailable";
import { ManualChecklist } from "@/components/console/ManualChecklist";
import { PageHeader } from "@/components/console/PageHeader";
import { getManualJobView, type ManualJobView } from "@/lib/ops/manual";
import { isUuid } from "@/lib/ops/url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Manual review" };

export default async function ManualReviewPage(props: PageProps<"/console/manual/[jobId]">) {
  const { jobId } = await props.params;
  if (!isUuid(jobId)) notFound();

  let view: ManualJobView | null = null;
  let failed = false;
  try {
    view = await getManualJobView(jobId);
  } catch {
    failed = true;
  }

  if (failed) {
    return (
      <>
        <PageHeader title="Manual review" />
        <DataUnavailable what="this checklist" />
      </>
    );
  }
  if (view === null) notFound();

  return (
    <>
      <PageHeader
        title={`Manual review — ${view.host}`}
        description={
          <>
            Browser checks a single HTTP request cannot prove. Scan {view.jobStatus} ·{" "}
            <span className="font-mono text-xs break-all">{view.requestedUrl}</span>
          </>
        }
        demo={view.demo}
      />

      {view.total > 0 ? (
        <ProgressBar
          value={Math.round((view.done / view.total) * 100)}
          label="Manual checklist progress"
          showLabel
          valueText={`${view.done} of ${view.total} checked`}
        />
      ) : null}

      <ManualChecklist view={view} />
    </>
  );
}
