// src/lib/collectors/fetch-discovery.ts
//
// Step 3 of 8. Sitemap (robots-declared first, then /sitemap.xml), /llms.txt and
// the web app manifest. Also builds the two deterministic inventories that
// sample_pages, sample_assets and probe_links_trust consume.
//
// Precedence: a `Sitemap:` directive in robots.txt wins over the conventional
// /sitemap.xml location. /sitemap.xml is only a fallback candidate, appended
// after every declared URL.

import { load } from "cheerio";

import type { CollectionError, DomFacts, JsonValue } from "@/contracts/scanner";
import { available, notApplicable, stepCapabilitiesUnavailable, unavailable } from "./capabilities";
import { failureError, fetchResource, robotsSitemaps } from "./fetch-policies";
import type {
  CapabilityEntry,
  CollectorContext,
  Inventory,
  InventoryAsset,
  InventoryUrl,
  ResourceEntry,
  SnapshotPart,
} from "./types";
import {
  StepBudget,
  capabilityEntries,
  collapseWhitespace,
  compareStrings,
  effectiveOrigin,
  findPart,
  isSameOrigin,
  makePart,
  originUrl,
  partStatusFor,
  priorRoot,
  priorTarget,
  resolveUrl,
  toJsonValue,
} from "./util";

const STEP = "fetch_discovery" as const;

/** Hard parse cap. More entries than this and `truncated` is set. */
export const SITEMAP_URL_CAP = 5_000;
/** Child sitemaps fetched from a sitemap index, budget permitting. */
export const SITEMAP_INDEX_CHILD_CAP = 2;
/** Internal page URLs carried forward to sample_pages / probe_links_trust. */
export const INVENTORY_URL_CAP = 500;
export const INVENTORY_ASSET_CAP = 200;

const SITEMAP_MAX_BYTES = 320 * 1024;
const SITEMAP_CHILD_MAX_BYTES = 192 * 1024;
const LLMS_MAX_BYTES = 96 * 1024;
const MANIFEST_MAX_BYTES = 64 * 1024;

