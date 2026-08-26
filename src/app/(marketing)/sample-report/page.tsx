// src/app/(marketing)/sample-report/page.tsx — owned by A8.
// Server component, statically prerenderable, no database access.
//
// The link target comes from DEMO_REPORT_SHARE_TOKEN in
// @/components/marketing/demo-report — the single constant the integrator
// points at the seeded job. When it is empty this page still renders in full
// and says so, rather than linking somebody at a 404.

import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  CircleQuestionMark,
  Eye,
  FileSearch,
  Layers,
  Wrench,
} from "lucide-react";
import { EVIDENCE_MODE_STYLES } from "@/contracts/design";
import { Alert, Badge, Card, CardBody, EmptyState } from "@/components/ui";
import { CtaBand } from "@/components/marketing/CtaBand";
import {
  JsonLd,
  breadcrumbNode,
  graph,
  organizationNode,
} from "@/components/marketing/JsonLd";
import { PageHeader, Section, SectionHeading } from "@/components/marketing/Section";
import {
  MANUAL_REVIEW_TASK_COUNT,
  SCORED_CHECK_COUNT,
  SCORED_PILLARS,
} from "@/components/marketing/content";
import { DEMO_REPORT_HREF } from "@/components/marketing/demo-report";

export const metadata: Metadata = {
  title: "Sample report",
  description:
    "See a finished Preflight report before you run one: the score, the coverage, every finding with the evidence behind it, and the checks that honestly came back unknown.",
  alternates: { canonical: "/sample-report" },
  openGraph: {
    url: "/sample-report",
    title: "Sample report — Preflight",
    description:
      "A finished launch readiness report, including the findings we could not automate and said so.",
  },
};

const ANATOMY = [
  {
    icon: FileSearch,
    title: "The headline",
    body: "A score, a coverage figure and a status. The score comes only from checks that were a definite pass or fail. Coverage says how much of the site we could actually see. If coverage is too low we show no score at all, because a number would be dishonest.",
  },
  {
    icon: Layers,
    title: "The pillars",
    body: `All ${SCORED_PILLARS.length} of them, each with its own score and coverage. A pillar where we could not establish anything reads as no score — never as a zero, which would look like a failure we did not observe.`,
  },
  {
    icon: Eye,
    title: "The findings",
    body: "Sorted by what costs you most first. Each one carries what we observed, what we expected, where we saw it, why it matters in plain language, and a fix with effort sized from extra small to large.",
  },
  {
    icon: CircleQuestionMark,
    title: "The unknowns",
    body: "Shown, not hidden. Every check we could not judge appears with the reason — a missing prerequisite, an empty single-page-app shell, an optional key that is not configured.",
  },
  {
    icon: Wrench,
    title: "The fix kit",
    body: "Generated files you can apply, each with precheck, apply, verify and rollback steps, plus copy-paste prompts written for the builder that made the site.",
  },
];

export default function SampleReportPage() {
  const href: string | null = DEMO_REPORT_HREF;

  return (
    <>
      <JsonLd
        id="ld-sample"
        data={graph([
          organizationNode(),
          breadcrumbNode([
            { name: "Preflight", path: "/" },
            { name: "Sample report", path: "/sample-report" },
          ]),
        ])}
      />

      <PageHeader
        eyebrow="Sample report"
        title="Read one before you run one."
        lede={`A finished report on an example site: ${SCORED_CHECK_COUNT} checks, the evidence behind every finding, and the ones we handed back as manual tasks rather than guess at.`}
      />

      <Section width="default">
        {href !== null ? (
          <Card tone="raised">
            <CardBody className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge evidenceMode="DEMO_DATA" size="md" />
                <span className="text-sm text-ink-2">
                  {EVIDENCE_MODE_STYLES.DEMO_DATA.tooltip}
                </span>
              </div>
              <p className="text-base text-ink-2">
                This report was produced by the real scanner against a
                deliberately imperfect example site, then seeded into this
                deployment so it is always available. It is a real run of the
                pipeline, and it is labelled as seeded everywhere it appears, so
                nothing in it can be mistaken for a finding about your site.
              </p>
              <div>
                <Link
                  href={href}
                  className="inline-flex h-11 items-center gap-2 rounded-control border border-brand bg-brand px-6 text-sm font-medium text-surface shadow-card hover:border-brand-ink hover:bg-brand-ink"
                >
                  Open the sample report
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </div>
            </CardBody>
          </Card>
        ) : (
          <EmptyState
            icon={FileSearch}
            title="The sample report has not been seeded in this deployment"
            description="Reports are generated by the scanner, never written by hand, so there is nothing to show until the demo scan has been seeded. Running a scan on your own site takes about a minute and produces the same report, on your own URL."
            action={
              <Link
                href="/#scan"
                className="inline-flex h-11 items-center gap-2 rounded-control border border-brand bg-brand px-6 text-sm font-medium text-surface shadow-card hover:border-brand-ink hover:bg-brand-ink"
              >
                Scan my site instead
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            }
          />
        )}
      </Section>

      <Section tone="muted" width="default">
        <SectionHeading
          eyebrow="Anatomy"
          title="What is in a report."
          lede="Whether you open the sample or run your own, the structure is the same."
        />
        <ul className="mt-10 flex flex-col gap-3">
          {ANATOMY.map((item) => (
            <li key={item.title}>
              <Card tone="raised">
                <CardBody className="flex items-start gap-4">
                  <span
                    aria-hidden="true"
                    className="flex size-9 shrink-0 items-center justify-center rounded-control bg-brand-soft text-brand-ink"
                  >
                    <item.icon size={17} />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-ink">
                      {item.title}
                    </h2>
                    <p className="mt-1 text-sm text-ink-2">{item.body}</p>
                  </div>
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      </Section>

      <Section width="prose">
        <Alert tone="neutral" icon={Eye} title="The part most graders leave out">
          Around {MANUAL_REVIEW_TASK_COUNT} things that matter for a launch
          cannot be established by fetching a page: whether your focus ring is
          visible, whether your form submits, whether your call to action sits
          above the fold. They appear in the report as manual tasks with
          instructions and an expected result — not as invented failures, and
          not omitted so the report looks more complete than it is.
        </Alert>
        <p className="mt-6 text-sm text-ink-2">
          The reasoning behind that is written up in full on{" "}
          <Link href="/how-it-works" className="font-medium text-brand underline">
            how it works
          </Link>
          .
        </p>
      </Section>

      <CtaBand
        title="Run one on your own site"
        lede="Same pipeline, same report, your URL. It is free and it takes about a minute."
      />
    </>
  );
}
