// src/app/(marketing)/pricing/page.tsx — owned by A8.
// Server component, statically prerenderable, no database access.
//
// Every price, name, SLA and inclusion is read from PACKAGES in
// @/contracts/api. There is not a single price literal on this page.

import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check, Clock, FlaskConical } from "lucide-react";
import { PACKAGES } from "@/contracts/api";
import {
  Alert,
  Badge,
  Card,
  CardBody,
  CardHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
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
  DEMO_NOTICE,
  FEATURED_PACKAGE,
  PACKAGE_ORDER,
  SCORED_CHECK_COUNT,
  formatPackagePrice,
  formatSla,
  orderHref,
} from "@/components/marketing/content";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Four packages: the audit and its fix kit, the 48-hour launch package applied for you, launch pro with AEO and conversion work, and ongoing monitoring. The scan itself is free.",
  alternates: { canonical: "/pricing" },
  openGraph: {
    url: "/pricing",
    title: "Pricing — Preflight",
    description:
      "The scan is free. The packages cover the fix plan, the applied fixes, the verified rescan and ongoing monitoring.",
  },
};

const SLA_TERMS = [
  "The clock starts when we start, not when you buy. We confirm the start in writing so there is no ambiguity about when the window opened.",
  "Within the window you get a live, optimised site and a second scan showing the before and after, not a document telling you what to do.",
  "If a fix needs something only you can give us — a domain you have not bought, a builder we cannot reach, a decision only you can make — the clock pauses there and we tell you exactly what we are waiting on.",
  "Anything we cannot verify automatically arrives as a manual task with what to do and what a pass looks like. We do not close it silently and call it done.",
];