export async function collectDiscovery(ctx: CollectorContext): Promise<SnapshotPart> {
  const startedAt = ctx.clock.nowIso();
  const budget = new StepBudget(ctx.fetcher.budget, ctx.budget);
  const errors: CollectionError[] = [];
  const notes: string[] = [];
  const resources: ResourceEntry[] = [];
  const capabilities: CapabilityEntry[] = [];

  const target = priorTarget(ctx.prior);
  if (target === null) {
    return makePart({
      stepKey: STEP,
      status: "failed",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: stepCapabilitiesUnavailable(STEP, "UPSTREAM_STEP_FAILED", null),
      notes: ["capture_root produced no normalized target"],
      budgetUsed: budget.used,
    });
  }

  // Where the site actually lives after `capture_root` followed its redirects.
  // Addressing the pre-redirect origin re-walks the chain and bills every hop
  // to this step, and classifies the site's own pages as off-site.
  const origin = effectiveOrigin(target);
  const rootDom = priorRoot(ctx.prior)?.dom ?? null;
  const policies = findPart(ctx.prior, "fetch_policies");
  const robotsParsed =
    policies?.resources.find((entry) => entry.slot === "robots")?.observation.parsed ?? null;

  /* ---------------------------------------------------------- sitemap */

  const declared = robotsSitemaps(robotsParsed)
    .map((raw) => resolveUrl(origin, raw))
    .filter((url): url is string => url !== null);
  const candidates: string[] = [];
  for (const url of [...declared, originUrl(origin, "/sitemap.xml")]) {
    if (!candidates.includes(url)) candidates.push(url);
  }
  if (declared.length > 0) {
    notes.push(`robots.txt declared ${declared.length} sitemap url(s); those take precedence`);
  }

  const attempted: string[] = [];
  let sitemapUrls: string[] = [];
  let childSitemaps: string[] = [];
  let sitemapTruncated = false;
  let sitemapDone = false;
  let lastFailure: Parameters<typeof failureError>[1] = null;
  let sitemapKind: "urlset" | "sitemapindex" | "text" | "unknown" = "unknown";
  let sitemapSourceUrl: string | null = null;
  let fallbackEntry: { entry: ResourceEntry; httpId: string } | null = null;

  for (const candidate of candidates) {
    if (sitemapDone) break;
    attempted.push(candidate);
    const fetched = await fetchResource(ctx, budget, {
      url: candidate,
      kind: "sitemap",
      accept: "application/xml,text/xml,text/plain;q=0.8,*/*;q=0.5",
      maxBytes: SITEMAP_MAX_BYTES,
      purpose: "discovery",
    });
    if (fetched.observation === null) {
      lastFailure = fetched.failure;
      if (fetched.reason === "BUDGET_EXHAUSTED" || fetched.reason === "TIMEOUT") break;
      continue;
    }

    const parsed = parseSitemap(fetched.body ?? "", candidate, fetched.observation.exists);
    const entry: ResourceEntry = {
      slot: "sitemap",
      observation: {
        ...fetched.observation,
        parsed: sitemapJson({
          kind: parsed.kind,
          source: candidate,
          locs: parsed.locs,
          children: parsed.children,
          childrenFetched: [],
          truncated: parsed.truncated,
          attempted,
          exists: fetched.observation.exists,
        }),
        parseErrors: parsed.errors,
      },
    };

    // A 404 at one candidate is a real observation, but it must not stop us
    // trying the next declared location. Keep it only as a fallback.
    const usable = fetched.observation.exists && (parsed.locs.length > 0 || parsed.children.length > 0);
    if (!usable && fallbackEntry === null) {
      fallbackEntry = { entry, httpId: fetched.observation.http.id };
      continue;
    }
    if (!usable) continue;

    sitemapKind = parsed.kind;
    sitemapUrls = parsed.locs;
    childSitemaps = parsed.children;
    sitemapTruncated = parsed.truncated;
    sitemapSourceUrl = candidate;
    resources.push(entry);
    capabilities.push({
      capability: "sitemap",
      status: available(STEP, [fetched.observation.http.id]),
    });
    sitemapDone = true;
  }

  if (!sitemapDone && fallbackEntry !== null) {
    // Every candidate answered, none usefully. The observation still stands.
    resources.push(fallbackEntry.entry);
    capabilities.push({
      capability: "sitemap",
      status: available(STEP, [fallbackEntry.httpId]),
    });
    sitemapDone = true;
    notes.push("no candidate sitemap returned usable entries; the observation is recorded as-is");
  }

  if (!sitemapDone) {
    const err = failureError(
      STEP,
      lastFailure,
      "sitemap",
      candidates[0] ?? originUrl(origin, "/sitemap.xml"),
      notes,
      lastFailure === null ? "BUDGET_EXHAUSTED" : null,
    );
    errors.push(err);
    capabilities.push({
      capability: "sitemap",
      status: unavailable(STEP, lastFailure === null ? "BUDGET_EXHAUSTED" : "FETCH_FAILED", err.id),
    });
  }

  /* ------------------------------------------------------------ llms.txt */

  const llmsUrl = originUrl(origin, "/llms.txt");
  const llms = await fetchResource(ctx, budget, {
    url: llmsUrl,
    kind: "llms",
    accept: "text/plain,text/markdown;q=0.9,*/*;q=0.5",
    maxBytes: LLMS_MAX_BYTES,
    purpose: "discovery",
  });
  if (llms.observation === null) {
    const err = failureError(STEP, llms.failure, "llms", llmsUrl, notes, llms.reason);
    errors.push(err);
    capabilities.push({ capability: "llms", status: unavailable(STEP, llms.reason, err.id) });
  } else {
    const parsed = parseLlmsTxt(llms.body ?? "", llms.observation.exists);
    resources.push({
      slot: "llms",
      observation: { ...llms.observation, parsed: parsed.value, parseErrors: parsed.errors },
    });
    capabilities.push({
      capability: "llms",
      status: available(STEP, [llms.observation.http.id]),
    });
  }

  /* ------------------------------------------------------------ manifest */

  const manifestHref = declaredManifestHref(rootDom);
  if (manifestHref === null) {
    // Nothing to fetch. Whether the document SHOULD declare one is a dom.raw
    // question for a check, not something we can answer by fetching.
    capabilities.push({
      capability: "manifest",
      status: notApplicable(
        "the root document declares no <link rel=\"manifest\">, so there is no manifest to fetch",
      ),
    });
    notes.push("no web app manifest declared by the root document");
  } else {
    const manifest = await fetchResource(ctx, budget, {
      url: manifestHref,
      kind: "manifest",
      accept: "application/manifest+json,application/json;q=0.9,*/*;q=0.5",
      maxBytes: MANIFEST_MAX_BYTES,
      purpose: "discovery",
    });
    if (manifest.observation === null) {
      const err = failureError(
        STEP,
        manifest.failure,
        "manifest",
        manifestHref,
        notes,
        manifest.reason,
      );
      errors.push(err);
      capabilities.push({
        capability: "manifest",
        status: unavailable(STEP, manifest.reason, err.id),
      });
    } else {
      const parsed = parseManifest(manifest.body ?? "", manifest.observation.exists);
      resources.push({
        slot: "manifest",
        observation: {
          ...manifest.observation,
          parsed: parsed.value,
          parseErrors: parsed.errors,
        },
      });
      capabilities.push({
        capability: "manifest",
        status: available(STEP, [manifest.observation.http.id]),
      });
    }
  }

  /* -------------------------------------------------- sitemap index children */

  const childrenFetched: string[] = [];
  if (childSitemaps.length > 0) {
    for (const child of childSitemaps.slice(0, SITEMAP_INDEX_CHILD_CAP)) {
      const fetched = await fetchResource(ctx, budget, {
        url: child,
        kind: "sitemap",
        accept: "application/xml,text/xml,*/*;q=0.5",
        maxBytes: SITEMAP_CHILD_MAX_BYTES,
        purpose: "discovery",
      });
      if (fetched.observation === null) {
        sitemapTruncated = true;
        continue;
      }
      const parsed = parseSitemap(fetched.body ?? "", child, fetched.observation.exists);
      childrenFetched.push(child);
      for (const loc of parsed.locs) {
        if (sitemapUrls.length >= SITEMAP_URL_CAP) {
          sitemapTruncated = true;
          break;
        }
        if (!sitemapUrls.includes(loc)) sitemapUrls.push(loc);
      }
      if (parsed.truncated) sitemapTruncated = true;
    }
    if (childSitemaps.length > childrenFetched.length) sitemapTruncated = true;

    // Rewrite the sitemap resource with the merged view.
    const index = resources.findIndex((entry) => entry.slot === "sitemap");
    const existing = index >= 0 ? resources[index] : undefined;
    if (existing !== undefined) {
      resources[index] = {
        slot: "sitemap",
        observation: {
          ...existing.observation,
          parsed: sitemapJson({
            kind: sitemapKind,
            source: sitemapSourceUrl,
            locs: sitemapUrls,
            children: childSitemaps,
            childrenFetched,
            truncated: sitemapTruncated,
            attempted,
            exists: existing.observation.exists,
          }),
        },
      };
    }
  }

  /* ----------------------------------------------------------- inventories */

  const inventory = buildInventory({
    origin,
    normalizedUrl: target.normalizedUrl,
    sitemapUrls,
    rootDom,
  });

  return makePart({
    stepKey: STEP,
    status: partStatusFor(resources.length > 0, errors),
    startedAt,
    finishedAt: ctx.clock.nowIso(),
    capabilities: capabilityEntries(
      capabilities.map((entry) => [entry.capability, entry.status] as const),
    ),
    resources: resources.sort((a, b) => compareStrings(a.slot, b.slot)),
    errors,
    budgetUsed: budget.used,
    inventory,
    notes,
  });
}

