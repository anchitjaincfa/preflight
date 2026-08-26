// src/app/(marketing)/how-it-works/page.tsx — owned by A8.
// Server component, statically prerenderable, no database access.
//
// This page is the trust builder. The section on what we deliberately do NOT
// claim is the most important thing on the marketing site: it is the reason a
// sceptical reader believes the rest.

import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Eye,
  FlaskConical,
  KeyRound,
  Layers,
  ScanLine,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  BLOCKED_SCORE_CAP,
  COVERAGE_INSUFFICIENT,
  PILLAR_WEIGHTS,
  RULESET_ID,
  RULESET_SEMVER,
} from "@/contracts/ruleset";
import { EVIDENCE_MODE_ORDER, EVIDENCE_MODE_STYLES } from "@/contracts/design";
import { SCAN_BUDGET } from "@/contracts/jobs";
import { Alert, Badge, Card, CardBody, CardHeader } from "@/components/ui";
import { CtaBand } from "@/components/marketing/CtaBand";
import {
  JsonLd,
  breadcrumbNode,
  graph,
  organizationNode,
  serviceNode,
} from "@/components/marketing/JsonLd";
import { PageHeader, Section, SectionHeading } from "@/components/marketing/Section";
import {
  ALWAYS_RUN_CHECK_COUNT,
  MANUAL_REVIEW_EXAMPLES,
  OPTIONAL_PROVIDER_CHECK_COUNT,
  PIPELINE,
  REFUSED_CLAIMS,
  SCORED_CHECK_COUNT,
  SCORED_PILLARS,
  TOTAL_CHECK_COUNT,
} from "@/components/marketing/content";

export const metadata: Metadata = {
  title: "How it works",
  description:
    "The Preflight pipeline end to end: a bounded, read-only scan, deterministic checks over the captured evidence, applied fixes, and a verified rescan. Including the things we deliberately refuse to claim.",
  alternates: { canonical: "/how-it-works" },
  openGraph: {
    url: "/how-it-works",
    title: "How it works — Preflight",
    description:
      "A bounded read-only scan, deterministic checks over captured evidence, and an explicit list of the claims we refuse to make.",
  },
};

const MAX_REQUESTS = SCAN_BUDGET.requests;
const MAX_DECODED_MIB = Math.round(SCAN_BUDGET.decodedBytes / (1024 * 1024));

