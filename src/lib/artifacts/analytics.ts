// src/lib/artifacts/analytics.ts — a measurement snippet, generated only when the
// scan found no analytics at all.

import { firedResult, type ArtifactContext } from "./context";
import type { GeneratedArtifact } from "./types";

export function analyticsArtifacts(context: ArtifactContext): readonly GeneratedArtifact[] {
  const result = firedResult(context, "analyticsMissing");
  if (result === null) return [];

  const content = [
    `<!-- Analytics for ${context.host}. Pick ONE of the three blocks below and`,
    "     delete the other two. Running two analytics tools measures the same",
    "     visits twice and makes every number you report wrong. -->",
    "",
    "<!-- Option A — Plausible. No cookies, no consent banner needed in most of",
    "     the EU, ~1 KB. Replace the data-domain with your bare hostname. -->",
    `<script defer data-domain="${context.host}" src="https://plausible.io/js/script.js"></script>`,
    "",
    "<!-- Option B — Vercel Analytics. Only if you deploy on Vercel. This is a",
    "     package, not a tag: run `npm i @vercel/analytics`, then render",
    "     <Analytics /> from '@vercel/analytics/react' inside your root layout. -->",
    "",
    "<!-- Option C — Google Analytics 4. Replace G-XXXXXXXXXX with your own",
    "     Measurement ID from Admin → Data Streams → Web. GA4 sets cookies, so in",
    "     the EU/UK it usually needs to sit behind your consent banner rather than",
    "     load on page one. -->",
    '<script async src="https://www.googletagmanager.com/gtag/js?id=G-XXXXXXXXXX"></script>',
    "<script>",
    "  window.dataLayer = window.dataLayer || [];",
    "  function gtag(){dataLayer.push(arguments);}",
    "  gtag('js', new Date());",
    "  gtag('config', 'G-XXXXXXXXXX');",
    "</script>",
    "",
  ].join("\n");

  return [
    {
      kind: "analytics",
      filename: "head/analytics.html",
      language: "html",
      content,
      additive: true,
      precheck: `We found no analytics in the HTML your server sent, but a tag manager or a client-side router can inject one after load — so check before you add a second. Open ${context.siteUrl} with DevTools → Network, filter on "collect", "plausible", "posthog" and "gtag", and reload. If any of those fire, you already have analytics and this file is not for you. Then create the account and get the real Measurement ID or domain: pasting the placeholder below collects nothing.`,
      apply: `Choose exactly one option, delete the other two, replace the placeholder ID, and add it to <head> in your root layout so it loads on every page. On Framer and Webflow use the site-wide custom code panel, not a per-page embed.`,
      verify: `Open your site in a private window with your analytics provider's real-time view open in a second tab (Realtime in GA4, the live dashboard in Plausible). Your own visit should appear within about 30 seconds, attributed to the right path. Then check DevTools → Network shows exactly one request to your provider per page view — two means the tag is in the layout twice.`,
      rollback: `Remove the script from your layout and redeploy. Data already collected stays in the provider's dashboard; delete the property there if you want it gone.`,
      notes: `Generated because ${result.checkId} failed. This check reads the HTML we were served — a tag injected by Google Tag Manager or by client-side JavaScript is genuinely invisible to it, which is why the precheck asks you to confirm in the browser first. Installing a tag is not the same as measuring the thing that matters: confirming that your signup or purchase event actually fires is a manual task in your report, and it is the one that decides whether your numbers mean anything.`,
      ordering: 80,
    },
  ];
}
