// src/lib/artifacts/context.ts
//
// Everything the generators need, derived once from the snapshot and the check
// results. Pure: no I/O, no clock, no randomness, no database.

import type { CheckResult, DomFacts, PageObservation, ScanSnapshot } from "@/contracts/scanner";
import type { StackFingerprint } from "@/contracts/api";
import { fingerprintStack } from "@/lib/checks/experience";

import { TRIGGERS, type TriggerName } from "./check-ids";
import type { ArtifactOptions, Placement } from "./types";

export interface ArtifactContext {
  readonly snapshot: Readonly<ScanSnapshot>;
  readonly results: readonly CheckResult[];
  readonly options: ArtifactOptions;
  /** `https://example.com` — no trailing slash. */
  readonly origin: string;
  /** `example.com` — punycode form, matching `scan_jobs.host`. */
  readonly host: string;
  /** `https://example.com/` — the URL a human would type. */
  readonly siteUrl: string;
  readonly dom: DomFacts | null;
  readonly stack: StackFingerprint;
  /** Distinct same-origin page URLs we actually observed, sorted, root first. */
  readonly observedUrls: readonly string[];
  /** JSON-LD @type values already on the page, lower-cased. */
  readonly existingJsonLdTypes: readonly string[];
}

function trimSlash(value: string): string {
  return value.endsWith("/") && value.length > 1 ? value.slice(0, -1) : value;
}

function pageUrl(page: PageObservation | null): string | null {
  if (page === null) return null;
  return page.http.finalUrl.length > 0 ? page.http.finalUrl : page.http.requestedUrl;
}

export function buildContext(
  snapshot: Readonly<ScanSnapshot>,
  results: readonly CheckResult[],
  options: ArtifactOptions = {},
): ArtifactContext {
  const origin = trimSlash(snapshot.target.origin);
  const dom = snapshot.root?.dom ?? null;

  const urls = new Set<string>();
  const rootUrl = pageUrl(snapshot.root);
  if (rootUrl !== null) urls.add(rootUrl);
  for (const page of snapshot.samples.pages) {
    const url = pageUrl(page);
    if (url !== null && url.startsWith(`${origin}/`)) urls.add(url);
  }

  const observedUrls = [...urls].sort((a, b) => {
    if (a === rootUrl) return -1;
    if (b === rootUrl) return 1;
    return a.localeCompare(b);
  });

  const jsonLdTypes = new Set<string>();
  for (const block of dom?.jsonLd ?? []) {
    for (const type of block.types) jsonLdTypes.add(type.toLowerCase());
  }

  return {
    snapshot,
    results,
    options,
    origin,
    host: snapshot.target.asciiHostname,
    siteUrl: `${origin}/`,
    dom,
    stack: fingerprintStack(snapshot),
    observedUrls,
    existingJsonLdTypes: [...jsonLdTypes].sort(),
  };
}

/* -------------------------------------------------------------------------- */
/* Trigger lookup                                                              */
/* -------------------------------------------------------------------------- */

/** The failing result behind a trigger, or null when nothing fired. */
export function firedResult(
  context: ArtifactContext,
  trigger: TriggerName,
): CheckResult | null {
  const ids: readonly string[] = TRIGGERS[trigger];
  for (const result of context.results) {
    if (result.state === "FAIL" && ids.includes(result.checkId)) return result;
  }
  return null;
}

/** True when a check in this trigger group actually failed. Never "probably". */
export function fired(context: ArtifactContext, trigger: TriggerName): boolean {
  return firedResult(context, trigger) !== null;
}

export function firedAny(
  context: ArtifactContext,
  triggers: readonly TriggerName[],
): boolean {
  return triggers.some((trigger) => fired(context, trigger));
}

/** The check ids that actually fired, for the artifact's own provenance note. */
export function firedIds(
  context: ArtifactContext,
  triggers: readonly TriggerName[],
): readonly string[] {
  const ids: string[] = [];
  for (const trigger of triggers) {
    const result = firedResult(context, trigger);
    if (result !== null) ids.push(result.checkId);
  }
  return [...new Set(ids)].sort();
}

/** True when a confirmed blocker failed — the site is not merely imperfect. */
export function hasConfirmedBlocker(context: ArtifactContext): boolean {
  return context.results.some(
    (result) =>
      result.state === "FAIL" &&
      result.severity === "blocker" &&
      result.confirmation === "CONFIRMED",
  );
}

/* -------------------------------------------------------------------------- */
/* What the site already has                                                   */
/* -------------------------------------------------------------------------- */

type ResourceKey = "robots" | "sitemap" | "llms" | "manifest";

/**
 * Does the live site already serve this file? A 404 is a successful
 * observation of absence; anything 2xx means we must not hand over a
 * replacement (COMMANDMENT: additive only).
 */
export function resourceExists(context: ArtifactContext, key: ResourceKey): boolean {
  const resource = context.snapshot.resources[key];
  if (resource === null) return false;
  return resource.exists && resource.http.status >= 200 && resource.http.status < 300;
}

export function placementFor(context: ArtifactContext, key: ResourceKey): Placement {
  return resourceExists(context, key) ? "merge" : "create";
}

/** The first ~1 KiB of an existing file, so a merge plan can quote it. */
export function resourceExcerpt(context: ArtifactContext, key: ResourceKey): string | null {
  return context.snapshot.resources[key]?.excerpt?.text ?? null;
}

/* -------------------------------------------------------------------------- */
/* Page facts used as real values in generated files                           */
/* -------------------------------------------------------------------------- */

export function pageTitle(context: ArtifactContext): string | null {
  const title = context.dom?.titles[0]?.value ?? null;
  if (title === null) return null;
  const trimmed = title.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** The brand half of a title such as "Acme — invoicing for freelancers". */
export function organizationName(context: ArtifactContext): string {
  const explicit = context.options.organizationName;
  if (typeof explicit === "string" && explicit.trim().length > 0) return explicit.trim();

  const title = pageTitle(context);
  if (title !== null) {
    const parts = title.split(/\s+[—–|·-]\s+/u);
    const first = parts[0]?.trim() ?? "";
    if (first.length >= 2 && first.length <= 60) return first;
  }
  const label = context.snapshot.target.unicodeHostname.replace(/^www\./u, "");
  const stem = label.split(".")[0] ?? label;
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

export function metaContent(context: ArtifactContext, key: string): string | null {
  const wanted = key.toLowerCase();
  for (const meta of context.dom?.metas ?? []) {
    if (meta.key.toLowerCase() === wanted) {
      const content = meta.content?.trim() ?? "";
      if (content.length > 0) return content;
    }
  }
  return null;
}

/** Longest H1/H2 text we saw, used as honest filler for a description. */
export function leadHeading(context: ArtifactContext): string | null {
  for (const heading of context.dom?.headings ?? []) {
    if (heading.level === 1 && heading.text.trim().length > 0) return heading.text.trim();
  }
  for (const heading of context.dom?.headings ?? []) {
    if (heading.level === 2 && heading.text.trim().length > 0) return heading.text.trim();
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Escaping                                                                    */
/* -------------------------------------------------------------------------- */

export function escapeXml(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&apos;");
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;");
}

/**
 * JSON-LD lives inside <script>. A literal `</script>` in a string value would
 * end the element early, so the `<` is escaped the way the JSON-LD spec allows.
 */
export function jsonLdScript(payload: unknown): string {
  const json = JSON.stringify(payload, null, 2).replace(/</gu, "\\u003c");
  return `<script type="application/ld+json">\n${json}\n</script>`;
}