/* ------------------------------------------------------------- inventories */

export function buildInventory(params: {
  readonly origin: string;
  readonly normalizedUrl: string;
  readonly sitemapUrls: readonly string[];
  readonly rootDom: DomFacts | null;
}): Inventory {
  const { origin, normalizedUrl, sitemapUrls, rootDom } = params;
  const seen = new Set<string>([stripTrailingSlash(normalizedUrl)]);
  const urls: InventoryUrl[] = [];
  let truncated = false;

  const push = (raw: string, source: InventoryUrl["source"]): void => {
    if (urls.length >= INVENTORY_URL_CAP) {
      truncated = true;
      return;
    }
    const resolved = resolveUrl(origin, raw);
    if (resolved === null) return;
    if (!isSameOrigin(resolved, origin)) return;
    const key = stripTrailingSlash(resolved);
    if (seen.has(key)) return;
    seen.add(key);
    urls.push({ url: resolved, source, rank: urls.length });
  };

  // Sitemap order is the site's own declared ordering: the canonical ranking.
  for (const loc of sitemapUrls) push(loc, "sitemap");
  for (const link of rootDom?.links ?? []) {
    if (link.kind !== "internal" || link.hrefResolved === null) continue;
    push(link.hrefResolved, "root_link");
  }

  const assets: InventoryAsset[] = [];
  const assetSeen = new Set<string>();
  const pushAsset = (raw: string | null, kind: InventoryAsset["kind"]): void => {
    if (raw === null || assets.length >= INVENTORY_ASSET_CAP) {
      if (raw !== null) truncated = true;
      return;
    }
    const resolved = resolveUrl(origin, raw);
    if (resolved === null || assetSeen.has(resolved)) return;
    assetSeen.add(resolved);
    assets.push({ url: resolved, kind, rank: assets.length });
  };

  for (const script of rootDom?.scripts ?? []) pushAsset(script.src, "script");
  for (const sheet of rootDom?.stylesheets ?? []) pushAsset(sheet.href, "stylesheet");
  for (const image of rootDom?.images ?? []) pushAsset(image.src, "image");
  for (const link of rootDom?.links ?? []) {
    if (link.hrefResolved === null) continue;
    if (link.rel.includes("preload") || link.rel.includes("prefetch")) {
      pushAsset(link.hrefResolved, guessAssetKind(link.hrefResolved));
    } else if (link.rel.some((rel) => rel === "icon" || rel === "apple-touch-icon")) {
      pushAsset(link.hrefResolved, "image");
    }
  }

  return { internalUrls: urls, assets, truncated };
}