export default function HowItWorksPage() {
  return (
    <>
      <JsonLd
        id="ld-how"
        data={graph([
          organizationNode(),
          serviceNode(),
          breadcrumbNode([
            { name: "Preflight", path: "/" },
            { name: "How it works", path: "/how-it-works" },
          ]),
        ])}
      />

      <PageHeader
        eyebrow="How it works"
        title="What happens between pasting a URL and having a launched site."
        lede={`Four stages, ${TOTAL_CHECK_COUNT} checks, and a rule we do not bend: if we cannot show you the evidence, we do not make the claim.`}
      />

      {/* Pipeline -------------------------------------------------------- */}
      <Section width="default">
        <ol className="flex flex-col gap-6">
          {PIPELINE.map((stage) => (
            <li key={stage.step}>
              <Card tone="raised">
                <CardHeader
                  as="h2"
                  title={
                    <span className="flex items-baseline gap-3">
                      <span className="text-sm font-semibold tabular-nums text-brand">
                        {stage.step}
                      </span>
                      {stage.title}
                    </span>
                  }
                  description={stage.summary}
                />
                <CardBody>
                  <ul className="flex flex-col gap-3">
                    {stage.detail.map((line) => (
                      <li
                        key={line}
                        className="flex items-start gap-2.5 text-sm text-ink-2"
                      >
                        <span
                          aria-hidden="true"
                          className="mt-2 size-1.5 shrink-0 rounded-pill bg-brand/60"
                        />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </CardBody>
              </Card>
            </li>
          ))}
        </ol>
      </Section>

      {/* The scan is bounded --------------------------------------------- */}
      <Section tone="muted" width="default">
        <SectionHeading
          eyebrow="What the scanner does to your site"
          title="Read-only, bounded, and it stops whether or not it has finished."
          lede="You are letting a stranger's software touch your site. Here is the whole of what it is allowed to do."
        />
        <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Card tone="raised">
            <CardBody className="flex flex-col gap-2">
              <span
                aria-hidden="true"
                className="flex size-9 items-center justify-center rounded-control bg-pass-soft text-pass"
              >
                <ShieldCheck size={17} />
              </span>
              <h3 className="mt-1 text-base font-semibold text-ink">
                Only GET, only public pages
              </h3>
              <p className="text-sm text-ink-2">
                We never log in, never submit a form, never send anything that
                could change your data. It is the behaviour of a well-mannered
                search crawler, with a much smaller appetite.
              </p>
            </CardBody>
          </Card>
          <Card tone="raised">
            <CardBody className="flex flex-col gap-2">
              <span
                aria-hidden="true"
                className="flex size-9 items-center justify-center rounded-control bg-brand-soft text-brand-ink"
              >
                <Layers size={17} />
              </span>
              <h3 className="mt-1 text-base font-semibold text-ink">
                Hard caps, not good intentions
              </h3>
              <p className="text-sm text-ink-2">
                Around {MAX_REQUESTS} requests and roughly {MAX_DECODED_MIB} MiB
                decoded for the entire scan, with a separate budget per step.
                When a budget runs out the step stops and reports what it did
                see, rather than quietly continuing.
              </p>
            </CardBody>
          </Card>
          <Card tone="raised">
            <CardBody className="flex flex-col gap-2">
              <span
                aria-hidden="true"
                className="flex size-9 items-center justify-center rounded-control bg-brand-soft text-brand-ink"
              >
                <ScanLine size={17} />
              </span>
              <h3 className="mt-1 text-base font-semibold text-ink">
                One fetcher, and it fails closed
              </h3>
              <p className="text-sm text-ink-2">
                Every outbound request goes through a single fetcher that
                refuses private and internal addresses, revalidates each
                redirect hop, strips credentials when an origin changes, and
                aborts on an oversized or over-compressed body. That is why we
                refuse to scan localhost even when you ask nicely.
              </p>
            </CardBody>
          </Card>
          <Card tone="raised">
            <CardBody className="flex flex-col gap-2">
              <span
                aria-hidden="true"
                className="flex size-9 items-center justify-center rounded-control bg-brand-soft text-brand-ink"
              >
                <FlaskConical size={17} />
              </span>
              <h3 className="mt-1 text-base font-semibold text-ink">
                Checks never touch the network
              </h3>
              <p className="text-sm text-ink-2">
                Collection and judgement are separate. The checks are pure
                functions of the captured snapshot, so the same snapshot always
                produces the same report — no result that changes because you
                refreshed.
              </p>
            </CardBody>
          </Card>
        </div>
      </Section>

      {/* Evidence model --------------------------------------------------- */}
      <Section width="default">
        <SectionHeading
          eyebrow="The evidence model"
          title="Every finding says how we know."
          lede="Five modes. A reader can tell at a glance whether something was observed directly, inferred from a sample, or never checked automatically at all."
        />
        <ul className="mt-10 flex flex-col gap-3">
          {EVIDENCE_MODE_ORDER.map((mode) => {
            const style = EVIDENCE_MODE_STYLES[mode];
            return (
              <li
                key={mode}
                className="flex flex-col gap-2 rounded-card border border-line bg-surface px-5 py-4 sm:flex-row sm:items-start sm:gap-4"
              >
                <div className="shrink-0">
                  <Badge evidenceMode={mode} size="md" />
                </div>
                <p className="text-sm text-ink-2">{style.tooltip}</p>
              </li>
            );
          })}
        </ul>

        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Card tone="muted">
            <CardBody className="flex flex-col gap-1.5">
              <h3 className="text-base font-semibold text-ink">
                Unknown lowers coverage, never your score
              </h3>
              <p className="text-sm text-ink-2">
                Your score is calculated only from checks that came back as a
                definite pass or fail. Coverage is the separate number that says
                how much of your site we were actually able to see. Below{" "}
                {COVERAGE_INSUFFICIENT}% coverage we stop showing a score
                entirely, because at that point a number would be a guess.
              </p>
            </CardBody>
          </Card>
          <Card tone="muted">
            <CardBody className="flex flex-col gap-1.5">
              <h3 className="text-base font-semibold text-ink">
                Only a confirmed blocker caps the headline
              </h3>
              <p className="text-sm text-ink-2">
                A blocker we directly observed — a live noindex, a robots.txt
                disallowing everything, a failed certificate — caps the headline
                at {BLOCKED_SCORE_CAP} and marks the site blocked. Something we
                merely suspect never does that. Suspicion is not evidence.
              </p>
            </CardBody>
          </Card>
        </div>

        <p className="mt-6 text-sm text-ink-2">
          The scoring model is fixed and versioned as{" "}
          <code className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-xs">
            {RULESET_ID} {RULESET_SEMVER}
          </code>
          . {SCORED_PILLARS.length} pillars carry weight and those weights sum
          to {Object.values(PILLAR_WEIGHTS).reduce((a, b) => a + b, 0)}. Two
          scans are only ever compared when the ruleset, the profile and the
          evidence schema all match, so a change in our parser can never be
          shown to you as a change in your site.
        </p>
      </Section>

      {/* What we do not claim --------------------------------------------- */}
      <Section tone="muted" width="default">
        <SectionHeading
          eyebrow="The important part"
          title="What we deliberately do not claim."
          lede="Most site graders inflate their findings, because a longer list of problems sells more. We publish our blind spots instead — a tool that admits what it cannot see is the only kind whose findings are worth acting on."
        />

        <div className="mt-10">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-ink">
            <Eye size={18} aria-hidden="true" className="text-warning" />
            Needs a human in a browser
          </h3>
          <p className="mt-2 max-w-2xl text-sm text-ink-2">
            One HTTP request cannot see rendered pixels, run your JavaScript, or
            press a key. These come back to you as manual tasks, each with what
            to do and what a pass looks like — never as an invented failure.
          </p>
          <ul className="mt-5 flex flex-col gap-3">
            {MANUAL_REVIEW_EXAMPLES.map((item) => (
              <li
                key={item.claim}
                className="rounded-card border border-line bg-surface px-5 py-4"
              >
                <p className="flex items-start gap-2 text-sm font-medium text-ink">
                  <X
                    size={15}
                    aria-hidden="true"
                    className="mt-1 shrink-0 text-blocker"
                  />
                  <span>
                    We will not tell you:{" "}
                    <span className="font-normal italic">
                      &ldquo;{item.claim}&rdquo;
                    </span>
                  </span>
                </p>
                <p className="mt-1.5 pl-[23px] text-sm text-ink-2">
                  {item.instead}
                </p>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-12">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-ink">
            <KeyRound size={18} aria-hidden="true" className="text-unknown" />
            Out of reach even with a browser
          </h3>
          <p className="mt-2 max-w-2xl text-sm text-ink-2">
            These need access, jurisdiction or time that no scanner has. We do
            not make these claims at all, at any price.
          </p>
          <ul className="mt-5 flex flex-col gap-3">
            {REFUSED_CLAIMS.map((item) => (
              <li
                key={item.claim}
                className="rounded-card border border-line bg-surface px-5 py-4"
              >
                <p className="flex items-start gap-2 text-sm font-medium text-ink">
                  <X
                    size={15}
                    aria-hidden="true"
                    className="mt-1 shrink-0 text-blocker"
                  />
                  <span>
                    We will not tell you:{" "}
                    <span className="font-normal italic">
                      &ldquo;{item.claim}&rdquo;
                    </span>
                  </span>
                </p>
                <p className="mt-1.5 pl-[23px] text-sm text-ink-2">
                  {item.instead}
                </p>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-10">
          <Alert tone="info" icon={KeyRound} title="Optional providers are optional">
            {ALWAYS_RUN_CHECK_COUNT} of the {TOTAL_CHECK_COUNT} checks run on
            every scan with nothing configured. The other{" "}
            {OPTIONAL_PROVIDER_CHECK_COUNT} depend on a third-party key — Google
            PageSpeed for lab performance metrics, and a language model for the
            content-clarity review. When a key is absent, those checks say so
            and lower your coverage. They never become a finding about your
            site, and none of the language-model checks can move your score.
          </Alert>
        </div>
      </Section>

      {/* What you get ----------------------------------------------------- */}
      <Section width="default">
        <SectionHeading
          eyebrow="What lands in your hands"
          title="A report, a fix kit, and proof it worked."
        />
        <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card tone="raised">
            <CardBody className="flex flex-col gap-1.5">
              <h3 className="text-base font-semibold text-ink">The report</h3>
              <p className="text-sm text-ink-2">
                {SCORED_CHECK_COUNT} scored checks across{" "}
                {SCORED_PILLARS.length} pillars, each with a score and a
                coverage figure, and every finding carrying the evidence that
                produced it. It prints cleanly, so you can hand a developer a
                PDF.
              </p>
            </CardBody>
          </Card>
          <Card tone="raised">
            <CardBody className="flex flex-col gap-1.5">
              <h3 className="text-base font-semibold text-ink">The fix kit</h3>
              <p className="text-sm text-ink-2">
                Generated files, not advice: robots.txt, sitemap, llms.txt,
                JSON-LD, security headers, meta and Open Graph tags — all built
                against what we found on your site, all additive, all carrying
                precheck, apply, verify and rollback steps.
              </p>
            </CardBody>
          </Card>
          <Card tone="raised">
            <CardBody className="flex flex-col gap-1.5">
              <h3 className="text-base font-semibold text-ink">The proof</h3>
              <p className="text-sm text-ink-2">
                A second scan after the work, compared against the first, and
                only compared when the two are genuinely comparable. You see
                what resolved, what regressed, and the delta per pillar.
              </p>
            </CardBody>
          </Card>
        </div>

        <p className="mt-8">
          <Link
            href="/sample-report"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-brand underline"
          >
            See what a finished report looks like
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </p>
      </Section>

      <CtaBand />
    </>
  );
}
