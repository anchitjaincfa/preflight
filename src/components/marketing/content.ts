// src/components/marketing/content.ts — the marketing site's single source of
// copy and counts. Owned by A8.
//
// HONESTY RULE FOR THIS FILE: nothing here may state a fact about Preflight's
// own traction. No customer counts, no testimonials, no logos, no review
// scores. Market context about the AI-builder ecosystem is allowed only when it
// is attributed and visibly framed as market context, never as our own numbers.
//
// Every number below is derived from a file in this repository, and the comment
// above it says which one. If the catalog changes, re-derive — do not guess.

import type { Pillar } from "@/contracts/scanner";
import { PILLAR_LABELS } from "@/contracts/ruleset";
import { PACKAGES, type PackageId } from "@/contracts/api";

/* -------------------------------------------------------------------------- */
/* Check counts                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Checks per pillar, counted from `docs/CHECK_CATALOG.md`
 * (ruleset `preflight-core` 1.0.0) by tallying every table row across sections
 * D1-D5. Re-derive with:
 *
 *   grep -E '^\| [A-Z0-9-]+ \| ' docs/CHECK_CATALOG.md \
 *     | awk -F'|' '{split($3,a,"/"); print a[1]}' | sort | uniq -c
 *
 * The catalog totals 102 checks. 101 sit in the eleven scored pillars below;
 * the 102nd is STACK-001, the builder fingerprint, which carries no score
 * (`PILLAR_WEIGHTS.stack === 0`) and is therefore not sold as a pillar.
 */
export const CHECKS_PER_PILLAR: Readonly<Record<Pillar, number>> = {
  seo: 18,
  security: 13,
  performance: 18,
  infrastructure: 11,
  a11y: 7,
  mobile: 2,
  metadata: 8,
  aeo: 11,
  analytics: 3,
  cro: 4,
  trust: 6,
  stack: 1,
};

/** The eleven scored pillars, in report order. `stack` is diagnostic. */
export const SCORED_PILLARS: readonly Pillar[] = [
  "seo",
  "security",
  "performance",
  "infrastructure",
  "a11y",
  "mobile",
  "metadata",
  "aeo",
  "analytics",
  "cro",
  "trust",
];

/** 101 — the sum of the eleven scored pillars above. */
export const SCORED_CHECK_COUNT = SCORED_PILLARS.reduce(
  (total, pillar) => total + CHECKS_PER_PILLAR[pillar],
  0,
);

/** 102 — every row in the catalog, including the diagnostic fingerprint. */
export const TOTAL_CHECK_COUNT = SCORED_CHECK_COUNT + CHECKS_PER_PILLAR.stack;

/**
 * 16 — catalog sections D4 (PSI-001 to PSI-011) and D5 (LLM-001 to LLM-005).
 * These need an optional third-party API key. Without the key they report as
 * `OPTIONAL` evidence and lower coverage; they never become an invented result.
 */
export const OPTIONAL_PROVIDER_CHECK_COUNT = 16;

/** 86 — checks that run on every scan with no optional key configured. */
export const ALWAYS_RUN_CHECK_COUNT =
  TOTAL_CHECK_COUNT - OPTIONAL_PROVIDER_CHECK_COUNT;

/**
 * 15 — the rows of catalog section D6's first table: things a single HTTP fetch
 * genuinely cannot establish, which we hand back as manual review tasks.
 */
export const MANUAL_REVIEW_TASK_COUNT = 15;

/**
 * 6 — catalog section D6's second table: claims that are out of reach even with
 * a browser, and that we therefore refuse to make at all.
 */
export const REFUSED_CLAIM_COUNT = 6;