function guessAssetKind(url: string): InventoryAsset["kind"] {
  const lower = url.toLowerCase();
  if (/\.(m?js|mjs|cjs)(\?|$)/.test(lower)) return "script";
  if (/\.css(\?|$)/.test(lower)) return "stylesheet";
  if (/\.(woff2?|ttf|otf|eot)(\?|$)/.test(lower)) return "font";
  if (/\.(png|jpe?g|gif|webp|avif|svg|ico)(\?|$)/.test(lower)) return "image";
  return "other";
}

function stripTrailingSlash(url: string): string {
  return url.length > 1 && url.endsWith("/") ? url.slice(0, -1) : url;
}

function declaredManifestHref(dom: DomFacts | null): string | null {
  if (dom === null) return null;
  for (const link of dom.links) {
    if (link.rel.includes("manifest") && link.hrefResolved !== null) {
      return link.hrefResolved;
    }
  }
  return null;
}

/* ---------------------------------------------------------------- sitemaps */

export interface ParsedSitemap {
  readonly kind: "urlset" | "sitemapindex" | "text" | "unknown";
  readonly locs: string[];
  readonly children: string[];
  readonly truncated: boolean;
  readonly errors: string[];
}

/** Handles `<urlset>`, `<sitemapindex>` and the plain-text sitemap variant. */
export function parseSitemap(text: string, baseUrl: string, exists: boolean): ParsedSitemap {
  const errors: string[] = [];
  if (!exists) {
    return { kind: "unknown", locs: [], children: [], truncated: false, errors };
  }

  const trimmed = text.trimStart();
  if (!trimmed.startsWith("<")) {
    // Plain-text sitemap: one absolute URL per line.
    const locs: string[] = [];
    let truncated = false;
    for (const line of text.split("\n")) {
      const value = line.trim();
      if (value === "" || value.startsWith("#")) continue;
      if (locs.length >= SITEMAP_URL_CAP) {
        truncated = true;
        break;
      }
      const resolved = resolveUrl(baseUrl, value);
      if (resolved !== null) locs.push(resolved);
    }
    if (locs.length === 0) errors.push("body is neither xml nor a plain-text url list");
    return { kind: locs.length > 0 ? "text" : "unknown", locs, children: [], truncated, errors };
  }

  let $: ReturnType<typeof load>;
  try {
    $ = load(text, { xml: true });
  } catch (error) {
    errors.push(`xml parse failed: ${error instanceof Error ? error.name : "unknown"}`);
    return { kind: "unknown", locs: [], children: [], truncated: false, errors };
  }

  const isIndex = $("sitemapindex").length > 0 || $("sitemap > loc").length > 0;
  const locs: string[] = [];
  const children: string[] = [];
  let truncated = false;

  if (isIndex) {
    for (const el of $("sitemap").toArray()) {
      const raw = collapseWhitespace($(el).find("loc").first().text());
      if (raw === "") continue;
      const resolved = resolveUrl(baseUrl, raw);
      if (resolved !== null) children.push(resolved);
    }
    if (children.length === 0) errors.push("sitemapindex declared no <loc> entries");
    return { kind: "sitemapindex", locs, children, truncated, errors };
  }

  for (const el of $("url").toArray()) {
    if (locs.length >= SITEMAP_URL_CAP) {
      truncated = true;
      break;
    }
    const raw = collapseWhitespace($(el).find("loc").first().text());
    if (raw === "") continue;
    const resolved = resolveUrl(baseUrl, raw);
    if (resolved !== null) locs.push(resolved);
  }
  if (locs.length === 0) errors.push("urlset declared no usable <loc> entries");
  return { kind: "urlset", locs, children, truncated, errors };
}

