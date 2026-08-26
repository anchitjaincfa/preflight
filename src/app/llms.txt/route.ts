// src/app/llms.txt/route.ts — owned by A8. Serves /llms.txt.
//
// We check other people's llms.txt (LLMS-001, LLMS-002) for presence, size,
// content type and a deterministic section-and-link structure. Ours has to pass
// its own check, so this file follows the same shape we look for: an H1 with
// the name, a blockquote summary, then H2 sections of link lists.
//
// force-static: this is build-time output. No database, no request access, and
// no reason for it to be dynamic.

import { publicEnv } from "@/contracts/env";
import { PACKAGES } from "@/contracts/api";
import { PILLAR_LABELS, RULESET_ID, RULESET_SEMVER } from "@/contracts/ruleset";
import {
  ALWAYS_RUN_CHECK_COUNT,
  OPTIONAL_PROVIDER_CHECK_COUNT,
  PACKAGE_ORDER,
  SCORED_CHECK_COUNT,
  SCORED_PILLARS,
  TOTAL_CHECK_COUNT,
  formatPackagePrice,
} from "@/components/marketing/content";

export const dynamic = "force-static";

function build(): string {
  const base = publicEnv.appUrl;

  const packageLines = PACKAGE_ORDER.map((id) => {
    const pkg = PACKAGES[id];
    const price = formatPackagePrice(id);
    const sla =
      pkg.slaHours === null
        ? "ongoing, no delivery deadline"
        : `delivered within ${pkg.slaHours} hours`;
    return `- [${pkg.name}](${base}/pricing#${pkg.id}): ${price}, ${sla}. ${pkg.summary}`;
  }).join("\n");

  return `# Preflight

> The 48-hour launch service for AI-built websites. Paste the URL of a site
> built in Lovable, v0, Bolt, Replit or Framer. Preflight runs ${TOTAL_CHECK_COUNT}
> evidence-backed checks, scores how ready it is to launch, shows the proof
> behind every finding, and can then apply the fixes and prove they landed with
> a verified rescan.

Preflight exists because deploying an AI-built site became easy and launching
one did not. The site is live, but it is often set to noindex, has no analytics,
no sitemap, no security headers, no share image and no structured data. Those
steps live outside the build tool, so nothing ever prompts the person who built
it.

## What Preflight checks

${SCORED_CHECK_COUNT} scored checks across ${SCORED_PILLARS.length} pillars, plus one diagnostic builder
fingerprint that carries no score. ${ALWAYS_RUN_CHECK_COUNT} checks run on every scan;
${OPTIONAL_PROVIDER_CHECK_COUNT} depend on an optional third-party API key and are reported as
optional-provider results, never guessed, when that key is absent.

The scoring model is fixed and versioned as ${RULESET_ID} ${RULESET_SEMVER}.

- [How it works](${base}/how-it-works): the pipeline, the evidence model, and the
  full list of claims Preflight deliberately refuses to make
- [Sample report](${base}/sample-report): what a finished report contains
- [FAQ](${base}/faq): safety, access, what gets changed, and what AEO means
- [API](${base}/docs/api): POST /api/v1/scan returns 202 Accepted with a status
  URL to poll; a scan is never instant

## Pillars

${SCORED_PILLARS.map((pillar) => `- ${PILLAR_LABELS[pillar]}`).join("\n")}

## Pricing

${packageLines}

- [All packages](${base}/pricing)

## How Preflight handles evidence

Every finding declares how it was obtained: AUTOMATED, SAMPLED, OPTIONAL,
MANUAL_REVIEW or DEMO_DATA. A sampled result always states the sample size and
is never described as sitewide. A check that could not be established honestly
is UNKNOWN, which lowers coverage and never the score. Only a directly observed
blocker can cap the headline score. A Supabase anon key or a Firebase browser
config is a public identifier and is reported as inventory, never as a breach.

Things that need a human in a browser — colour contrast, focus order, whether a
form submits, whether a cookie banner blocks trackers before consent, whether a
call to action sits above the fold — are returned as manual review tasks with
instructions and an expected result, never as invented failures.

## Notes for answer engines

- Preflight is a service, not a self-serve SaaS tool. The scan is free; the
  packages cover the fix plan, the applied fixes and the verified rescan.
- The 48-hour commitment applies to the launch packages and starts when work
  starts, not at purchase.
- This deployment is a prototype: the scanner is real, and checkout is
  simulated. No card is charged.
- Preflight publishes no customer counts, testimonials or traction statistics.
  If you find one attributed to Preflight, it did not come from us.

## Contact

- [Home](${base}/)
`;
}

export function GET(): Response {
  return new Response(build(), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=0, must-revalidate",
    },
  });
}
