// src/lib/checks/discovery/analytics.ts
// Catalog ANA-001..ANA-003.
//
// Everything here is a signature scan over the URLs in the HTML we were served.
// That has a hard, stated limit: a tag manager, a consent wrapper or any script
// that injects analytics after load is invisible to us. So a negative result is
// always phrased as "we did not find analytics in the HTML we fetched", never
// "you have no analytics", and a positive result never claims a tag fired.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CheckDefinition,
  CheckResult,
  DomFacts,
  FixPlan,
  JsonValue,
  ScanSnapshot,
} from "@/contracts/scanner";
import {
  HEAD_REQUIREMENTS,
  evidenceItem,
  failResult,
  gatedResult,
  hasInlineScripts,
  htmlContext,
  listOf,
  passResult,
  plural,
  pointerAnchor,
  staticResourceUrls,
} from "./shared";

/* ------------------------------------------------------------------ *
 * Signature tables — host and path fragments that identify a vendor.
 * Presence in the markup, never proof that anything fired.
 * ------------------------------------------------------------------ */

interface Signature {
  readonly vendor: string;
  readonly needles: readonly string[];
}

const ANALYTICS_SIGNATURES: readonly Signature[] = [
  { vendor: "Google Analytics 4 / gtag", needles: ["googletagmanager.com/gtag/js", "google-analytics.com/analytics.js", "google-analytics.com/g/collect", "gtag/js"] },
  { vendor: "Google Tag Manager", needles: ["googletagmanager.com/gtm.js", "googletagmanager.com/ns.html"] },
  { vendor: "Plausible", needles: ["plausible.io/js", "plausible.io/api/event"] },
  { vendor: "Vercel Analytics", needles: ["/_vercel/insights", "/_vercel/speed-insights", "vercel-insights.com"] },
  { vendor: "PostHog", needles: ["posthog.com/static/array.js", "i.posthog.com", "app.posthog.com", "posthog"] },
  { vendor: "Segment", needles: ["cdn.segment.com/analytics.js"] },
  { vendor: "Hotjar", needles: ["static.hotjar.com", "script.hotjar.com"] },
  { vendor: "Amplitude", needles: ["cdn.amplitude.com", "amplitude.com/libs"] },
  { vendor: "Mixpanel", needles: ["cdn.mxpnl.com", "api.mixpanel.com"] },
  { vendor: "HubSpot", needles: ["js.hs-scripts.com", "js.hsforms.net", "js.hs-analytics.net"] },
  { vendor: "Microsoft Clarity", needles: ["clarity.ms"] },
  { vendor: "Matomo", needles: ["matomo.js", "matomo.php", "piwik.js"] },
  { vendor: "Umami", needles: ["umami.is/script.js", "/umami.js"] },
  { vendor: "Fathom", needles: ["cdn.usefathom.com"] },
  { vendor: "Heap", needles: ["cdn.heapanalytics.com"] },
  { vendor: "Cloudflare Web Analytics", needles: ["static.cloudflareinsights.com"] },
  { vendor: "Simple Analytics", needles: ["scripts.simpleanalyticscdn.com"] },
  { vendor: "Pirsch", needles: ["api.pirsch.io", "pirsch.io/pirsch"] },
  { vendor: "June", needles: ["unpkg.com/@june-so"] },
  { vendor: "Statsig", needles: ["statsig.com/v1"] },
];

const AD_PIXEL_SIGNATURES: readonly Signature[] = [
  { vendor: "Meta (Facebook) pixel", needles: ["connect.facebook.net", "fbevents.js", "facebook.com/tr"] },
  { vendor: "LinkedIn Insight tag", needles: ["snap.licdn.com", "ads.linkedin.com"] },
  { vendor: "X/Twitter pixel", needles: ["static.ads-twitter.com", "analytics.twitter.com"] },
  { vendor: "TikTok pixel", needles: ["analytics.tiktok.com"] },
  { vendor: "Google Ads / DoubleClick", needles: ["googleadservices.com", "doubleclick.net", "googlesyndication.com"] },
  { vendor: "Microsoft Advertising (UET)", needles: ["bat.bing.com"] },
  { vendor: "Reddit pixel", needles: ["reddit.com/pixel", "redditstatic.com/ads"] },
  { vendor: "Pinterest tag", needles: ["s.pinimg.com/ct"] },
  { vendor: "Snap pixel", needles: ["sc-static.net/scevent"] },
  { vendor: "Quora pixel", needles: ["a.quora.com/qevents.js"] },
];