function sitemapJson(params: {
  readonly kind: string;
  readonly source: string | null;
  readonly locs: readonly string[];
  readonly children: readonly string[];
  readonly childrenFetched: readonly string[];
  readonly truncated: boolean;
  readonly attempted: readonly string[];
  readonly exists: boolean;
}): JsonValue {
  return {
    exists: params.exists,
    kind: params.kind,
    source: params.source,
    attempted: [...params.attempted],
    urlCount: params.locs.length,
    urls: [...params.locs],
    childSitemapCount: params.children.length,
    childSitemaps: [...params.children],
    childSitemapsFetched: [...params.childrenFetched],
    truncated: params.truncated,
    cap: SITEMAP_URL_CAP,
  };
}

/* ----------------------------------------------------------------- llms.txt */

export function parseLlmsTxt(
  text: string,
  exists: boolean,
): { value: JsonValue; errors: string[] } {
  const errors: string[] = [];
  if (!exists) return { value: { exists: false }, errors };

  const headings: string[] = [];
  let linkCount = 0;
  let bulletCount = 0;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#")) {
      if (headings.length < 50) headings.push(collapseWhitespace(trimmed.replace(/^#+/, "")));
    }
    if (trimmed.startsWith("-") || trimmed.startsWith("*")) bulletCount += 1;
    for (const _ of trimmed.matchAll(/\[[^\]]*\]\([^)]+\)/g)) linkCount += 1;
  }
  if (headings.length === 0) errors.push("llms.txt declares no markdown headings");

  return {
    value: {
      exists: true,
      bytes: Buffer.byteLength(text, "utf8"),
      headings,
      headingCount: headings.length,
      linkCount,
      bulletCount,
    },
    errors,
  };
}

/* ----------------------------------------------------------------- manifest */

export function parseManifest(
  text: string,
  exists: boolean,
): { value: JsonValue; errors: string[] } {
  const errors: string[] = [];
  if (!exists) return { value: { exists: false }, errors };
  try {
    const parsed = toJsonValue(JSON.parse(text) as unknown);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      errors.push("manifest is not a json object");
      return { value: { exists: true, manifest: null }, errors };
    }
    return { value: { exists: true, manifest: parsed }, errors };
  } catch (error) {
    errors.push(`manifest json parse failed: ${error instanceof Error ? error.name : "unknown"}`);
    return { value: { exists: true, manifest: null }, errors };
  }
}
