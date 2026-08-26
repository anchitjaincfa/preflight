// src/components/marketing/JsonLd.tsx — structured data for our own site.
// Owned by A8. Server-only: it reads publicEnv, which imports "server-only".
//
// We sell AEO. A site that sells AEO and ships no structured data of its own
// would fail its own AEO-001/AEO-002 checks, so this is dogfooding, not
// decoration. Everything emitted here is true: no aggregateRating, no review
// count, no offer we cannot honour.

import { publicEnv } from "@/contracts/env";
import { PACKAGES } from "@/contracts/api";
import { FAQ, PACKAGE_ORDER, type FaqEntry } from "./content";

const APP_URL = publicEnv.appUrl;

/** Escapes the one sequence that can break out of a <script> element. */
function serialize(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export interface JsonLdProps {
  /** One JSON-LD node, or several. Rendered as a single @graph. */
  readonly data: unknown;
  /** Distinguishes multiple blocks on one page in the DOM. */
  readonly id?: string;
}

export function JsonLd({ data, id }: JsonLdProps) {
  return (
    <script
      id={id}
      type="application/ld+json"
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: serialize(data) }}
    />
  );
}

const ORGANIZATION_ID = `${APP_URL}/#organization`;
const WEBSITE_ID = `${APP_URL}/#website`;

export function organizationNode(): unknown {
  return {
    "@type": "Organization",
    "@id": ORGANIZATION_ID,
    name: "Preflight",
    url: APP_URL,
    description:
      "Preflight audits and launches websites built with AI builders such as Lovable, v0, Bolt and Replit: around 100 evidence-backed checks, then a live, optimised site within 48 hours.",
    slogan: "The 48-hour launch service for AI-built websites",
    knowsAbout: [
      "Search engine optimisation",
      "Answer engine optimisation",
      "Web accessibility",
      "Web security headers",
      "Structured data",
      "Site launch readiness",
    ],
  };
}

export function websiteNode(): unknown {
  return {
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    url: APP_URL,
    name: "Preflight",
    publisher: { "@id": ORGANIZATION_ID },
    inLanguage: "en",
  };
}

/**
 * The service itself, with one offer per package. Prices come from `PACKAGES`
 * and are converted from cents here — never written as a literal.
 */
export function serviceNode(): unknown {
  return {
    "@type": "Service",
    "@id": `${APP_URL}/#service`,
    name: "Preflight launch service",
    serviceType: "Website launch readiness audit and remediation",
    provider: { "@id": ORGANIZATION_ID },
    url: `${APP_URL}/pricing`,
    description:
      "A launch readiness scan of around 100 evidence-backed checks across eleven pillars, a prioritised fix plan with the evidence behind every finding, applied fixes, and a verified rescan that proves what changed.",
    audience: {
      "@type": "Audience",
      audienceType:
        "Founders who built their website with an AI builder and have not launched it yet",
    },
    offers: PACKAGE_ORDER.map((packageId) => {
      const pkg = PACKAGES[packageId];
      return {
        "@type": "Offer",
        name: pkg.name,
        description: pkg.summary,
        url: `${APP_URL}/pricing#${pkg.id}`,
        price: (pkg.priceCents / 100).toFixed(2),
        priceCurrency: "USD",
        category: pkg.cadence === "monthly" ? "Subscription" : "One-time",
      };
    }),
  };
}

export function faqNode(entries: readonly FaqEntry[] = FAQ): unknown {
  return {
    "@type": "FAQPage",
    "@id": `${APP_URL}/faq#faq`,
    mainEntity: entries.map((entry) => ({
      "@type": "Question",
      name: entry.question,
      acceptedAnswer: { "@type": "Answer", text: entry.answer },
    })),
  };
}

export function breadcrumbNode(
  trail: readonly { readonly name: string; readonly path: string }[],
): unknown {
  return {
    "@type": "BreadcrumbList",
    itemListElement: trail.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: `${APP_URL}${crumb.path}`,
    })),
  };
}

/** Wraps nodes into one @graph so a page emits a single script tag. */
export function graph(nodes: readonly unknown[]): unknown {
  return { "@context": "https://schema.org", "@graph": nodes };
}
