// src/app/badge/[jobId]/page.tsx
//
// The badge page. It shows the real badge this scan would publish — passing or
// neutral — together with exactly which requirement is unmet, so nobody has to
// guess why they did not get one.

import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheck, CircleX, FileSearch } from "lucide-react";
import { BADGE_REQUIREMENTS } from "@/contracts/ruleset";
import { publicEnv } from "@/contracts/env";
import {
  Alert,
  Card,
  CardBody,
  CardHeader,
  CopyButton,
  EmptyState,
} from "@/components/ui";
import { isBadgeEligible } from "@/components/report/badge-eligibility";
import { loadReportByJobId } from "@/components/report/report-data";

export const dynamic = "force-dynamic";

export async function generateMetadata(
  props: PageProps<"/badge/[jobId]">,
): Promise<Metadata> {
  const { jobId } = await props.params;
  return {
    title: "Launch Ready badge",
    description: `Badge status for scan ${jobId}.`,
    robots: { index: false, follow: false, nocache: true },
  };
}

export default async function BadgePage(props: PageProps<"/badge/[jobId]">) {
  const { jobId } = await props.params;
  const bundle = await loadReportByJobId(jobId);

  if (bundle === null) {
    return (
      <main className="mx-auto max-w-content px-4 py-16">
        <Card>
          <CardBody>
            <EmptyState
              icon={FileSearch}
              title="No scan with that id"
              description="A badge only exists for a scan we hold. Nothing has been rendered in its place."
            />
          </CardBody>
        </Card>
      </main>
    );
  }

  const verdict = isBadgeEligible(bundle);
  const badgeUrl = `${publicEnv.appUrl}/api/badge/${bundle.report.job.id}.svg`;
  const reportUrl = `${publicEnv.appUrl}${bundle.canonicalPath}`;
  const alt = verdict.eligible
    ? `Preflight Launch Ready — ${verdict.score}/100, ruleset ${verdict.rulesetSemver}, verified ${verdict.verifiedOn ?? "date unknown"}`
    : "Preflight badge — not verified";

  const htmlSnippet = `<a href="${reportUrl}" rel="noopener">\n  <img src="${badgeUrl}" alt="${alt}" width="300" height="46" />\n</a>`;
  const markdownSnippet = `[![${alt}](${badgeUrl})](${reportUrl})`;

  return (
    <main className="mx-auto flex max-w-content flex-col gap-5 px-4 py-10">
      <Card>
        <CardHeader
          as="h1"
          icon={verdict.eligible ? BadgeCheck : CircleX}
          title={
            verdict.eligible
              ? "This scan has earned the Launch Ready badge"
              : "This scan has not earned a badge"
          }
          description={`${bundle.report.job.host} · ruleset ${verdict.rulesetSemver}`}
        />
        <CardBody className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-4 rounded-card border border-line bg-surface-2 p-5">
            {/* The live endpoint, not a mock: what you see is what embeds. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/badge/${bundle.report.job.id}.svg`}
              alt={alt}
              width={300}
              height={46}
            />
            <span className="font-mono text-xs break-all text-ink-3">
              {badgeUrl}
            </span>
          </div>

          {verdict.eligible ? (
            <Alert tone="pass" title="What this badge asserts">
              That on {verdict.verifiedOn ?? "the scan date"}, against ruleset{" "}
              {verdict.rulesetSemver}, {verdict.host} scored {verdict.score}/100
              at {verdict.coverage}% evidence coverage with no failing blockers
              or criticals, and that ownership of the domain was verified. It
              asserts nothing about the site today — rescan to refresh it.
            </Alert>
          ) : (
            <Alert
              tone="warning"
              title="The badge endpoint will serve a neutral “not verified” image"
            >
              <p>
                It will never serve a passing badge for a scan that has not
                earned one. Outstanding requirements:
              </p>
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5">
                {verdict.unmet.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Alert>
          )}

          <div>
            <h2 className="text-sm font-semibold text-ink">
              The bar, in full
            </h2>
            <ul className="mt-1.5 flex list-disc flex-col gap-0.5 pl-5 text-sm text-ink-2">
              <li>Score of at least {BADGE_REQUIREMENTS.minScore}/100.</li>
              <li>
                Evidence coverage of at least {BADGE_REQUIREMENTS.minCoverage}%.
              </li>
              <li>
                No more than {BADGE_REQUIREMENTS.maxBlockers} failing blocker and{" "}
                {BADGE_REQUIREMENTS.maxCriticals} failing critical checks.
              </li>
              {BADGE_REQUIREMENTS.requiresDomainVerification ? (
                <li>Verified ownership of the domain.</li>
              ) : null}
              <li>A scan that completed every step, and is not demo data.</li>
            </ul>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Embed it"
          description="Both snippets link the badge back to the report it came from, which is the only thing that makes a badge checkable."
        />
        <CardBody className="flex flex-col gap-4">
          <div className="overflow-hidden rounded-card border border-line">
            <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-2 px-3 py-2">
              <span className="text-xs font-semibold text-ink">HTML</span>
              <CopyButton value={htmlSnippet} label="Copy HTML" />
            </div>
            <pre className="overflow-auto px-3 py-2.5 font-mono text-xs whitespace-pre-wrap text-ink">
              <code>{htmlSnippet}</code>
            </pre>
          </div>
          <div className="overflow-hidden rounded-card border border-line">
            <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-2 px-3 py-2">
              <span className="text-xs font-semibold text-ink">Markdown</span>
              <CopyButton value={markdownSnippet} label="Copy Markdown" />
            </div>
            <pre className="overflow-auto px-3 py-2.5 font-mono text-xs whitespace-pre-wrap text-ink">
              <code>{markdownSnippet}</code>
            </pre>
          </div>
          <Link
            href={bundle.canonicalPath}
            className="text-sm font-medium text-brand underline-offset-4 hover:underline"
          >
            Back to the report
          </Link>
        </CardBody>
      </Card>
    </main>
  );
}
