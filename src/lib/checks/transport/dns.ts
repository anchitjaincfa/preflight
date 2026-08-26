// src/lib/checks/transport/dns.ts
// Catalog DNS-001..004.
//
// Two of these are information only. The two that can fail do so on facts we
// observed directly: a hostname that is a builder's subdomain, and a conventional
// host variant that does not resolve. Provider identification from headers is a
// guess and is labelled as one.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  Capability,
  CheckDefinition,
  CheckResult,
  EvidenceItem,
  FixPlan,
  JsonValue,
  ScanSnapshot,
} from "@/contracts/scanner";
import {
  DNS_REQUIREMENTS,
  ROOT_HTTP_REQUIREMENTS,
  ambiguousGate,
  apexOf,
  dnsFor,
  evidenceItem,
  failResult,
  gatedResult,
  hostOf,
  httpContext,
  normText,
  observationAnchor,
  passResult,
  plural,
  pointerAnchor,
  primaryDns,
  requirementOutcome,
  rootHeader,
  unknownResult,
  unmetCapability,
} from "./shared";

/* ------------------------------------------------------------------ *
 * DNS-001 — infrastructure.dns-resolution (info, weight 0)
 * ------------------------------------------------------------------ */

function evaluateDnsResolution(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "infrastructure.dns-resolution",
    catalogId: "DNS-001",
    pillar: "infrastructure",
    severity: "info",
    title: "Where your domain name points",
    whyItMatters:
      "This is the first step of every visit: the browser turns your domain into an address before it can ask for anything. We record what we saw so the rest of the infrastructure findings have something concrete behind them. It is information, and it never moves your score.",
  } as const;

  const outcome = requirementOutcome(snapshot, DNS_REQUIREMENTS);
  if (outcome.kind !== "OK") {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We did not resolve your domain during this scan." },
      outcome,
    );
  }

  const primary = primaryDns(snapshot);
  if (primary === null) {
    return unknownResult(snapshot, {
      ...shared,
      summary:
        "We have no DNS answers recorded for this scan, so we cannot describe where your domain points.",
      evidence: [],
      gate: ambiguousGate([
        unmetCapability(snapshot, "dns.public", "no DNS answers were recorded for this scan"),
      ]),
    });
  }

  const { observation, index } = primary;
  const ipv4 = observation.answers.filter((answer) => answer.family === 4);
  const ipv6 = observation.answers.filter((answer) => answer.family === 6);
  const disallowed = observation.answers.filter((answer) => !answer.allowed);

  const observed: JsonValue = {
    hostname: observation.hostname,
    ipv4Answers: ipv4.length,
    ipv6Answers: ipv6.length,
    allAnswersPubliclyRoutable: observation.allAnswersAllowed,
    classifications: [...new Set(observation.answers.map((answer) => answer.classification))],
    resolutionMs: observation.durationMs,
  };

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "dns",
      "Addresses your hostname resolves to",
      observed,
      "At least one publicly routable address",
      observationAnchor(observation.id, `/network/dns/${index}`, observation.hostname),
    ),
  ];

  if (observation.answers.length === 0) {
    return passResult(snapshot, {
      ...shared,
      summary: `We recorded a DNS lookup for ${observation.hostname} that returned no addresses. If the rest of this report shows the page loading, another host variant is doing the work — see the apex and www check below. This entry is diagnostic and is not scored.`,
      evidence,
    });
  }

  if (disallowed.length > 0) {
    return passResult(snapshot, {
      ...shared,
      summary: `${observation.hostname} resolves to ${observation.answers.length} ${plural(observation.answers.length, "address")}, ${disallowed.length} of which ${disallowed.length === 1 ? "is" : "are"} not publicly routable. Preflight only scans public addresses, so a site on a private or split-horizon network is out of scope for us rather than misconfigured. We record this and move on without scoring it.`,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `${observation.hostname} resolves to ${ipv4.length} IPv4 ${plural(ipv4.length, "address", "addresses")} and ${ipv6.length} IPv6 ${plural(ipv6.length, "address", "addresses")}, all publicly routable, in ${observation.durationMs} ms. This is a snapshot of one lookup from one resolver, not a health check of your DNS.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * DNS-002 — infrastructure.custom-domain (warning)
 * ------------------------------------------------------------------ */

interface BuilderHost {
  readonly suffix: string;
  readonly label: string;
}

const BUILDER_HOST_SUFFIXES: readonly BuilderHost[] = [
  { suffix: ".lovable.app", label: "Lovable" },
  { suffix: ".lovableproject.com", label: "Lovable" },
  { suffix: ".vercel.app", label: "Vercel" },
  { suffix: ".netlify.app", label: "Netlify" },
  { suffix: ".pages.dev", label: "Cloudflare Pages" },
  { suffix: ".webflow.io", label: "Webflow" },
  { suffix: ".framer.website", label: "Framer" },
  { suffix: ".framer.app", label: "Framer" },
  { suffix: ".replit.app", label: "Replit" },
  { suffix: ".repl.co", label: "Replit" },
  { suffix: ".bolt.host", label: "Bolt" },
  { suffix: ".stackblitz.io", label: "StackBlitz" },
  { suffix: ".v0.dev", label: "v0" },
  { suffix: ".v0.app", label: "v0" },
  { suffix: ".vusercontent.net", label: "v0" },
  { suffix: ".base44.app", label: "Base44" },
  { suffix: ".github.io", label: "GitHub Pages" },
  { suffix: ".onrender.com", label: "Render" },
  { suffix: ".fly.dev", label: "Fly.io" },
  { suffix: ".herokuapp.com", label: "Heroku" },
  { suffix: ".firebaseapp.com", label: "Firebase Hosting" },
  { suffix: ".web.app", label: "Firebase Hosting" },
  { suffix: ".wixsite.com", label: "Wix" },
  { suffix: ".squarespace.com", label: "Squarespace" },
  { suffix: ".myshopify.com", label: "Shopify" },
  { suffix: ".glitch.me", label: "Glitch" },
  { suffix: ".surge.sh", label: "Surge" },
  { suffix: ".netlify.com", label: "Netlify" },
];

const TARGET_REQUIREMENTS = [
  { capability: "target.normalized", whenUnavailable: "UNKNOWN" },
] as const satisfies readonly { capability: Capability; whenUnavailable: "UNKNOWN" | "NOT_APPLICABLE" }[];

const CUSTOM_DOMAIN_FIX: FixPlan = {
  summary: "Put the site on a domain you own, and keep the builder address working as a redirect.",
  effort: "M",
  precheck: [
    "Decide the domain and whether the canonical address is the apex (example.com) or www. Pick one and use it everywhere.",
    "Buy the domain if you have not already, and note where its DNS is managed — that is often the registrar, but may be Cloudflare or your host.",
    "Write down the DNS records that exist today before you add anything, so you can put them back.",
  ],
  apply: [
    "Add the domain in your hosting dashboard first. It will show you the exact DNS record to create.",
    "Create that record at your DNS provider and wait for the host to report the domain as verified and the certificate as issued.",
    "Set the new domain as the primary or canonical one in the host, so the builder address redirects to it rather than serving a duplicate copy.",
    "Update your canonical tag, your sitemap, your social card URLs and any hard-coded links to use the new domain.",
  ],
  verify: [
    "Load the new domain and confirm the site appears with a valid certificate.",
    "Load the old builder address and confirm it redirects to the new domain rather than serving its own copy.",
    "Search for your old address in a search engine after a week and confirm the new one is what appears.",
    "Re-run the Preflight scan against the new domain.",
  ],
  rollback: [
    "Remove the custom domain in the hosting dashboard and delete the DNS record you added. The builder address keeps working throughout, so there is no moment where the site is unreachable.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateCustomDomain(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "infrastructure.custom-domain",
    catalogId: "DNS-002",
    pillar: "infrastructure",
    severity: "warning",
    title: "The site lives on a domain you own",
    whyItMatters:
      "A builder subdomain tells every visitor which tool you used before it tells them what you do, and it is the single fastest way for a customer or an investor to decide a product is a side project. It also means the search authority you build belongs to the platform's domain, not to you, and you cannot take it with you.",
  } as const;

  const outcome = requirementOutcome(snapshot, TARGET_REQUIREMENTS);
  if (outcome.kind !== "OK") {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We do not have a normalized hostname for this scan." },
      outcome,
    );
  }

  const hostname = normText(snapshot.target.asciiHostname);
  const finalHost = hostOf(snapshot.target.finalUrl ?? snapshot.root?.http.finalUrl ?? null);
  const candidates = [hostname, finalHost].filter(
    (value): value is string => value !== null && value.length > 0,
  );

  if (candidates.length === 0) {
    return unknownResult(snapshot, {
      ...shared,
      summary: "We do not have a hostname for this scan, so we cannot tell whose domain it is.",
      evidence: [],
      gate: ambiguousGate([
        unmetCapability(snapshot, "target.normalized", "we have no normalized hostname for this scan"),
      ]),
    });
  }

  const match = BUILDER_HOST_SUFFIXES.find((builder) =>
    candidates.some((host) => host.endsWith(builder.suffix)),
  );

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "dns",
      "Hostname the site is served on",
      {
        requestedHostname: snapshot.target.asciiHostname,
        finalHostname: finalHost,
        recognisedBuilderSuffix: match?.suffix ?? null,
        builder: match?.label ?? null,
      },
      "A hostname on a domain you own",
      pointerAnchor(snapshot, "/target/asciiHostname", snapshot.target.asciiHostname),
    ),
  ];

  if (match === undefined) {
    return passResult(snapshot, {
      ...shared,
      summary: `The site is served on ${snapshot.target.asciiHostname}, which is not one of the platform subdomains we recognise. We check a fixed list of builder and hosting suffixes, so this confirms the hostname is not on that list rather than proving the domain is registered to you.`,
      evidence,
    });
  }

  return failResult(snapshot, {
    ...shared,
    summary: `The site is being served on ${snapshot.target.asciiHostname}, a ${match.label} subdomain rather than a domain of your own. If you scanned a preview or staging address deliberately, this finding does not apply and you can mark it accepted — but if this is the address you are giving to customers, moving to your own domain is the highest-value hour of work on this report.`,
    confirmation: "CONFIRMED",
    fix: CUSTOM_DOMAIN_FIX,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * DNS-003 — infrastructure.apex-www-convergence (warning)
 * ------------------------------------------------------------------ */

const CONVERGENCE_FIX: FixPlan = {
  summary:
    "Make both the bare domain and the www version resolve, with one of them redirecting to the other.",
  effort: "S",
  precheck: [
    "Decide which of the two is canonical. Either works; what matters is that you pick one and everything points at it.",
    "Note the DNS records that exist today for both the apex and the www hostname.",
    "Check your hosting dashboard: most hosts add the missing variant for you with one click, and doing it there is safer than hand-editing DNS.",
  ],
  apply: [
    "Add the missing hostname in your hosting dashboard, so the host can issue a certificate for it.",
    "Create the DNS record it asks for — usually an A or ALIAS record for the apex, and a CNAME for www.",
    "Set your chosen canonical hostname as the primary in the host so the other one redirects to it with a single 301.",
  ],
  verify: [
    "Load both hostnames and confirm each one either serves the site or redirects to the one that does, with a valid certificate on both.",
    "Confirm the redirect is a single hop, not a chain.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Delete the DNS record you added and remove the hostname from the host. The variant that worked before still works throughout.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateApexWww(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "infrastructure.apex-www-convergence",
    catalogId: "DNS-003",
    pillar: "infrastructure",
    severity: "warning",
    title: "Both the bare domain and the www version work",
    whyItMatters:
      "People type both, and old links, printed cards and other people's blog posts use both. If one of them fails to resolve, a share of your visitors sees a browser error rather than your site — and the ones who do are the ones typing your name from memory, which is your best traffic.",
  } as const;

  const outcome = requirementOutcome(snapshot, DNS_REQUIREMENTS);
  if (outcome.kind !== "OK") {
    return gatedResult(
      snapshot,
      {
        ...shared,
        evidence: [],
        gatedSummary: "We did not resolve your domain's host variants during this scan.",
      },
      outcome,
    );
  }

  const apex = apexOf(snapshot.target.asciiHostname);
  const www = `www.${apex}`;
  const apexRecord = dnsFor(snapshot, apex);
  const wwwRecord = dnsFor(snapshot, www);

  const describe = (
    record: ReturnType<typeof dnsFor>,
  ): JsonValue =>
    record === null
      ? null
      : { hostname: record.observation.hostname, answers: record.observation.answers.length };

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "dns",
      "Resolution of the two conventional host variants",
      { apex: describe(apexRecord), www: describe(wwwRecord), canonicalFinalUrl: snapshot.target.finalUrl },
      "Both variants resolve, and one redirects to the other",
      pointerAnchor(snapshot, "/network/dns", `${apex} and ${www}`),
    ),
  ];

  if (apexRecord === null || wwwRecord === null) {
    const missing = apexRecord === null ? apex : www;
    return unknownResult(snapshot, {
      ...shared,
      summary: `We only looked up one of the two host variants during this scan, so we cannot say whether ${missing} works. We are not going to claim a domain is broken on the strength of a lookup we never made.`,
      evidence,
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "dns.public",
          `we have no DNS answer recorded for ${missing}, so the comparison is incomplete`,
        ),
      ]),
    });
  }

  const apexResolves = apexRecord.observation.answers.length > 0;
  const wwwResolves = wwwRecord.observation.answers.length > 0;

  if (!apexResolves || !wwwResolves) {
    const broken = !apexResolves ? apex : www;
    const working = !apexResolves ? www : apex;
    return failResult(snapshot, {
      ...shared,
      summary: `${working} resolves but ${broken} does not, so anyone who types the other version of your address gets a browser error instead of your site. We checked these two conventional variants only — we did not enumerate your other subdomains.`,
      confirmation: "CONFIRMED",
      fix: CONVERGENCE_FIX,
      evidence,
    });
  }

  const finalHost = hostOf(snapshot.target.finalUrl ?? snapshot.root?.http.finalUrl ?? null);
  const converges = finalHost !== null && (finalHost === apex || finalHost === www);

  return passResult(snapshot, {
    ...shared,
    summary: `Both ${apex} and ${www} resolve${converges ? `, and the navigation we performed settled on ${finalHost}` : ""}. We checked these two conventional variants only, and we can only speak for the one navigation we made — we did not test that every variant redirects rather than serving its own copy of the site.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * DNS-004 — infrastructure.hosting-provider-hints (info, weight 0)
 * ------------------------------------------------------------------ */

interface ProviderHint {
  readonly header: string;
  readonly label: string;
  readonly matchValue?: string;
}

const PROVIDER_HEADER_HINTS: readonly ProviderHint[] = [
  { header: "x-vercel-id", label: "Vercel" },
  { header: "x-vercel-cache", label: "Vercel" },
  { header: "x-nf-request-id", label: "Netlify" },
  { header: "cf-ray", label: "Cloudflare" },
  { header: "x-amz-cf-id", label: "Amazon CloudFront" },
  { header: "x-served-by", label: "Fastly or Varnish" },
  { header: "x-github-request-id", label: "GitHub Pages" },
  { header: "x-fh-requestid", label: "Firebase Hosting" },
  { header: "x-render-origin-server", label: "Render" },
  { header: "fly-request-id", label: "Fly.io" },
  { header: "x-wix-request-id", label: "Wix" },
  { header: "x-shopify-stage", label: "Shopify" },
  { header: "x-shopid", label: "Shopify" },
];

function evaluateProviderHints(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "infrastructure.hosting-provider-hints",
    catalogId: "DNS-004",
    pillar: "infrastructure",
    severity: "info",
    title: "Who appears to be serving the site",
    whyItMatters:
      "Knowing which host and CDN are in front of your site tells the rest of this report where to send you for a fix — a header is set in a very different place on Vercel than it is on Webflow. This is a guess assembled from headers and DNS classifications, so treat it as a hint and never as a fact.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...shared,
        evidence: [],
        gatedSummary:
          "We have no response headers from your site, and those are where the host fingerprint comes from.",
      },
      context.outcome,
    );
  }
  const page = context.page;

  const headerHits = PROVIDER_HEADER_HINTS.filter((hint) => rootHeader(page, hint.header) !== null);
  const server = rootHeader(page, "server");
  const via = rootHeader(page, "via");
  const poweredBy = rootHeader(page, "x-powered-by");
  const cacheStatus = rootHeader(page, "cache-status") ?? rootHeader(page, "x-cache");

  const dnsClassifications = snapshot.network.dns.flatMap((observation) =>
    observation.answers.map((answer) => answer.classification),
  );

  const guesses = [...new Set(headerHits.map((hint) => hint.label))];

  const observed: JsonValue = {
    headerSignals: headerHits.map((hint) => hint.header),
    likelyProviders: guesses,
    server,
    via,
    xPoweredBy: poweredBy,
    cacheStatus,
    dnsClassifications: [...new Set(dnsClassifications)],
  };

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "provider",
      "Signals we used to guess your host",
      observed,
      "Enough signals to route fix instructions to the right dashboard",
      pointerAnchor(snapshot, "/root/http/headers", "provider fingerprint"),
    ),
  ];

  if (guesses.length === 0) {
    return passResult(snapshot, {
      ...shared,
      summary: `We could not identify your host from response headers${server === null ? "" : ` beyond a Server header of "${server}"`}. That is common and completely fine — many hosts strip identifying headers deliberately. Fix instructions elsewhere in this report stay generic as a result.`,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `Response headers suggest ${guesses.join(" and ")} ${guesses.length === 1 ? "is" : "are"} in front of this site${cacheStatus === null ? "" : `, with a cache status of "${cacheStatus}"`}. This is a probabilistic fingerprint from headers anyone can set, not a verified fact about your account.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * Definitions
 * ------------------------------------------------------------------ */

export const dnsChecks: readonly CheckDefinition[] = [
  {
    id: "infrastructure.dns-resolution",
    version: 1,
    pillar: "infrastructure",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: DNS_REQUIREMENTS,
    evaluate: evaluateDnsResolution,
  },
  {
    id: "infrastructure.custom-domain",
    version: 1,
    pillar: "infrastructure",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: TARGET_REQUIREMENTS,
    evaluate: evaluateCustomDomain,
  },
  {
    id: "infrastructure.apex-www-convergence",
    version: 1,
    pillar: "infrastructure",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: DNS_REQUIREMENTS,
    evaluate: evaluateApexWww,
  },
  {
    id: "infrastructure.hosting-provider-hints",
    version: 1,
    pillar: "infrastructure",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateProviderHints,
  },
];
