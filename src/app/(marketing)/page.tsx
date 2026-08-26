// src/app/(marketing)/page.tsx — the landing page. Owned by A8.
// Server component, statically prerenderable, no database access.

import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  BotOff,
  ChartNoAxesColumn,
  EyeOff,
  FileSearch,
  Globe,
  Image as ImageIcon,
  ShieldOff,
  SquareArrowOutUpRight,
} from "lucide-react";
import { PACKAGES } from "@/contracts/api";
import { Alert, Badge, Card, CardBody } from "@/components/ui";
import { CtaBand } from "@/components/marketing/CtaBand";
import { FaqList } from "@/components/marketing/FaqList";
import {
  JsonLd,
  graph,
  organizationNode,
  serviceNode,
  websiteNode,
} from "@/components/marketing/JsonLd";
import { PillarGrid } from "@/components/marketing/PillarGrid";
import { PricingCards } from "@/components/marketing/PricingCards";
import { ScanForm } from "@/components/marketing/ScanForm";
import { Section, SectionHeading } from "@/components/marketing/Section";
import {
  ALWAYS_RUN_CHECK_COUNT,
  DEMO_NOTICE,
  FAQ,
  FAQ_TEASER_IDS,
  FEATURED_PACKAGE,
  MARKET_CONTEXT,
  OPTIONAL_PROVIDER_CHECK_COUNT,
  PIPELINE,
  SCORED_CHECK_COUNT,
  SCORED_PILLARS,
  formatPackagePrice,
} from "@/components/marketing/content";
import { DEMO_REPORT_HREF } from "@/components/marketing/demo-report";

export const metadata: Metadata = {
  title: {
    absolute: "Preflight — The 48-hour launch service for AI-built websites",
  },
  description:
    "Your site is live. Preflight checks whether it is actually launched: indexable, measured, secure, shareable and findable by AI answer engines. Around 100 evidence-backed checks, then a live, optimised site in 48 hours.",
  alternates: { canonical: "/" },
  openGraph: {
    url: "/",
    title: "Preflight — The 48-hour launch service for AI-built websites",
    description:
      "Paste your URL. We run around 100 evidence-backed checks across eleven pillars, show the proof behind every finding, and get the site launch-ready in 48 hours.",
  },
};

const SKIPPED = [
  {
    icon: EyeOff,
    title: "Search engines are told to stay out",
    body: "A single noindex directive or a stray Disallow in robots.txt, often left over from a preview, and you are invisible no matter how good the page is.",
  },
  {
    icon: ChartNoAxesColumn,
    title: "Nothing is measuring anything",
    body: "No analytics, no Search Console. You cannot tell whether anyone visited, where they came from, or which page lost them.",
  },
  {
    icon: ImageIcon,
    title: "Links to you look broken",
    body: "No Open Graph tags and no share image, so the link you paste into a group chat or a post renders as a grey rectangle with a URL under it.",
  },
  {
    icon: BotOff,
    title: "AI answer engines cannot tell what you do",
    body: "No structured data, no llms.txt, and sometimes a robots.txt that blocks GPTBot and ClaudeBot outright. You are absent from the place people increasingly ask first.",
  },
  {
    icon: ShieldOff,
    title: "The security headers are simply absent",
    body: "Not because you did anything wrong — because nothing in the build flow ever asked. Every scanner a customer or a partner runs will notice.",
  },
  {
    icon: Globe,
    title: "You are still on a builder subdomain",
    body: "It works, and it is fine as a start. It just does not read as a company to the person deciding whether to trust you with a credit card.",
  },
];

const PROOF_POINTS = [
  {
    title: "Evidence, not adjectives",
    body: "Every finding shows what we observed, what we expected, and where. If we cannot show you the proof, we do not make the claim.",
  },
  {
    title: "Unknown is an allowed answer",
    body: "When we cannot establish something, we say Unknown. It lowers our coverage — how much of your site we could see — and never your score.",
  },
  {
    title: "Sampled means sampled",
    body: "We say \"no failures in the 10 links we sampled\", never \"no broken links\". The sample size is written into the finding itself.",
  },
  {
    title: "Everything we ship is reversible",
    body: "Artifacts are additive and carry precheck, apply, verify and rollback steps. A generated policy always ships in report-only mode.",
  },
];