export default function PricingPage() {
  return (
    <>
      <JsonLd
        id="ld-pricing"
        data={graph([
          organizationNode(),
          serviceNode(),
          breadcrumbNode([
            { name: "Preflight", path: "/" },
            { name: "Pricing", path: "/pricing" },
          ]),
        ])}
      />

      <PageHeader
        eyebrow="Pricing"
        title="The scan is free. You pay for the fixing."
        lede={`Running ${SCORED_CHECK_COUNT} checks and showing you the evidence costs you nothing. What you buy is the work that follows: the plan, the applied fixes, and a second scan that proves it landed.`}
      />

      <Section width="wide">
        <ul className="flex flex-col gap-6">
          {PACKAGE_ORDER.map((packageId) => {
            const pkg = PACKAGES[packageId];
            const sla = formatSla(packageId);
            const featured = packageId === FEATURED_PACKAGE;
            return (
              <li key={packageId}>
                <Card
                  id={pkg.id}
                  tone="raised"
                  className={featured ? "border-brand/40 ring-1 ring-brand/20" : ""}
                >
                  <CardHeader
                    as="h2"
                    title={
                      <span className="flex flex-wrap items-center gap-2">
                        {pkg.name}
                        {featured ? (
                          <Badge tone="brand" icon={null}>
                            Most chosen
                          </Badge>
                        ) : null}
                      </span>
                    }
                    description={pkg.summary}
                    actions={
                      <div className="text-right">
                        <p className="text-2xl font-semibold tabular-nums text-ink">
                          {formatPackagePrice(packageId)}
                        </p>
                        <p className="text-xs text-ink-2">
                          {pkg.cadence === "monthly"
                            ? "billed monthly, cancel any time"
                            : "one-off"}
                        </p>
                      </div>
                    }
                  />
                  <CardBody className="flex flex-col gap-5">
                    {sla !== null ? (
                      <p className="flex items-center gap-1.5 text-sm font-medium text-accent-ink">
                        <Clock size={15} aria-hidden="true" />
                        Delivered {sla} of us starting
                      </p>
                    ) : (
                      <p className="flex items-center gap-1.5 text-sm text-ink-2">
                        <Clock size={15} aria-hidden="true" />
                        Ongoing. No delivery deadline, because there is no
                        one-off delivery.
                      </p>
                    )}

                    <div>
                      <h3 className="text-sm font-semibold text-ink">
                        What is included
                      </h3>
                      <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {pkg.includes.map((item) => (
                          <li
                            key={item}
                            className="flex items-start gap-2 text-sm text-ink-2"
                          >
                            <Check
                              size={15}
                              aria-hidden="true"
                              className="mt-0.5 shrink-0 text-pass"
                            />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <Link
                        href={orderHref(pkg.id)}
                        className={
                          featured
                            ? "inline-flex h-11 items-center gap-2 rounded-control border border-brand bg-brand px-6 text-sm font-medium text-surface shadow-card hover:border-brand-ink hover:bg-brand-ink"
                            : "inline-flex h-11 items-center gap-2 rounded-control border border-line bg-surface px-6 text-sm font-medium text-ink shadow-card hover:border-line-strong hover:bg-surface-2"
                        }
                      >
                        {pkg.cadence === "monthly"
                          ? `Start ${pkg.name}`
                          : `Choose ${pkg.name}`}
                        <ArrowRight size={15} aria-hidden="true" />
                      </Link>
                    </div>
                  </CardBody>
                </Card>
              </li>
            );
          })}
        </ul>
      </Section>

      {/* Comparison ------------------------------------------------------ */}
      <Section tone="muted" width="wide">
        <SectionHeading
          eyebrow="Side by side"
          title="What each one costs and how fast it lands."
        />
        <div className="mt-8">
          <Table
            caption="Preflight packages compared by price, billing, delivery and number of listed inclusions"
            captionHidden
            className="rounded-card border border-line bg-surface"
          >
            <TableHead>
              <TableRow>
                <TableHeaderCell>Package</TableHeaderCell>
                <TableHeaderCell>Price</TableHeaderCell>
                <TableHeaderCell>Billing</TableHeaderCell>
                <TableHeaderCell>Delivery</TableHeaderCell>
                <TableHeaderCell>Inclusions</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {PACKAGE_ORDER.map((packageId) => {
                const pkg = PACKAGES[packageId];
                const sla = formatSla(packageId);
                return (
                  <TableRow key={packageId}>
                    <TableCell>
                      <Link
                        href={`#${pkg.id}`}
                        className="font-medium text-brand underline"
                      >
                        {pkg.name}
                      </Link>
                    </TableCell>
                    <TableCell>{formatPackagePrice(packageId)}</TableCell>
                    <TableCell>
                      {pkg.cadence === "monthly" ? "Monthly" : "One-off"}
                    </TableCell>
                    <TableCell>{sla ?? "Ongoing"}</TableCell>
                    <TableCell>{pkg.includes.length} listed</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </Section>

      {/* SLA ------------------------------------------------------------- */}
      <Section width="prose">
        <SectionHeading
          eyebrow="The 48 hours"
          title="What the deadline actually means."
          lede="A delivery promise is only worth something if the terms are written down before you buy."
        />
        <ul className="mt-8 flex flex-col gap-3">
          {SLA_TERMS.map((term) => (
            <li
              key={term}
              className="flex items-start gap-3 rounded-card border border-line bg-surface px-5 py-4 text-sm text-ink-2"
            >
              <Clock
                size={16}
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-accent-ink"
              />
              <span>{term}</span>
            </li>
          ))}
        </ul>
      </Section>

      {/* Prototype disclosure -------------------------------------------- */}
      <Section tone="muted" width="prose">
        <Alert tone="warning" icon={FlaskConical} title="About this deployment">
          <p>{DEMO_NOTICE}</p>
          <p className="mt-2">
            Choosing a package here creates an order record and a customer
            portal so you can see the whole flow end to end. It does not take a
            payment, it does not ask for card details, and nothing is charged.
            Treat the prices above as the intended commercial model rather than
            as a live checkout.
          </p>
        </Alert>
        <p className="mt-6 text-sm text-ink-2">
          The scanner is the part that is completely real. Everything a report
          says about your site was genuinely observed on your site.{" "}
          <Link href="/how-it-works" className="font-medium text-brand underline">
            Here is exactly how
          </Link>
          .
        </p>
      </Section>

      <CtaBand
        title="Start with the free scan"
        lede="You do not have to decide anything now. Run the scan, read the evidence, then choose."
      />
    </>
  );
}
