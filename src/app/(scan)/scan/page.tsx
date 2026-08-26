// src/app/(scan)/scan/page.tsx
//
// The live scan screen. Server component: it validates the job id out of the
// query string and hands off to the client pump, which owns the run token.

import type { Metadata } from "next";
import Link from "next/link";
import { ScanLine } from "lucide-react";
import { Card, CardBody, EmptyState } from "@/components/ui";
import { ScanRunner } from "@/components/scan/ScanRunner";

export const metadata: Metadata = {
  title: "Scanning",
  // A live scan URL carries a job id. It is a capability, not a public page.
  robots: { index: false, follow: false, nocache: true },
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function ScanPage(props: PageProps<"/scan">) {
  const searchParams = await props.searchParams;
  const raw = searchParams.job;
  const jobId = Array.isArray(raw) ? raw[0] : raw;
  const urlRaw = searchParams.url;
  const requestedUrl = (Array.isArray(urlRaw) ? urlRaw[0] : urlRaw) ?? "";

  if (jobId === undefined || !UUID.test(jobId)) {
    return (
      <main className="mx-auto max-w-content px-4 py-16">
        <Card>
          <CardBody>
            <EmptyState
              icon={ScanLine}
              title="No scan to show"
              description="This page follows a scan that is already running, and the link you followed has no job on it. Start a scan and we will bring you straight back here."
              action={
                <Link
                  href="/"
                  className="text-sm font-medium text-brand underline-offset-4 hover:underline"
                >
                  Start a scan
                </Link>
              }
            />
          </CardBody>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-content px-4 py-8 sm:py-12">
      <ScanRunner jobId={jobId} requestedUrl={requestedUrl} />
    </main>
  );
}
