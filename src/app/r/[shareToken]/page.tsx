// src/app/r/[shareToken]/page.tsx
//
// The report. The segment accepts either capability token: a share token, or
// the job UUID the owner was given on the scan screen. Both are unguessable and
// neither is indexable.
//
// Next 16: `params` is a Promise, and this segment exports `generateMetadata`
// only — never `generateMetadata` alongside `metadata`.

import type { Metadata } from "next";
import Link from "next/link";
import { DatabaseZap, FileSearch } from "lucide-react";
import { publicEnv } from "@/contracts/env";
import { Card, CardBody, EmptyState } from "@/components/ui";
import { ReportView } from "@/components/report/ReportView";
import {
  databaseConfigured,
  loadReport,
} from "@/components/report/report-data";

// Drizzle must never run at build time.
export const dynamic = "force-dynamic";

export async function generateMetadata(
  props: PageProps<"/r/[shareToken]">,
): Promise<Metadata> {
  const { shareToken } = await props.params;
  const bundle = await loadReport(shareToken);

  if (bundle === null) {
    return {
      title: "Report not found",
      robots: { index: false, follow: false, nocache: true },
    };
  }

  const { report } = bundle;
  const status = report.score?.headlineStatus ?? "INSUFFICIENT_EVIDENCE";
  const title = `Launch readiness — ${report.job.host}`;
  const description =
    status === "BLOCKED"
      ? `${report.job.host} is BLOCKED: a confirmed blocker caps the launch readiness score.`
      : report.score === null
        ? `${report.job.host} has no published launch readiness score — there was not enough evidence to give one.`
        : `${report.job.host} scored ${Math.round(report.score.displayed)}/100 at ${Math.round(report.score.coverage)}% evidence coverage.`;

  return {
    title,
    description,
    // A report is a private deliverable reached by a capability token.
    robots: { index: false, follow: false, nocache: true },
    openGraph: {
      title,
      description,
      images: [{ url: `/api/og/${report.job.id}`, width: 1200, height: 630 }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [`/api/og/${report.job.id}`],
    },
  };
}

export default async function ReportPage(props: PageProps<"/r/[shareToken]">) {
  const { shareToken } = await props.params;
  const bundle = await loadReport(shareToken);

  if (bundle === null) {
    const noDatabase = !databaseConfigured();
    return (
      <main className="mx-auto max-w-content px-4 py-16">
        <Card>
          <CardBody>
            <EmptyState
              icon={noDatabase ? DatabaseZap : FileSearch}
              title={
                noDatabase
                  ? "This deployment has no database"
                  : "We could not find that report"
              }
              description={
                noDatabase
                  ? "Reports are read from the scan database, and none is configured here. Nothing has been substituted for it — an empty report would be worse than none."
                  : "That link does not match any scan we hold. Report links are capability tokens: they cannot be guessed, and they stop working if the scan is deleted."
              }
              action={
                <Link
                  href="/"
                  className="text-sm font-medium text-brand underline-offset-4 hover:underline"
                >
                  Run a new scan
                </Link>
              }
            />
          </CardBody>
        </Card>
      </main>
    );
  }

  return (
    <ReportView
      bundle={bundle}
      absoluteUrl={`${publicEnv.appUrl}${bundle.canonicalPath}`}
    />
  );
}