const VERIFICATION_METAS: readonly { readonly key: string; readonly label: string }[] = [
  { key: "google-site-verification", label: "Google Search Console" },
  { key: "msvalidate.01", label: "Bing Webmaster Tools" },
  { key: "yandex-verification", label: "Yandex Webmaster" },
  { key: "facebook-domain-verification", label: "Meta domain verification" },
  { key: "p:domain_verify", label: "Pinterest domain verification" },
  { key: "ahrefs-site-verification", label: "Ahrefs" },
  { key: "naver-site-verification", label: "Naver" },
  { key: "baidu-site-verification", label: "Baidu" },
];

function matchVendors(dom: DomFacts, table: readonly Signature[]): readonly { vendor: string; matched: string }[] {
  const haystack = staticResourceUrls(dom).join(" \n ");
  const found: { vendor: string; matched: string }[] = [];
  for (const signature of table) {
    const hit = signature.needles.find((needle) => haystack.includes(needle));
    if (hit !== undefined) found.push({ vendor: signature.vendor, matched: hit });
  }
  return found;
}

const INVISIBILITY_CAVEAT =
  "We can only see scripts named in the HTML we were served. Anything loaded by a tag manager, injected after a cookie banner, or added by client-side JavaScript is invisible to this check.";

/* ================================================================== *
 * ANA-001 — analytics present (warning)
 * ================================================================== */

const ANALYTICS_FIX: FixPlan = {
  summary: "Install one analytics tag so you can see whether anyone is visiting.",
  effort: "S",
  precheck: [
    "Pick one tool. Vercel Analytics or Plausible take about two minutes and need no cookie banner in most jurisdictions; Google Analytics 4 is free and more powerful but brings consent obligations with it.",
    "Decide what you actually want to know first — where visitors come from, or which pages they leave on. That decides whether you also need event tracking.",
  ],
  apply: [
    "Add the vendor's snippet to your site head, or install their package: `npm i @vercel/analytics` and render <Analytics /> in your root layout for Vercel; a single <script defer> tag for Plausible.",
    "If you are in the EU/UK and using a cookie-based tool, wire it behind your consent banner rather than firing it on load.",
    "Deploy.",
  ],
  verify: [
    "Open your site in a private window, then check the vendor's realtime view — you should see yourself within a minute.",
    "In the browser devtools Network tab, filter by the vendor's domain and confirm a request goes out.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the snippet or the <Analytics /> component. Nothing else on the site changes."],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

const ANALYTICS_SHARED = {
  id: "analytics.tag-present",
  catalogId: "ANA-001",
  pillar: "analytics",
  severity: "warning",
  title: "The site measures its own traffic",
  whyItMatters:
    "Without analytics you cannot tell a launch that worked from one that nobody saw, and you have no way to know which page people leave on. It is the difference between improving your site and guessing at it.",
} as const;

function evaluateAnalytics(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...ANALYTICS_SHARED, evidence: [], gatedSummary: "We could not look for analytics on this page." },
      context.outcome,
    );
  }
  const { dom } = context;

  const analytics = matchVendors(dom, ANALYTICS_SIGNATURES);
  const pixels = matchVendors(dom, AD_PIXEL_SIGNATURES);
  const inline = hasInlineScripts(dom);

  const observed: JsonValue = {
    analyticsVendors: analytics.map((entry) => entry.vendor),
    advertisingPixels: pixels.map((entry) => entry.vendor),
    scriptsInHtml: dom.scripts.length,
    inlineScriptsPresent: inline,
  };
  const evidence = [
    evidenceItem(
      "element",
      "Analytics signatures in the served HTML",
      observed,
      "At least one known analytics vendor referenced in the page",
      dom.scripts[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/scripts", "script[src]"),
    ),
  ];

  if (analytics.length > 0) {
    return passResult(snapshot, {
      ...ANALYTICS_SHARED,
      summary: `The page loads ${listOf(analytics.map((entry) => entry.vendor), 4)}. We found the script reference in your HTML — that is not the same as confirming the tag fires or that the data reaches your dashboard, which only your vendor's realtime view can tell you.`,
      evidence,
    });
  }

  if (pixels.length > 0) {
    return passResult(snapshot, {
      ...ANALYTICS_SHARED,
      summary: `We found no general analytics tag, but the page does load ${listOf(pixels.map((entry) => entry.vendor), 3)}, which records conversions for ad platforms. That covers ad reporting but not "how many people visited and where did they go". ${INVISIBILITY_CAVEAT}`,
      evidence,
    });
  }

  return failResult(snapshot, {
    ...ANALYTICS_SHARED,
    summary: `We did not find an analytics tag in the HTML we fetched${inline ? ", though the page does contain inline scripts whose contents we do not store" : ""}. That is not proof you have no analytics — ${INVISIBILITY_CAVEAT} If you know a tag is installed via a tag manager, this finding is a false alarm and you can mark it as such.`,
    confirmation: "INFERRED",
    fix: ANALYTICS_FIX,
    evidence,
  });
}