/** One line per pillar, written for a founder rather than a developer. */
const PILLAR_BLURBS: Readonly<Record<Pillar, string>> = {
  seo: "Whether Google can reach, read and index the page: robots directives, title, canonical, headings, sitemap, and a sample of your internal links.",
  security:
    "HTTPS, the response headers a browser relies on, cookie flags, mixed content, and high-confidence secret signatures in what you ship to the browser.",
  performance:
    "Time to first byte from our scanner, HTML weight, image and font handling, cache headers on sampled assets, and Lighthouse lab metrics when PageSpeed is available.",
  infrastructure:
    "Whether the URL actually resolves and serves HTML: DNS, redirect chain, TLS certificate and protocol, apex versus www, and whether you are still on a builder subdomain.",
  a11y: "Document language, image alternatives, form labels, link and button names, landmarks, and broken ARIA references in the HTML we received.",
  mobile:
    "The viewport declaration, and PageSpeed's mobile responsiveness audit when it is available.",
  metadata:
    "What a link to your site looks like when somebody pastes it: Open Graph, Twitter/X cards, the OG image itself, favicons and the web manifest.",
  aeo: "Whether AI answer engines can use you: JSON-LD validity and identity consistency, semantic structure, llms.txt, and whether GPTBot, ClaudeBot and PerplexityBot are allowed.",
  analytics:
    "Whether anything is actually measuring your traffic, plus search-console verification and advertising pixels found in the HTML.",
  cro: "The calls to action, the contact path and the offer language we can see in your markup.",
  trust:
    "Privacy policy, terms, business identity signals, copyright, and whether an unknown URL returns a real 404 instead of a cheerful 200.",
  stack:
    "Which builder made the site. Diagnostic only: it tunes the fix prompts you get, and never touches your score.",
};

export interface PillarSummary {
  readonly pillar: Pillar;
  readonly label: string;
  readonly blurb: string;
  readonly checks: number;
}

export function pillarSummary(pillar: Pillar): PillarSummary {
  return {
    pillar,
    label: PILLAR_LABELS[pillar],
    blurb: PILLAR_BLURBS[pillar],
    checks: CHECKS_PER_PILLAR[pillar],
  };
}

export const SCORED_PILLAR_SUMMARIES: readonly PillarSummary[] =
  SCORED_PILLARS.map(pillarSummary);

export const STACK_PILLAR_SUMMARY: PillarSummary = pillarSummary("stack");

/* -------------------------------------------------------------------------- */
/* Pricing                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The ONLY place a price is rendered from. `PACKAGES` in `@/contracts/api` is
 * the single source of truth and its values are in cents — never write a price
 * literal anywhere on this site.
 */
export function formatPrice(priceCents: number): string {
  const dollars = priceCents / 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: dollars % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(dollars);
}

/** "$497" or "$97/month" — the price exactly as a customer would say it. */
export function formatPackagePrice(packageId: PackageId): string {
  const pkg = PACKAGES[packageId];
  const price = formatPrice(pkg.priceCents);
  return pkg.cadence === "monthly" ? `${price}/month` : price;
}

/** "within 48 hours", or null for a package with no delivery SLA. */
export function formatSla(packageId: PackageId): string | null {
  const hours = PACKAGES[packageId].slaHours;
  return hours === null ? null : `within ${hours} hours`;
}

/** Display order on the pricing page: cheapest one-off first, plan last. */
export const PACKAGE_ORDER: readonly PackageId[] = [
  "audit",
  "launch",
  "pro",
  "monitoring",
];

/** The one we point people at by default. */
export const FEATURED_PACKAGE: PackageId = "launch";

/**
 * Where a package CTA goes. `/order` is owned by the operator agent (A9) and
 * reads the package from this query parameter.
 */
export function orderHref(packageId: PackageId): string {
  return `/order?package=${packageId}`;
}

/* -------------------------------------------------------------------------- */
/* Navigation                                                                  */
/* -------------------------------------------------------------------------- */

export interface NavLink {
  readonly href: string;
  readonly label: string;
}

export const PRIMARY_NAV: readonly NavLink[] = [
  { href: "/how-it-works", label: "How it works" },
  { href: "/pricing", label: "Pricing" },
  { href: "/sample-report", label: "Sample report" },
  { href: "/faq", label: "FAQ" },
  { href: "/docs/api", label: "API" },
];

