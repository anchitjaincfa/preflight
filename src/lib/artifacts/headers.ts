// src/lib/artifacts/headers.ts — security-header snippets for Vercel and Netlify.
//
// Two rules govern this whole file:
//   1. Only headers whose check actually failed are emitted.
//   2. Every generated CSP is Content-Security-Policy-Report-Only. There is no
//      branch here that produces an enforcing Content-Security-Policy, because
//      we sampled a handful of pages over HTTP and cannot see what your site
//      loads at runtime.

import { fired, firedIds, type ArtifactContext } from "./context";
import { SECURITY_HEADER_TRIGGERS } from "./check-ids";
import { CSP_HEADER_NAME, CSP_REPORT_ONLY_NOTE, type GeneratedArtifact } from "./types";

interface HeaderSpec {
  readonly key: string;
  readonly value: string;
  readonly why: string;
}

/** Third-party origins we actually saw the page load from. */
function observedOrigins(context: ArtifactContext): readonly string[] {
  const origins = new Set<string>();
  const candidates = [
    ...(context.dom?.scripts ?? []).map((script) => script.src),
    ...(context.dom?.stylesheets ?? []).map((sheet) => sheet.href),
    ...context.snapshot.samples.assets.map((asset) => asset.url),
  ];
  for (const candidate of candidates) {
    if (candidate === null || candidate.length === 0) continue;
    try {
      const url = new URL(candidate, context.siteUrl);
      if (url.protocol !== "https:") continue;
      if (url.origin === context.origin) continue;
      origins.add(url.origin);
    } catch {
      // A malformed src is the DOM's problem, not this file's.
    }
  }
  return [...origins].sort();
}

function cspValue(context: ArtifactContext): string {
  const extra = observedOrigins(context);
  const scriptSrc = ["'self'", "'unsafe-inline'", ...extra];
  const styleSrc = ["'self'", "'unsafe-inline'", ...extra];
  const connectSrc = ["'self'", ...extra];
  const fontSrc = ["'self'", "data:", ...extra];
  const imgSrc = ["'self'", "data:", "blob:", "https:"];

  return [
    "default-src 'self'",
    `script-src ${scriptSrc.join(" ")}`,
    `style-src ${styleSrc.join(" ")}`,
    `img-src ${imgSrc.join(" ")}`,
    `font-src ${fontSrc.join(" ")}`,
    `connect-src ${connectSrc.join(" ")}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

function specs(context: ArtifactContext): readonly HeaderSpec[] {
  const out: HeaderSpec[] = [];

  if (fired(context, "hsts")) {
    out.push({
      key: "Strict-Transport-Security",
      value: "max-age=31536000; includeSubDomains",
      why: "Tells browsers to refuse plain HTTP to this host for a year. Note the omission of `preload`: preloading is close to irreversible and must not be switched on by a generated file.",
    });
  }
  if (fired(context, "csp")) {
    out.push({
      key: CSP_HEADER_NAME,
      value: cspValue(context),
      why: "Report-only. It observes and reports; it blocks nothing. See the notes on this artifact before you consider enforcing it.",
    });
  }
  if (fired(context, "frameAncestors")) {
    out.push({
      key: "X-Frame-Options",
      value: "DENY",
      why: "Stops your pages being embedded in someone else's iframe. If you deliberately embed your own site (a docs preview, a Notion embed, a Stripe checkout return page), this will break it — use `SAMEORIGIN` instead.",
    });
  }
  if (fired(context, "nosniff")) {
    out.push({
      key: "X-Content-Type-Options",
      value: "nosniff",
      why: "Stops the browser guessing a response's type. Safe on every site we have seen; the only breakage is a file you serve with the wrong Content-Type, which was already a bug.",
    });
  }
  if (fired(context, "referrerPolicy")) {
    out.push({
      key: "Referrer-Policy",
      value: "strict-origin-when-cross-origin",
      why: "Sends the full path to your own site and only the origin to third parties. This is what analytics referrer reports expect; `no-referrer` would blank them.",
    });
  }
  if (fired(context, "permissionsPolicy")) {
    out.push({
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=()",
      why: "Switches off browser features this site showed no sign of using. If you add a payment sheet, a map or a video call later, remove the matching entry or it will fail silently.",
    });
  }
  return out;
}

function vercelJson(headers: readonly HeaderSpec[]): string {
  return `${JSON.stringify(
    {
      headers: [
        {
          source: "/(.*)",
          headers: headers.map((header) => ({ key: header.key, value: header.value })),
        },
      ],
    },
    null,
    2,
  )}\n`;
}

function netlifyToml(headers: readonly HeaderSpec[]): string {
  const lines = ["[[headers]]", '  for = "/*"', "  [headers.values]"];
  for (const header of headers) {
    lines.push(`    ${header.key} = "${header.value.replace(/"/gu, '\\"')}"`);
  }
  return `${lines.join("\n")}\n`;
}

function whyBlock(headers: readonly HeaderSpec[]): string {
  return headers.map((header) => `- ${header.key}: ${header.why}`).join("\n");
}

