// src/app/(marketing)/faq/page.tsx — owned by A8.
// Server component, statically prerenderable, no database access.
//
// The answers rendered here and the FAQPage JSON-LD both read from the same
// FAQ array, so the structured data can never drift from the visible page.
// That is exactly what our own AEO-002 check looks for.

import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CtaBand } from "@/components/marketing/CtaBand";
import { FaqList } from "@/components/marketing/FaqList";
import {
  JsonLd,
  breadcrumbNode,
  faqNode,
  graph,
  organizationNode,
} from "@/components/marketing/JsonLd";
import { PageHeader, Section } from "@/components/marketing/Section";
import { FAQ } from "@/components/marketing/content";

export const metadata: Metadata = {
  title: "FAQ",
  description:
    "Is it safe to run on my site? Do you need my password? What do you actually change? Will you break it? Straight answers to what people ask before running a scan.",
  alternates: { canonical: "/faq" },
  openGraph: {
    url: "/faq",
    title: "FAQ — Preflight",
    description:
      "Straight answers about safety, access, what we change, and what we refuse to claim.",
  },
};

export default function FaqPage() {
  return (
    <>
      <JsonLd
        id="ld-faq"
        data={graph([
          organizationNode(),
          faqNode(FAQ),
          breadcrumbNode([
            { name: "Preflight", path: "/" },
            { name: "FAQ", path: "/faq" },
          ]),
        ])}
      />

      <PageHeader
        eyebrow="FAQ"
        title="The questions people actually ask."
        lede="Mostly about safety and access, which is the right instinct. Nothing here is hedged."
      />

      <Section width="prose">
        <FaqList entries={FAQ} openFirst headingLevel="h2" />

        <div className="mt-10 rounded-card border border-line bg-surface-2 px-5 py-4">
          <h2 className="text-base font-semibold text-ink">
            Something not answered here?
          </h2>
          <p className="mt-1.5 text-sm text-ink-2">
            The two pages that answer nearly everything else are{" "}
            <Link
              href="/how-it-works"
              className="font-medium text-brand underline"
            >
              how it works
            </Link>
            , which covers the pipeline and the claims we refuse to make, and{" "}
            <Link href="/pricing" className="font-medium text-brand underline">
              pricing
            </Link>
            , which spells out what the 48-hour deadline actually commits us to.
            If you would rather just look at the output, there is a{" "}
            <Link
              href="/sample-report"
              className="font-medium text-brand underline"
            >
              sample report
            </Link>
            .
          </p>
          <p className="mt-4">
            <Link
              href="/docs/api"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-brand underline"
            >
              Building something on top of this? There is an API
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </p>
        </div>
      </Section>

      <CtaBand />
    </>
  );
}