/* -------------------------------------------------------------------------- */
/* The pipeline                                                                */
/* -------------------------------------------------------------------------- */

export interface PipelineStage {
  readonly step: string;
  readonly title: string;
  readonly summary: string;
  readonly detail: readonly string[];
}

export const PIPELINE: readonly PipelineStage[] = [
  {
    step: "01",
    title: "Scan",
    summary:
      "You paste a URL. We fetch what is publicly there and record exactly what came back.",
    detail: [
      "One request for the page itself, then a small, capped set of follow-ups: robots.txt, your sitemap, llms.txt, the web manifest, a probe for how unknown URLs behave, up to ten internal pages and a sample of assets.",
      "Every outbound request goes through a fetcher that refuses private and internal addresses, strips credentials on redirects, and stops at the byte and request budget whether or not it has finished.",
      "The whole scan is bounded at about 40 requests. You watch each step run, and you see it fail if it fails.",
    ],
  },
  {
    step: "02",
    title: "Report",
    summary:
      "Every check is a deterministic function of that recording, and every finding shows its evidence.",
    detail: [
      "The checks never touch the network. They read the captured snapshot, which means the same snapshot always produces the same report — no flakiness, no results that change when you refresh.",
      "Each finding carries what we observed, what we expected, where we saw it, and how we know. A finding without evidence is a bug, not a finding.",
      "Anything we could not establish is marked Unknown. Unknown lowers your coverage and never your score.",
    ],
  },
  {
    step: "03",
    title: "We fix it",
    summary:
      "On the launch package, we apply the fixes for you inside the 48-hour window.",
    detail: [
      "You get the artifacts either way: robots.txt, sitemap, llms.txt, JSON-LD, security headers, meta and Open Graph tags, all generated against what we actually found on your site.",
      "Everything is additive and reversible, and each artifact ships with four steps — precheck, apply, verify, rollback.",
      "You also get fix prompts written for the builder that made your site, so a change is a paste rather than a ticket.",
    ],
  },
  {
    step: "04",
    title: "Verified rescan",
    summary:
      "We run the whole thing again and show you the two reports side by side.",
    detail: [
      "Two scans only compare when the ruleset, the profile and the evidence schema all match, so a change in our parser can never be presented to you as a change in your site.",
      "You see what resolved, what regressed, and the score and coverage delta per pillar.",
      "That comparison is the deliverable. It is the difference between us saying it is fixed and you being able to see that it is.",
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* What we deliberately do not claim                                           */
/* -------------------------------------------------------------------------- */

export interface HonestLimit {
  readonly claim: string;
  readonly instead: string;
}

/** Straight from catalog section D6. These are the things one HTTP request
 *  cannot establish, and we hand them back rather than guess. */
export const MANUAL_REVIEW_EXAMPLES: readonly HonestLimit[] = [
  {
    claim: "Your focus states and keyboard order are fine",
    instead:
      "A browser task with what to press and what a pass looks like. We cannot see a focus ring in HTML.",
  },
  {
    claim: "Your colour contrast passes",
    instead:
      "PageSpeed's accessibility audit when a key is configured, and otherwise a manual task. Contrast depends on rendered colour, which we never see.",
  },
  {
    claim: "Your form works",
    instead:
      "A manual task with the expected success and error behaviour. We never submit a form on your site.",
  },
  {
    claim: "Your cookie banner blocks trackers until consent",
    instead:
      "A manual browser task. Whether the law applies to you at all is a separate question we are not qualified to answer.",
  },
  {
    claim: "Your CTA is above the fold",
    instead:
      "We detect the calls to action in your markup and hand you a screenshot review for placement. Above the fold depends on a viewport we do not have.",
  },
  {
    claim: "Your page weighs X and loads in Y",
    instead:
      "The bytes of the HTML we received, plus a sample of your assets — or Lighthouse lab numbers when PageSpeed is available. Never a fabricated total.",
  },
  {
    claim: "There are no broken links on your site",
    instead:
      "\"No failures in the 10 internal links we sampled.\" We say the sample size every time, in the finding itself.",
  },
];

/** Catalog section D6, second table: not reachable even with a browser. */
export const REFUSED_CLAIMS: readonly HonestLimit[] = [
  {
    claim: "Your database permissions are wide open",
    instead:
      "Finding a Supabase or Firebase client key in your HTML proves nothing about your row-level security. We inventory the config and say so.",
  },
  {
    claim: "Your server environment variables are exposed",
    instead:
      "That needs access to your server or your repository. We report only what your site actually served us.",
  },
  {
    claim: "You are GDPR compliant",
    instead:
      "That depends on jurisdiction, data flows, contracts and legal advice. We check whether a privacy policy is linked. That is all it is.",
  },
  {
    claim: "Your site has 99.9% uptime",
    instead:
      "One scan is one moment. Uptime needs monitoring over time, which is what the monitoring plan is for.",
  },
  {
    claim: "This change will increase your conversion rate",
    instead:
      "That needs real analytics and real traffic. We can tell you the CTA is missing. We cannot tell you what adding it will earn.",
  },
  {
    claim: "Your client API key is properly restricted",
    instead:
      "Restrictions live in the provider's console, not in your HTML. We can see the key exists; only you can see how it is scoped.",
  },
];

/* -------------------------------------------------------------------------- */
/* FAQ                                                                         */
/* -------------------------------------------------------------------------- */

export interface FaqEntry {
  readonly id: string;
  readonly question: string;
  /** Plain text. It is rendered on the page AND emitted as FAQPage JSON-LD,
   *  so the two can never drift apart. Keep it answerable on its own. */
  readonly answer: string;
}

export const FAQ: readonly FaqEntry[] = [
  {
    id: "safe",
    question: "Is it safe to run a scan on my site?",
    answer:
      "Yes. A scan is a small number of ordinary web requests to pages that are already public — the same thing a search engine does, just fewer of them. We never log in, never submit a form, never write anything, and never follow a link that would change your data. The whole scan is capped at roughly 40 requests and a few megabytes, and it stops there whether or not it has finished looking.",
  },
  {
    id: "password",
    question: "Do you need my password or my builder account?",
    answer:
      "No. To scan, all we need is the public URL. For the launch package, where we apply the fixes for you, we work from the artifacts and prompts in your report — you paste them into your builder, or you grant access on your own terms and revoke it when we are done. We never ask for a password, and we never need one to produce a report.",
  },
  {
    id: "changes",
    question: "What do you actually change?",
    answer:
      "Concrete, boring things. A robots.txt that lets search engines in. A sitemap. Title and meta description. Open Graph tags and a share image, so links to you stop looking broken. JSON-LD, so AI answer engines can tell what your business is. Security response headers. Analytics and Search Console. A custom domain with redirects and a valid certificate. An llms.txt. Every one of them appears as a separate finding in your report, with the evidence that prompted it.",
  },
  {
    id: "break",
    question: "Will you break my site?",
    answer:
      "Every artifact we produce is additive and reversible. Nothing we ship removes your content, rewrites your components or changes how your app behaves — it adds files and headers alongside what you already have. Each artifact carries four steps: precheck, apply, verify and rollback, so there is always a documented way back. The one thing that could plausibly affect rendering, a Content Security Policy, always ships in report-only mode, which reports violations without blocking anything.",
  },
  {
    id: "domain",
    question: "What if I do not have a custom domain yet?",
    answer:
      "That is fine, and it is one of the most common things we report. We can scan a builder subdomain perfectly well, and the report will tell you plainly that you are on one. If you buy a domain, the launch package includes pointing it at your site and verifying the redirects and the certificate. If you would rather stay on the subdomain, say so and we will treat that as intentional rather than as a failure.",
  },
  {
    id: "aeo",
    question: "What is AEO, and is it different from SEO?",
    answer:
      "AEO is answer engine optimisation: being usable by ChatGPT, Claude, Perplexity and Google's AI answers, rather than only by classic blue-link search results. In practice it comes down to three things a scan can check — structured data that says unambiguously what your business is and does, semantic HTML an extractor can follow, and a robots.txt that does not accidentally block GPTBot, ClaudeBot and PerplexityBot. It overlaps with SEO, but it is not the same work, and plenty of sites that rank fine are invisible to answer engines.",
  },
  {
    id: "unknown",
    question: "Why does my report say Unknown instead of pass or fail?",
    answer:
      "Because we could not gather enough evidence to judge that check honestly, and inventing a verdict would be worse than admitting it. Unknown lowers your coverage — how much of your site we were actually able to see — and never touches your score. Single-page apps produce a lot of Unknowns, because the HTML we receive is mostly an empty shell and the content arrives later, in the browser.",
  },
  {
    id: "manual",
    question: "Why do you hand some checks back to me as manual tasks?",
    answer:
      "Because one HTTP request cannot honestly answer them. Whether your focus ring is visible, whether your form actually submits, whether your cookie banner blocks trackers before consent, whether your call to action sits above the fold — those need a human in a browser. We hand you the list, with what to do and what a pass looks like, rather than guessing and calling it a finding.",
  },
  {
    id: "secrets",
    question: "My report mentions a Supabase or Firebase key. Have I been hacked?",
    answer:
      "Almost certainly not. A Supabase anon key or a Firebase browser config is a public identifier — it is designed to be shipped to the browser, and every site using those products has one visible. We report it as inventory, never as a breach. What we do flag separately, and only with high confidence, is a private or service credential that should never have reached the browser at all.",
  },
  {
    id: "speed",
    question: "How long does the scan take, and how long does the fix take?",
    answer:
      "The scan runs in about a minute, and you watch each step as it happens. The fix is where the 48 hours comes in: the launch package commits to a live, optimised site within 48 hours of us starting, ending with a second scan so you can see the before and after rather than take our word for it.",
  },
  {
    id: "keep",
    question: "Do I keep the work if I only buy the audit?",
    answer:
      "Yes. The audit includes the same generated files the launch package applies — robots.txt, sitemap, llms.txt, structured data, headers and meta tags — plus the fix prompts for your builder. The difference is who does the pasting, and whether a verified rescan proves it landed.",
  },
  {
    id: "demo",
    question: "Is this a real service I can buy right now?",
    answer:
      "This deployment is a prototype. The scanner is real, and everything it reports about your site is genuinely observed — but checkout is simulated. No card is charged and no payment details are collected. Anywhere the interface shows seeded example data instead of a real result, it is labelled Demo data.",
  },
];

/** The subset shown on the landing page, before the link to the full FAQ. */
export const FAQ_TEASER_IDS: readonly string[] = [
  "safe",
  "break",
  "changes",
  "password",
];

export function faqById(id: string): FaqEntry | undefined {
  return FAQ.find((entry) => entry.id === id);
}

/* -------------------------------------------------------------------------- */
/* Market context                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Context about the AI-builder market. NOT a claim about Preflight's own
 * traction, and every surface that renders these MUST attribute them and make
 * that distinction visible. Figures are approximate and publicly reported by
 * the builders and marketplaces themselves.
 */
export const MARKET_CONTEXT = {
  heading: "Why this keeps happening",
  attribution:
    "Context about the AI-builder market, publicly reported by the builders and freelance marketplaces themselves. These are not statistics about Preflight.",
  points: [
    "AI site builders now add projects at a rate of hundreds of thousands a week, and the large majority are made by people who have never written code.",
    "Freelance marketplaces are full of one-off gigs to fix exactly this: the site is finished, but it is invisible, unmeasured and unprotected.",
    "None of that is a failure of the builder, or of the person who built it. Deploying is the part these tools made easy. Launching is the part nobody automated.",
  ],
} as const;

/* -------------------------------------------------------------------------- */
/* Prototype disclosure                                                        */
/* -------------------------------------------------------------------------- */

/** One sentence, used verbatim wherever money is mentioned. */
export const DEMO_NOTICE =
  "This deployment is a prototype. Checkout is simulated — no card is charged and no payment details are collected. The scan itself is real.";