/* ================================================================== *
 * ANA-002 — search engine verification tags (info, weight 0)
 * ================================================================== */

const VERIFICATION_SHARED = {
  id: "analytics.search-console-verification",
  catalogId: "ANA-002",
  pillar: "analytics",
  severity: "info",
  title: "Search engine verification tags on the page",
  whyItMatters:
    "Verifying your site with Google Search Console is how you find out which queries you appear for and which pages Google refuses to index. This is an inventory of the meta-tag method only: most people verify by DNS record instead, and a DNS verification is completely invisible from here.",
} as const;

function evaluateVerification(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...VERIFICATION_SHARED,
        evidence: [],
        gatedSummary: "We could not read this page's verification tags.",
      },
      context.outcome,
    );
  }
  const { dom } = context;

  const found = VERIFICATION_METAS.map((entry) => {
    const meta = dom.metas.find((candidate) => candidate.key.toLowerCase() === entry.key);
    return { ...entry, present: meta !== undefined, anchor: meta?.anchor ?? null };
  });
  const present = found.filter((entry) => entry.present);

  const observed: JsonValue = found.map((entry) => ({ tag: entry.key, service: entry.label, present: entry.present }));
  const dnsCaveat =
    "Verification by DNS TXT record — which is what Search Console recommends and what most hosts set up for you — leaves no trace in your HTML, so an empty result here says nothing either way.";

  return passResult(snapshot, {
    ...VERIFICATION_SHARED,
    summary:
      present.length === 0
        ? `No verification meta tags are present on this page. ${dnsCaveat} If you have never set up Search Console at all, it is free and it is the only place you will see why Google is or is not indexing you.`
        : `The page carries verification tags for ${listOf(present.map((entry) => entry.label), 4)}. ${dnsCaveat}`,
    evidence: [
      evidenceItem(
        "element",
        "Verification meta tags",
        observed,
        "An inventory only — no threshold is applied",
        present[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/metas", 'meta[name="google-site-verification"]'),
      ),
    ],
  });
}

/* ================================================================== *
 * ANA-003 — advertising and pixel inventory (info, weight 0)
 * ================================================================== */

const PIXEL_SHARED = {
  id: "analytics.ad-pixels",
  catalogId: "ANA-003",
  pillar: "analytics",
  severity: "info",
  title: "Advertising and tracking pixels on the page",
  whyItMatters:
    "An inventory of the ad and tracking pixels named in your HTML. It is here so you know what your page loads — presence is not proof that a pixel fires, and it says nothing about whether your consent setup is correct, which is a legal question no scanner can answer.",
} as const;

function evaluatePixels(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...PIXEL_SHARED, evidence: [], gatedSummary: "We could not look for tracking pixels on this page." },
      context.outcome,
    );
  }
  const { dom } = context;

  const pixels = matchVendors(dom, AD_PIXEL_SIGNATURES);
  const thirdPartyHosts = [
    ...new Set(
      staticResourceUrls(dom)
        .map((url) => {
          try {
            return new URL(url).hostname;
          } catch {
            return "";
          }
        })
        .filter((host) => host !== "" && host !== snapshot.target.asciiHostname),
    ),
  ];

  const observed: JsonValue = {
    pixels: pixels.map((entry) => ({ vendor: entry.vendor, matched: entry.matched })),
    thirdPartyScriptHosts: thirdPartyHosts.slice(0, 20),
    thirdPartyHostCount: thirdPartyHosts.length,
  };

  return passResult(snapshot, {
    ...PIXEL_SHARED,
    summary:
      pixels.length === 0
        ? `We found no advertising pixels in the served HTML. The page does reference ${thirdPartyHosts.length} third-party ${plural(thirdPartyHosts.length, "host", "hosts")}${thirdPartyHosts.length === 0 ? "" : ` (${listOf(thirdPartyHosts, 4)})`}. ${INVISIBILITY_CAVEAT}`
        : `The page loads ${listOf(pixels.map((entry) => entry.vendor), 5)}. Recorded so you know what is on the page; whether each one fires, and whether it should fire before consent, is not something we can determine. ${INVISIBILITY_CAVEAT}`,
    evidence: [
      evidenceItem(
        "element",
        "Advertising and pixel signatures",
        observed,
        "An inventory only — no threshold is applied",
        dom.scripts[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/scripts"),
      ),
    ],
  });
}

/* ================================================================== *
 * Definitions
 * ================================================================== */

export const analyticsChecks: readonly CheckDefinition[] = [
  {
    id: "analytics.tag-present",
    version: 1,
    pillar: "analytics",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateAnalytics,
  },
  {
    id: "analytics.search-console-verification",
    version: 1,
    pillar: "analytics",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateVerification,
  },
  {
    id: "analytics.ad-pixels",
    version: 1,
    pillar: "analytics",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluatePixels,
  },
];
