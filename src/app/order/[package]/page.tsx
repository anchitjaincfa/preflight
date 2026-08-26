// /order/[package] — the public order form.
//
// PAYMENT IS SIMULATED. There is no card field on this page, no processor, and
// no request that could take money. The page says so above the form, the
// button says so, and the confirmation says so again.
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Alert, Card, CardBody, CardHeader } from "@/components/ui";
import { PublicOrderForm } from "@/components/console/PublicOrderForm";
import { PACKAGES, type PackageId } from "@/contracts/api";
import { formatMoney } from "@/lib/ops/format";
import { isPackageId, SIMULATED_PAYMENT_NOTICE } from "@/lib/ops/vocabulary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function generateMetadata(
  props: PageProps<"/order/[package]">,
): Promise<Metadata> {
  const { package: raw } = await props.params;
  if (!isPackageId(raw)) return { title: "Order" };
  const pkg = PACKAGES[raw];
  return {
    title: `Order ${pkg.name}`,
    description: pkg.summary,
    robots: { index: false, follow: false },
  };
}

export default async function OrderPage(props: PageProps<"/order/[package]">) {
  const { package: raw } = await props.params;
  if (!isPackageId(raw)) notFound();
  const packageId: PackageId = raw;
  const pkg = PACKAGES[packageId];

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold text-ink">{pkg.name}</h1>
        <p className="text-lg text-ink-2">{pkg.summary}</p>
        <p className="text-2xl font-semibold tabular-nums text-ink">
          {formatMoney(pkg.priceCents)}
          {pkg.cadence === "monthly" ? (
            <span className="text-base font-normal text-ink-2"> / month</span>
          ) : null}
          {pkg.slaHours === null ? null : (
            <span className="text-base font-normal text-ink-2">
              {" "}
              · {pkg.slaHours}-hour SLA
            </span>
          )}
        </p>
      </header>

      <Card>
        <CardHeader title="What you get" />
        <CardBody>
          <ul className="list-disc pl-5 text-sm text-ink-2">
            {pkg.includes.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </CardBody>
      </Card>

      <Alert tone="warning" title="This is a demo checkout">
        {SIMULATED_PAYMENT_NOTICE} We deliberately do not render a card form, because a fake card
        form on a real-looking page is indistinguishable from a phishing page.
      </Alert>

      <Card>
        <CardHeader
          title="Your brief"
          description="We validate the URL before anything is queued, and give you a private portal link the moment the order is recorded."
        />
        <CardBody>
          <PublicOrderForm initialPackage={packageId} />
        </CardBody>
      </Card>
    </main>
  );
}
