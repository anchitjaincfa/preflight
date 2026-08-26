// src/lib/checks/experience/stack.ts
// Catalog STACK-001 — pillar "stack", severity info, weight 0.
//
// This is a diagnostic only. It NEVER moves the score (pillar weight 0 and
// severity weight 0) and it never fails a site. Its one job is to tell the rest
// of the product which builder wrote this site, so fix instructions can be
// phrased in that tool's language — and to say honestly when it does not know.
// Downstream copy may only be tailored when confidence is "high".

import { resolveWeight } from "@/contracts/ruleset";
import type { BuilderId, StackFingerprint } from "@/contracts/api";
import type { CheckDefinition, CheckResult, DomFacts, JsonValue, PageObservation, ScanSnapshot } from "@/contracts/scanner";
import {
  HEAD_REQUIREMENTS,
  evidenceItem,
  findMeta,
  gatedResult,
  headerValues,
  htmlContext,
  normText,
  passResult,
  pointerAnchor,
} from "./shared";

interface BuilderRule {
  readonly builder: BuilderId;
  readonly label: string;
  /** Hostname suffixes the builder hands out. Strong. */
  readonly hostSuffixes: readonly string[];
  /** Script or asset hosts that only that builder emits. Strong. */
  readonly scriptSignatures: readonly string[];
  /** Values that appear in a <meta name="generator"> tag. Strong. */
  readonly generatorSignatures: readonly string[];
  /** Anything else: link destinations, attribute names. Weak on its own. */
  readonly weakSignatures: readonly string[];
}

const BUILDER_RULES: readonly BuilderRule[] = [
  {
    builder: "lovable",
    label: "Lovable",
    hostSuffixes: [".lovable.app", ".lovableproject.com"],
    scriptSignatures: ["gpteng.co", "gptengineer.js", "lovable-tagger"],
    generatorSignatures: ["lovable"],
    weakSignatures: ["lovable.dev/projects", "lovable.app"],
  },
  {
    builder: "v0",
    label: "v0",
    hostSuffixes: [".vusercontent.net", ".v0.dev", ".v0.app"],
    scriptSignatures: ["v0.dev/chat", "vusercontent.net"],
    generatorSignatures: ["v0"],
    weakSignatures: ["v0.dev", "v0.app"],
  },
  {
    builder: "bolt",
    label: "Bolt",
    hostSuffixes: [".bolt.host", ".bolt.new", ".stackblitz.io", ".webcontainer.io"],
    scriptSignatures: ["bolt.new", "stackblitz.com"],
    generatorSignatures: ["bolt", "stackblitz"],
    weakSignatures: ["bolt.new"],
  },
  {
    builder: "replit",
    label: "Replit",
    hostSuffixes: [".replit.app", ".replit.dev", ".repl.co"],
    scriptSignatures: ["replit.com/public/js/replit-badge", "replit-dev-banner", "cdn.replit.com"],
    generatorSignatures: ["replit"],
    weakSignatures: ["replit.com"],
  },
  {
    builder: "framer",
    label: "Framer",
    hostSuffixes: [".framer.website", ".framer.app", ".framer.media"],
    scriptSignatures: ["framerusercontent.com", "events.framer.com", "framer.com/m/"],
    generatorSignatures: ["framer"],
    weakSignatures: ["framer.com"],
  },
  {
    builder: "webflow",
    label: "Webflow",
    hostSuffixes: [".webflow.io"],
    scriptSignatures: [
      "assets.website-files.com",
      "assets-global.website-files.com",
      "cdn.prod.website-files.com",
      "uploads-ssl.webflow.com",
      "webflow.js",
    ],
    generatorSignatures: ["webflow"],
    weakSignatures: ["data-wf-page", "data-wf-site", "w-nav", "webflow.com"],
  },
  {
    builder: "base44",
    label: "Base44",
    hostSuffixes: [".base44.app", ".base44.com"],
    scriptSignatures: ["base44.app", "cdn.base44"],
    generatorSignatures: ["base44"],
    weakSignatures: ["base44"],
  },
];

/** Framework and bundler hints. Recorded as signals; never set a builder. */
const FRAMEWORK_SIGNATURES: readonly { readonly signal: string; readonly needle: string }[] = [
  { signal: "framework:next.js (__NEXT_DATA__ or /_next/ assets)", needle: "/_next/" },
  { signal: "framework:nuxt (/_nuxt/ assets)", needle: "/_nuxt/" },
  { signal: "framework:astro (astro island markup)", needle: "astro-island" },
  { signal: "framework:remix (/build/ entry)", needle: "__remixContext" },
  { signal: "bundler:vite (/assets/index-*.js)", needle: "/assets/index-" },
  { signal: "cms:wordpress (/wp-content/)", needle: "/wp-content/" },
  { signal: "commerce:shopify (cdn.shopify.com)", needle: "cdn.shopify.com" },
];

function detectHost(
  page: PageObservation | null,
  hostname: string,
): StackFingerprint["host"] {
  if (page === null) return "unknown";
  const server = normText(headerValues(page, "server").join(" "));
  const headerNames = Object.keys(page.http.headers).map((name) => name.toLowerCase());
  const has = (name: string): boolean => headerNames.includes(name);

  if (has("x-vercel-id") || has("x-vercel-cache") || server.includes("vercel")) return "vercel";
  if (has("x-nf-request-id") || server.includes("netlify")) return "netlify";
  if (has("cf-ray") || server.includes("cloudflare")) return "cloudflare";
  if (has("x-amz-cf-id") || has("x-amz-request-id") || server.includes("amazons3") || server.includes("awselb")) {
    return "aws";
  }

  const lower = hostname.toLowerCase();
  if (lower.endsWith(".vercel.app")) return "vercel";
  if (lower.endsWith(".netlify.app")) return "netlify";
  if (lower.endsWith(".pages.dev") || lower.endsWith(".workers.dev")) return "cloudflare";
  if (lower.endsWith(".amplifyapp.com") || lower.endsWith(".cloudfront.net")) return "aws";
  return "other";
}