export function headerArtifacts(context: ArtifactContext): readonly GeneratedArtifact[] {
  const headers = specs(context);
  if (headers.length === 0) return [];

  const hasCsp = headers.some((header) => header.key === CSP_HEADER_NAME);
  const hasHsts = headers.some((header) => header.key === "Strict-Transport-Security");
  const provenance = `Generated because these checks failed: ${firedIds(context, SECURITY_HEADER_TRIGGERS).join(", ")}.`;
  const cspNote = hasCsp ? ` ${CSP_REPORT_ONLY_NOTE}` : "";
  const rationale = `\n\nWhat each header does and what it can break:\n${whyBlock(headers)}`;

  const host = context.stack.host;
  const wantVercel = host === "vercel" || host === "unknown" || host === "other";
  const wantNetlify = host === "netlify" || host === "unknown" || host === "other";
  const ambiguous = wantVercel && wantNetlify;
  const platformNote = ambiguous
    ? ` We could not identify your host from the response headers (we saw "${host}"), so both a Vercel and a Netlify snippet are included. Apply the one that matches your deploy and delete the other. If you are on Cloudflare Pages, Render or a plain Nginx box, neither file applies — set the same header names in that platform's own configuration.`
    : "";

  const out: GeneratedArtifact[] = [];

  if (wantVercel) {
    out.push({
      kind: "security-headers-vercel",
      filename: "headers/vercel.json",
      language: "json",
      content: vercelJson(headers),
      additive: true,
      precheck: `Check whether your repository root already has a vercel.json: \`test -f vercel.json && cat vercel.json\`. If it does, DO NOT overwrite it — copy only the objects inside the "headers" array below into the "headers" array you already have. Replacing the file would drop your rewrites, redirects, regions and function config. Also confirm you are not already setting these headers in next.config.ts (\`async headers()\`) or in middleware; two sources for one header is how you get a duplicate that browsers ignore.`,
      apply: `Merge the "headers" array into vercel.json at the repository root (or create the file if there is none), commit, and deploy to a PREVIEW deployment first — not production.`,
      verify: `Run \`curl -sI https://<your-preview-url>/ | grep -iE '${headers.map((header) => header.key).join("|")}'\` and confirm every header you added comes back with the value you set. Then load the preview in Chrome with DevTools open and watch the Console: ${hasCsp ? "report-only CSP violations appear there as \"[Report Only]\" warnings. Click through your signup, checkout and any embedded widget, and read every one. Those warnings are exactly the list of things that would break if you ever enforced this policy." : "there should be no new errors."} Only promote to production once the preview behaves identically to today's site.`,
      rollback: `Remove the objects you added from the "headers" array (or delete vercel.json if you created it) and redeploy. Headers are per-response, so the previous behaviour is back on the very next request${!hasHsts ? "" : " — except Strict-Transport-Security, which browsers remember for max-age seconds. If you need to undo HSTS quickly, redeploy with \`max-age=0\` rather than removing the header outright, and leave that in place for a day."}.`,
      notes: `${provenance}${platformNote} CONFLICT WARNING: we cannot see your repository, so we cannot know whether vercel.json already exists — the precheck is not optional.${rationale}${cspNote}`,
      ordering: 60,
    });
  }

  if (wantNetlify) {
    out.push({
      kind: "security-headers-netlify",
      filename: "headers/netlify.toml",
      language: "toml",
      content: netlifyToml(headers),
      additive: true,
      precheck: `Check whether your repository root already has a netlify.toml: \`test -f netlify.toml && cat netlify.toml\`. If it does, append ONLY the [[headers]] block below — do not replace the file, or you will drop your build command, publish directory and redirects. Also check for a \`public/_headers\` file, which sets the same thing a different way; if one exists, edit that instead so there is a single source.`,
      apply: `Append the [[headers]] block to netlify.toml at the repository root (or create the file if there is none), commit, and let Netlify build a DEPLOY PREVIEW first — not production.`,
      verify: `Run \`curl -sI https://<deploy-preview-url>/ | grep -iE '${headers.map((header) => header.key).join("|")}'\` and confirm every header comes back. Netlify's Deploy log also prints a "Header rules processed" line with a count — check it is not zero, which is what you see when the TOML is in the wrong place. ${hasCsp ? "Then browse the preview with DevTools open and read every \"[Report Only]\" console warning; that list is what enforcing would break." : ""}`,
      rollback: `Delete the [[headers]] block you added (or the file, if you created it) and redeploy${!hasHsts ? "" : ". Strict-Transport-Security is remembered by browsers for max-age seconds — to undo it quickly, redeploy with \`max-age=0\` for a day rather than removing the header"}.`,
      notes: `${provenance}${platformNote} CONFLICT WARNING: we cannot see your repository, so we cannot know whether netlify.toml or public/_headers already exists — the precheck is not optional.${rationale}${cspNote}`,
      ordering: 61,
    });
  }

  return out;
}
