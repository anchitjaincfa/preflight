// src/components/marketing/PricingCards.tsx — the four packages.
// Owned by A8. Server component.
//
// PACKAGES in @/contracts/api is the single source of truth for names, prices,
// SLAs and inclusions. Nothing here may restate any of them as a literal.

import Link from "next/link";
import { Check, Clock } from "lucide-react";
import { PACKAGES, type PackageId } from "@/contracts/api";
import { Badge, Card, CardBody, CardFooter } from "@/components/ui";
import {
  FEATURED_PACKAGE,
  PACKAGE_ORDER,
  formatPackagePrice,
  formatSla,
  orderHref,
} from "./content";

function PackageCard({
  packageId,
  compact,
}: {
  readonly packageId: PackageId;
  readonly compact: boolean;
}) {
  const pkg = PACKAGES[packageId];
  const featured = packageId === FEATURED_PACKAGE;
  const sla = formatSla(packageId);
  const includes = compact ? pkg.includes.slice(0, 4) : pkg.includes;
  const hiddenCount = pkg.includes.length - includes.length;

  return (
    <Card
      id={pkg.id}
      tone="raised"
      className={
        featured ? "h-full border-brand/40 ring-1 ring-brand/20" : "h-full"
      }
    >
      <CardBody className="flex h-full flex-col gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold text-ink">{pkg.name}</h3>
            {featured ? (
              <Badge tone="brand" icon={null}>
                Most chosen
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 text-sm text-ink-2">{pkg.summary}</p>
        </div>

        <p className="flex items-baseline gap-1.5">
          <span className="text-3xl font-semibold tabular-nums text-ink">
            {formatPackagePrice(packageId)}
          </span>
          <span className="text-sm text-ink-2">
            {pkg.cadence === "monthly" ? "billed monthly" : "one-off"}
          </span>
        </p>

        {sla !== null ? (
          <p className="flex items-center gap-1.5 text-sm font-medium text-accent-ink">
            <Clock size={14} aria-hidden="true" />
            Delivered {sla}
          </p>
        ) : null}

        <ul className="flex flex-col gap-2">
          {includes.map((item) => (
            <li key={item} className="flex items-start gap-2 text-sm text-ink-2">
              <Check
                size={15}
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-pass"
              />
              <span>{item}</span>
            </li>
          ))}
        </ul>

        {hiddenCount > 0 ? (
          <p className="text-sm text-ink-3">
            and {hiddenCount} more &mdash;{" "}
            <Link href={`/pricing#${pkg.id}`} className="text-brand underline">
              see the full list
            </Link>
          </p>
        ) : null}
      </CardBody>

      <CardFooter>
        <Link
          href={orderHref(pkg.id)}
          className={
            featured
              ? "inline-flex h-10 w-full items-center justify-center rounded-control border border-brand bg-brand px-4 text-sm font-medium text-surface shadow-card hover:border-brand-ink hover:bg-brand-ink"
              : "inline-flex h-10 w-full items-center justify-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink shadow-card hover:border-line-strong hover:bg-surface-2"
          }
        >
          {pkg.cadence === "monthly"
            ? `Start ${pkg.name.toLowerCase()}`
            : `Choose ${pkg.name}`}
        </Link>
      </CardFooter>
    </Card>
  );
}

export interface PricingCardsProps {
  /** Truncates the inclusion lists — for the landing page preview. */
  readonly compact?: boolean;
  readonly only?: readonly PackageId[];
}

export function PricingCards({ compact = false, only }: PricingCardsProps) {
  const ids = only ?? PACKAGE_ORDER;
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {ids.map((packageId) => (
        <li key={packageId}>
          <PackageCard packageId={packageId} compact={compact} />
        </li>
      ))}
    </ul>
  );
}
