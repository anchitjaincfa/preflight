// src/lib/artifacts/notfound.ts — a real 404 page, generated only when a missing
// URL on this site answered with something other than 404/410.

import { escapeHtml, firedResult, organizationName, type ArtifactContext } from "./context";
import type { GeneratedArtifact } from "./types";

function observedStatus(context: ArtifactContext): number | null {
  return context.snapshot.samples.trust404?.http.status ?? null;
}

function page(context: ArtifactContext): string {
  const name = escapeHtml(organizationName(context));
  const home = escapeHtml(context.siteUrl);
  const links = context.observedUrls
    .filter((url) => url !== context.siteUrl && url !== context.origin)
    .slice(0, 5)
    .map((url) => {
      const path = url.slice(context.origin.length) || "/";
      const label = escapeHtml(path.replace(/^\//u, "").replace(/[-_/]+/gu, " ").trim() || "Home");
      return `      <li><a href="${escapeHtml(path)}">${label}</a></li>`;
    });

  return [
    "<!doctype html>",
    '<html lang="en">',
    "  <head>",
    '    <meta charset="utf-8" />',
    '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
    '    <meta name="robots" content="noindex" />',
    `    <title>Page not found — ${name}</title>`,
    "  </head>",
    "  <body>",
    "    <main>",
    "      <h1>We could not find that page</h1>",
    "      <p>",
    "        The link you followed is broken or the page has moved. Nothing is wrong",
    "        with your connection.",
    "      </p>",
    `      <p><a href="${home}">Go to the ${name} home page</a></p>`,
    ...(links.length > 0 ? ["      <h2>Or try one of these</h2>", "      <ul>", ...links, "      </ul>"] : []),
    "    </main>",
    "  </body>",
    "</html>",
    "",
  ].join("\n");
}

export function notFoundArtifacts(context: ArtifactContext): readonly GeneratedArtifact[] {
  const result = firedResult(context, "softNotFound");
  if (result === null) return [];

  const status = observedStatus(context);
  const statusText = status === null ? "a non-404 response" : `HTTP ${String(status)}`;

  return [
    {
      kind: "not-found-page",
      filename: "404.html",
      language: "html",
      content: page(context),
      additive: true,
      precheck: `Confirm the problem is still there: open ${context.origin}/this-page-does-not-exist in a browser with DevTools → Network open and look at the status of the very first request. We saw ${statusText}. If it now says 404 you have already fixed it and nothing here is needed. Also find out WHERE the 200 comes from — a catch-all route, an SPA rewrite (\`/* /index.html 200\` in Netlify, a \`rewrites\` entry in vercel.json), or a CMS "unpublished page" fallback. Deleting a page file will not help if a rewrite is swallowing the request.`,
      apply: `The status code matters more than the markup. On Next.js App Router, create app/not-found.tsx — the framework returns 404 automatically. On plain static hosting, save this as 404.html at the site root: Netlify and Cloudflare Pages serve it with a 404 status, and Vercel serves /404.html for unmatched paths. If an SPA rewrite is the cause, narrow its \`source\` so it stops matching every path.`,
      verify: `Run \`curl -o /dev/null -s -w "%{http_code}\\n" ${context.origin}/this-page-does-not-exist\` and read the number. It must be 404 (or 410 for a page you removed on purpose). A 200 means it is still a soft 404 no matter how good the page looks. Then open the same URL in a browser and read the page as a lost visitor would.`,
      rollback: `Delete 404.html (or app/not-found.tsx) and restore the rewrite you narrowed. The site returns to its previous behaviour on the next deploy — nothing is cached beyond your CDN's normal TTL for an error response.`,
      notes: `Generated because ${result.checkId} failed: a URL that does not exist on this site returned ${statusText} instead of 404. Google calls this a soft 404 and it silently drains crawl budget, because every broken link looks like a real page. The markup here is deliberately plain — copy the structure into your own layout rather than shipping this raw file, or the page will look nothing like the rest of your site. We can check the status code; whether the page actually rescues the visit is a manual review task.`,
      ordering: 70,
    },
  ];
}