/**
 * Deterministic builder fingerprint. Public entrypoint: the report route uses
 * this to populate `StackFingerprint`. Confidence is reported honestly and the
 * caller must only tailor wording when it is "high".
 */
export function fingerprintStack(snapshot: Readonly<ScanSnapshot>): StackFingerprint {
  const page = snapshot.root;
  const dom: DomFacts | null = page?.dom ?? null;
  const hostname = snapshot.target.asciiHostname.toLowerCase();

  const scriptText = normText(
    dom === null ? "" : dom.scripts.map((script) => script.src ?? "").join(" "),
  );
  const styleText = normText(dom === null ? "" : dom.stylesheets.map((sheet) => sheet.href).join(" "));
  const linkText = normText(
    dom === null ? "" : dom.links.map((link) => link.hrefResolved ?? link.hrefRaw).join(" "),
  );
  const generator = normText(dom === null ? null : findMeta(dom, "name", "generator")?.content ?? null);
  const markupText = normText(
    dom === null
      ? ""
      : [dom.htmlLang.anchor.excerpt?.text ?? "", dom.text.excerpt?.text ?? ""].join(" "),
  );
  const assetText = `${scriptText} ${styleText}`;
  const poweredBy = normText(headerValues(page, "x-powered-by").join(" "));

  const signals: string[] = [];
  let winner: { readonly rule: BuilderRule; readonly strong: number; readonly weak: number } | null = null;

  for (const rule of BUILDER_RULES) {
    const hits: string[] = [];
    let strong = 0;
    let weak = 0;

    for (const suffix of rule.hostSuffixes) {
      if (hostname.endsWith(suffix)) {
        strong += 1;
        hits.push(`host:${suffix}`);
      }
    }
    for (const signature of rule.scriptSignatures) {
      if (assetText.includes(signature)) {
        strong += 1;
        hits.push(`asset:${signature}`);
      }
    }
    for (const signature of rule.generatorSignatures) {
      if (generator.includes(signature) || poweredBy.includes(signature)) {
        strong += 1;
        hits.push(`generator:${signature}`);
      }
    }
    for (const signature of rule.weakSignatures) {
      if (linkText.includes(signature) || markupText.includes(signature)) {
        weak += 1;
        hits.push(`mention:${signature}`);
      }
    }

    if (strong + weak === 0) continue;
    for (const hit of hits) signals.push(`${rule.builder} ${hit}`);
    const better =
      winner === null || strong > winner.strong || (strong === winner.strong && weak > winner.weak);
    if (better) winner = { rule, strong, weak };
  }

  for (const framework of FRAMEWORK_SIGNATURES) {
    if (assetText.includes(framework.needle) || markupText.includes(framework.needle)) {
      signals.push(framework.signal);
    }
  }
  if (poweredBy.length > 0) signals.push(`header:x-powered-by=${poweredBy}`);

  const host = detectHost(page, hostname);
  if (host !== "unknown" && host !== "other") signals.push(`host:${host}`);

  if (winner === null) {
    return { builder: null, confidence: "none", signals, host };
  }

  const confidence: StackFingerprint["confidence"] =
    winner.strong >= 2 ? "high" : winner.strong === 1 ? "medium" : "low";

  return { builder: winner.rule.builder, confidence, signals, host };
}

function builderLabel(builder: BuilderId | null): string {
  const rule = BUILDER_RULES.find((candidate) => candidate.builder === builder);
  return rule?.label ?? "an unrecognised tool";
}

function evaluateStackFingerprint(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "stack.builder-fingerprint",
    catalogId: "STACK-001",
    pillar: "stack",
    severity: "info",
    weight: 0,
    title: "What built this site",
    whyItMatters:
      "Knowing which tool built the site lets us write the fix steps in the language of that tool rather than in generic web jargon. It is a hint for us, not a mark against you: it never affects your score, and when we are not sure we say so and give you generic steps instead.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not fingerprint the tool that built this site." },
      context.outcome,
    );
  }

  const fingerprint = fingerprintStack(snapshot);
  const observed: JsonValue = {
    builder: fingerprint.builder,
    confidence: fingerprint.confidence,
    host: fingerprint.host,
    signals: [...fingerprint.signals],
  };

  const summary =
    fingerprint.builder === null
      ? `We could not tell which tool built this site${fingerprint.host === "unknown" || fingerprint.host === "other" ? "" : `, though it is served from ${fingerprint.host}`}. Fix instructions will be written in generic terms.`
      : fingerprint.confidence === "high"
        ? `This looks like a ${builderLabel(fingerprint.builder)} site (high confidence, ${fingerprint.signals.length} signal${fingerprint.signals.length === 1 ? "" : "s"}), served from ${fingerprint.host}. We will write the fix steps for ${builderLabel(fingerprint.builder)}.`
        : `There are ${fingerprint.confidence}-confidence signs of ${builderLabel(fingerprint.builder)}, served from ${fingerprint.host}. That is not enough for us to assume it, so fix instructions stay generic.`;

  return passResult(snapshot, {
    ...shared,
    summary,
    evidence: [
      evidenceItem(
        "text",
        "Builder fingerprint",
        observed,
        "A diagnostic only — this check never affects the score",
        pointerAnchor(snapshot, "/root/dom/scripts"),
      ),
    ],
  });
}

export const stackChecks: readonly CheckDefinition[] = [
  {
    id: "stack.builder-fingerprint",
    version: 1,
    pillar: "stack",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateStackFingerprint,
  },
];