export default function LandingPage() {
  const teaser = FAQ_TEASER_IDS.map((id) =>
    FAQ.find((entry) => entry.id === id),
  ).filter((entry): entry is (typeof FAQ)[number] => entry !== undefined);

  const featured = PACKAGES[FEATURED_PACKAGE];

  return (
    <>
      <JsonLd
        id="ld-home"
        data={graph([organizationNode(), websiteNode(), serviceNode()])}
      />

      {/* Hero ------------------------------------------------------------ */}
      <section id="scan" className="px-4 pt-16 pb-14 sm:px-6 sm:pt-24 sm:pb-20">
        <div className="mx-auto w-full max-w-3xl">
          <Badge tone="brand" icon={BadgeCheck}>
            {SCORED_CHECK_COUNT} checks &middot; {SCORED_PILLARS.length} pillars
          </Badge>

          <h1 className="mt-5 text-3xl sm:text-4xl">
            Your site is live. But is it{" "}
            <span className="text-brand">launched</span>?
          </h1>

          <p className="mt-4 text-lg text-ink-2">
            You built something real and you shipped it. The part nobody
            mentions is the last mile: being indexable, measurable, secure,
            shareable and legible to AI answer engines. Paste your URL and we
            will show you exactly where you stand, with the proof behind every
            line.
          </p>

          <div className="mt-8">
            <ScanForm
              hint="Paste it exactly as it appears in your browser. A builder subdomain is fine."
            />
          </div>

          <p className="mt-6 text-sm text-ink-2">
            {DEMO_REPORT_HREF === null ? (
              <>
                Prefer to see the output first?{" "}
                <Link
                  href="/sample-report"
                  className="font-medium text-brand underline"
                >
                  Look at a sample report
                </Link>
                .
              </>
            ) : (
              <>
                Prefer to see the output first?{" "}
                <Link
                  href="/sample-report"
                  className="font-medium text-brand underline"
                >
                  Read a real report end to end
                </Link>
                .
              </>
            )}
          </p>
        </div>
      </section>

      {/* The problem ----------------------------------------------------- */}
      <Section tone="muted" width="wide">
        <SectionHeading
          eyebrow="The last mile"
          title="Deploying got easy. Launching did not."
          lede="These are the six things we find over and over. None of them is a mistake you made. They are the steps that live outside the build tool, so nothing ever prompted you to do them."
        />
        <ul className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {SKIPPED.map((item) => (
            <li key={item.title}>
              <Card tone="raised" className="h-full">
                <CardBody className="flex h-full flex-col gap-2">
                  <span
                    aria-hidden="true"
                    className="flex size-9 items-center justify-center rounded-control bg-critical-soft text-critical"
                  >
                    <item.icon size={17} />
                  </span>
                  <h3 className="mt-1 text-base font-semibold text-ink">
                    {item.title}
                  </h3>
                  <p className="text-sm text-ink-2">{item.body}</p>
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>

        <div className="mt-10 rounded-card border border-line bg-surface p-5 sm:p-6">
          <h3 className="text-base font-semibold text-ink">
            {MARKET_CONTEXT.heading}
          </h3>
          <ul className="mt-3 flex flex-col gap-2">
            {MARKET_CONTEXT.points.map((point) => (
              <li key={point} className="flex items-start gap-2 text-sm text-ink-2">
                <span
                  aria-hidden="true"
                  className="mt-2 size-1.5 shrink-0 rounded-pill bg-ink-3"
                />
                <span>{point}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 border-t border-line pt-3 text-xs text-ink-3">
            {MARKET_CONTEXT.attribution}
          </p>
        </div>
      </Section>

      {/* Pillars --------------------------------------------------------- */}
      <Section width="wide">
        <SectionHeading
          eyebrow="What we check"
          title={`${SCORED_CHECK_COUNT} checks across ${SCORED_PILLARS.length} pillars`}
          lede={`${ALWAYS_RUN_CHECK_COUNT} of them run on every scan. The remaining ${OPTIONAL_PROVIDER_CHECK_COUNT} depend on an optional third-party key, and when it is not configured they are reported as such rather than guessed.`}
        />
        <div className="mt-10">
          <PillarGrid />
        </div>
        <p className="mt-6 text-sm text-ink-2">
          We also fingerprint which builder made the site. That one is
          diagnostic: it tunes the fix prompts you get, and carries no score
          weight at all.
        </p>
      </Section>

      {/* How it works ---------------------------------------------------- */}
      <Section tone="muted" width="wide">
        <SectionHeading
          eyebrow="How it works"
          title="Scan, report, we fix it, verified rescan."
          lede="Four steps. The fourth is the one that matters: we run the whole thing again so you can see the difference rather than take our word for it."
        />
        <ol className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PIPELINE.map((stage) => (
            <li key={stage.step}>
              <Card tone="raised" className="h-full">
                <CardBody className="flex h-full flex-col gap-2">
                  <span className="text-xs font-semibold tabular-nums text-brand">
                    {stage.step}
                  </span>
                  <h3 className="text-base font-semibold text-ink">
                    {stage.title}
                  </h3>
                  <p className="text-sm text-ink-2">{stage.summary}</p>
                </CardBody>
              </Card>
            </li>
          ))}
        </ol>
        <p className="mt-8">
          <Link
            href="/how-it-works"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-brand underline"
          >
            Read the whole pipeline, including what we refuse to claim
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </p>
      </Section>

      {/* Honesty --------------------------------------------------------- */}
      <Section width="default">
        <SectionHeading
          eyebrow="Why you can trust the number"
          title="A report you can hand to a developer without embarrassment."
          lede="Most site graders exist to frighten you into buying something. This one is built so a sceptical engineer can check our work."
        />
        <ul className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {PROOF_POINTS.map((point) => (
            <li key={point.title}>
              <Card tone="muted" className="h-full">
                <CardBody className="flex h-full flex-col gap-1.5">
                  <h3 className="text-base font-semibold text-ink">
                    {point.title}
                  </h3>
                  <p className="text-sm text-ink-2">{point.body}</p>
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>

        <div className="mt-8">
          <Alert
            tone="neutral"
            icon={FileSearch}
            title="See it on a real report"
            actions={
              <Link
                href="/sample-report"
                className="inline-flex h-9 items-center gap-1.5 rounded-control border border-line bg-surface px-3 text-sm font-medium text-ink shadow-card hover:bg-surface-2"
              >
                Sample report
                <SquareArrowOutUpRight size={14} aria-hidden="true" />
              </Link>
            }
          >
            A full report with the score, the coverage, the findings and the
            evidence behind each one — including the checks that came back
            Unknown.
          </Alert>
        </div>
      </Section>

      {/* Pricing preview -------------------------------------------------- */}
      <Section tone="muted" width="wide">
        <SectionHeading
          eyebrow="Pricing"
          title="The scan is free. The fixing is what you pay for."
          lede={`Most people take the ${featured.name} at ${formatPackagePrice(FEATURED_PACKAGE)}: everything in the audit, applied for you, and proved by a second scan.`}
        />
        <div className="mt-10">
          <PricingCards compact />
        </div>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
          <Link
            href="/pricing"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-brand underline"
          >
            Compare everything that is included
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
          <p className="text-xs text-ink-3">{DEMO_NOTICE}</p>
        </div>
      </Section>

      {/* FAQ teaser ------------------------------------------------------ */}
      <Section width="prose">
        <SectionHeading
          eyebrow="Before you paste a URL"
          title="The four questions everybody asks first."
        />
        <div className="mt-8">
          <FaqList entries={teaser} openFirst />
        </div>
        <p className="mt-6">
          <Link
            href="/faq"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-brand underline"
          >
            All {FAQ.length} questions
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </p>
      </Section>

      <CtaBand />
    </>
  );
}
