// src/lib/collectors/assemble.ts
//
// Pure, deterministic assembly of persisted parts into one `ScanSnapshot`.
//
// This function is the reason a scan can be spread across separate serverless
// invocations: parts are written to the database as JSON, read back in any
// order, and folded here. Given the same parts it MUST produce byte-identical
// output, because the snapshot hash is what makes two scans comparable and a
// parser change must never read as a change to the site.
//
// Determinism rules enforced here:
//   * every array is sorted by a content-derived key, never by arrival order
//   * every object is serialized through `canonicalJson` (sorted keys)
//   * `undefined` never appears; absence is `null`
//   * DOM json-pointers are rebased once positions are final

import { PART_BYTES_LIMIT } from "@/contracts/jobs";
import type {
  AssetObservation,
  Capability,
  CapabilityStatus,
  CollectionError,
  DnsObservation,
  DomFacts,
  JsonValue,
  LinkProbeObservation,
  PageObservation,
  ResourceObservation,
  SamplingMetadata,
  ScanSnapshot,
  TlsObservation,
  Anchor,
} from "@/contracts/scanner";
import { deriveCapabilities } from "./capabilities";
import type { JobDescriptor, ResourceSlot, SnapshotPart } from "./types";
import {
  byteLength,
  canonicalJson,
  compareStrings,
  makeExcerpt,
  normalizeTarget,
  sha256Hex,
} from "./util";

export { canonicalJson } from "./util";

export interface AssembleInput {
  readonly job: JobDescriptor;
  readonly ruleset: {
    readonly id: string;
    readonly semver: string;
    readonly hash: string;
  };
  readonly scannerBuildSha: string;
  readonly parts: readonly SnapshotPart[];
}

/* -------------------------------------------------------------- assembly */

export function assembleSnapshot(input: AssembleInput): ScanSnapshot {
  const parts = [...input.parts].sort((a, b) => compareStrings(a.stepKey, b.stepKey));

  const targetPart = parts.find((part) => part.target !== null)?.target ?? null;
  const fallback = normalizeTarget(input.job.requestedUrl);
  const asciiHostname =
    targetPart?.asciiHostname ?? (fallback.ok ? fallback.value.asciiHostname : "");
  const unicodeHostname =
    targetPart?.unicodeHostname ?? (fallback.ok ? fallback.value.unicodeHostname : "");
  const origin = targetPart?.origin ?? (fallback.ok ? fallback.value.origin : "");
  const normalizedUrl =
    targetPart?.normalizedUrl ??
    (fallback.ok ? fallback.value.normalizedUrl : input.job.requestedUrl);

  /* ---- network ---- */
  const dns: DnsObservation[] = dedupeById(parts.flatMap((part) => [...part.dns])).sort(
    (a, b) => compareStrings(a.id, b.id),
  );
  const tls: TlsObservation[] = dedupeById(parts.flatMap((part) => [...part.tls])).sort(
    (a, b) => compareStrings(a.id, b.id),
  );

  /* ---- pages ---- */
  const rootRaw = parts.find((part) => part.root !== null)?.root ?? null;
  const root =
    rootRaw === null ? null : withRebasedDom(rootRaw, "/root/dom");

  const sampledRaw = dedupeById(parts.flatMap((part) => [...part.pages])).sort(
    (a, b) =>
      compareStrings(a.http.requestedUrl, b.http.requestedUrl) ||
      compareStrings(a.id, b.id),
  );
  const pages = sampledRaw.map((page, index) =>
    withRebasedDom(page, `/samples/pages/${index}/dom`),
  );

  const trust404Raw = parts.find((part) => part.trust404 !== null)?.trust404 ?? null;
  const trust404 =
    trust404Raw === null ? null : withRebasedDom(trust404Raw, "/samples/trust404/dom");

  /* ---- resources ---- */
  const slots: Record<ResourceSlot, ResourceObservation<JsonValue> | null> = {
    robots: null,
    sitemap: null,
    llms: null,
    manifest: null,
    securityTxt: null,
  };
  for (const part of parts) {
    for (const entry of part.resources) slots[entry.slot] = entry.observation;
  }

  /* ---- samples ---- */
  const assets: AssetObservation[] = dedupeById(
    parts.flatMap((part) => [...part.assets]),
  ).sort((a, b) => compareStrings(a.url, b.url) || compareStrings(a.id, b.id));
  const links: LinkProbeObservation[] = dedupeById(
    parts.flatMap((part) => [...part.links]),
  ).sort((a, b) => compareStrings(a.targetUrl, b.targetUrl) || compareStrings(a.id, b.id));

  /* ---- sampling + errors ---- */
  const sampling: SamplingMetadata[] = dedupeById(
    parts.flatMap((part) => [...part.sampling]),
  ).sort((a, b) => compareStrings(a.id, b.id));
  const errors: CollectionError[] = dedupeById(
    parts.flatMap((part) => [...part.errors]),
  ).sort((a, b) => compareStrings(a.stepKey, b.stepKey) || compareStrings(a.id, b.id));

  /* ---- budgets ---- */
  let requestsUsed = 0;
  let decodedBytesUsed = 0;
  for (const part of parts) {
    requestsUsed += part.budgetUsed.requests;
    decodedBytesUsed += part.budgetUsed.decodedBytes;
  }

  /* ---- optional ---- */
  const psi = parts.find((part) => part.psi !== null)?.psi ?? null;
  const llm = parts.find((part) => part.llm !== null)?.llm ?? null;

  const capabilities: Record<Capability, CapabilityStatus> = deriveCapabilities(parts);

  return {
    schemaVersion: "scan-snapshot/1",
    job: {
      id: input.job.id,
      source: input.job.source,
      profile: input.job.profile,
      requestedUrl: input.job.requestedUrl,
      normalizedUrl,
      createdAt: input.job.createdAt,
      startedAt: input.job.startedAt,
    },
    ruleset: {
      id: input.ruleset.id,
      semver: input.ruleset.semver,
      hash: input.ruleset.hash,
    },
    build: {
      scannerBuildSha: input.scannerBuildSha,
      evidenceSchema: "scan-snapshot/1",
    },
    target: {
      asciiHostname,
      unicodeHostname,
      origin,
      finalUrl: targetPart?.finalUrl ?? null,
    },
    capabilities,
    budgets: {
      requestsLimit: 40,
      requestsUsed,
      decodedBytesLimit: 8388608,
      decodedBytesUsed,
    },
    sampling,
    network: { dns, tls },
    root,
    resources: {
      robots: slots.robots,
      sitemap: slots.sitemap,
      llms: slots.llms,
      manifest: slots.manifest,
      securityTxt: slots.securityTxt,
    },
    samples: { pages, assets, links, trust404 },
    optional: { psi, llm },
    errors,
  };
}

/** Stable content hash of an assembled snapshot. */
export function snapshotHash(snapshot: ScanSnapshot): string {
  return sha256Hex(canonicalJson(snapshot));
}

/* ------------------------------------------------------------- part limit */

/**
 * Bring a part under `PART_BYTES_LIMIT` by shedding the least valuable content
 * first, recording every reduction. Deterministic: the same oversized part
 * always sheds the same things in the same order.
 */
export function enforcePartLimit(part: SnapshotPart): SnapshotPart {
  if (byteLength(canonicalJson(part)) <= PART_BYTES_LIMIT) return part;

  const notes = [...part.notes];
  let current: SnapshotPart = part;

  // Stage 1: drop per-element anchor excerpts; keep structure and locators.
  notes.push("part exceeded 512 KiB: per-element anchor excerpts were removed where present");
  current = mapParts(current, (dom) => mapDomAnchors(dom, stripExcerpt));
  current = { ...current, notes: [...notes], partTruncated: true };
  if (byteLength(canonicalJson(current)) <= PART_BYTES_LIMIT) return current;

  // Stage 2: shrink the sitemap url list, which is the usual culprit.
  notes.push("part exceeded 512 KiB: the stored sitemap url list was truncated");
  current = {
    ...current,
    notes: [...notes],
    resources: current.resources.map((entry) =>
      entry.slot === "sitemap"
        ? { slot: entry.slot, observation: truncateSitemapUrls(entry.observation) }
        : entry,
    ),
  };
  if (byteLength(canonicalJson(current)) <= PART_BYTES_LIMIT) return current;

  // Stage 3: cap DOM collections.
  notes.push("part exceeded 512 KiB: dom collections were capped at 50 entries each");
  current = mapParts(current, (dom) => capDom(dom, 50));
  current = { ...current, notes: [...notes] };
  if (byteLength(canonicalJson(current)) <= PART_BYTES_LIMIT) return current;

  // Stage 4: drop sampled-page DOMs entirely; keep the root DOM.
  notes.push("part exceeded 512 KiB: sampled-page dom facts were dropped");
  current = {
    ...current,
    notes: [...notes],
    pages: current.pages.map((page) => ({ ...page, dom: null })),
  };
  return current;
}

function truncateSitemapUrls(
  observation: ResourceObservation<JsonValue>,
): ResourceObservation<JsonValue> {
  const parsed = observation.parsed;
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return observation;
  }
  const record = parsed as { readonly [key: string]: JsonValue };
  const urls = record["urls"];
  if (!Array.isArray(urls)) return observation;
  const next: Record<string, JsonValue> = {};
  for (const key of Object.keys(record).sort()) {
    const value = record[key];
    if (value !== undefined) next[key] = value;
  }
  next["urls"] = urls.slice(0, 200);
  next["urlsStored"] = Math.min(200, urls.length);
  next["truncated"] = true;
  return { ...observation, parsed: next };
}

function mapParts(
  part: SnapshotPart,
  fn: (dom: DomFacts) => DomFacts,
): SnapshotPart {
  return {
    ...part,
    root:
      part.root === null || part.root.dom === null
        ? part.root
        : { ...part.root, dom: fn(part.root.dom) },
    pages: part.pages.map((page) =>
      page.dom === null ? page : { ...page, dom: fn(page.dom) },
    ),
    trust404:
      part.trust404 === null || part.trust404.dom === null
        ? part.trust404
        : { ...part.trust404, dom: fn(part.trust404.dom) },
  };
}

/* ------------------------------------------------------------- dom mapping */

function withRebasedDom(page: PageObservation, prefix: string): PageObservation {
  if (page.dom === null) return page;
  return {
    ...page,
    dom: mapDomAnchors(page.dom, (a) => ({
      ...a,
      jsonPointer: `${prefix}${a.jsonPointer}`,
    })),
  };
}

function stripExcerpt(a: Anchor): Anchor {
  return { ...a, excerpt: null };
}

/**
 * Apply `fn` to every anchor in a DomFacts. Written out explicitly rather than
 * walked generically so the compiler proves no anchor is missed.
 */
export function mapDomAnchors(dom: DomFacts, fn: (a: Anchor) => Anchor): DomFacts {
  return {
    ...dom,
    htmlLang: { value: dom.htmlLang.value, anchor: fn(dom.htmlLang.anchor) },
    titles: dom.titles.map((t) => ({ value: t.value, anchor: fn(t.anchor) })),
    metas: dom.metas.map((m) => ({ ...m, anchor: fn(m.anchor) })),
    headings: dom.headings.map((h) => ({ ...h, anchor: fn(h.anchor) })),
    links: dom.links.map((l) => ({ ...l, anchor: fn(l.anchor) })),
    images: dom.images.map((i) => ({ ...i, anchor: fn(i.anchor) })),
    scripts: dom.scripts.map((s) => ({ ...s, anchor: fn(s.anchor) })),
    stylesheets: dom.stylesheets.map((s) => ({ ...s, anchor: fn(s.anchor) })),
    forms: dom.forms.map((form) => ({
      ...form,
      controls: form.controls.map((c) => ({ ...c, anchor: fn(c.anchor) })),
      anchor: fn(form.anchor),
    })),
    jsonLd: dom.jsonLd.map((j) => ({ ...j, anchor: fn(j.anchor) })),
  };
}

function capDom(dom: DomFacts, cap: number): DomFacts {
  const capped =
    dom.links.length > cap ||
    dom.images.length > cap ||
    dom.scripts.length > cap ||
    dom.forms.length > cap ||
    dom.jsonLd.length > cap;
  if (!capped) return dom;
  return {
    ...dom,
    metas: dom.metas.slice(0, cap),
    headings: dom.headings.slice(0, cap),
    links: dom.links.slice(0, cap),
    images: dom.images.slice(0, cap),
    scripts: dom.scripts.slice(0, cap),
    stylesheets: dom.stylesheets.slice(0, cap),
    forms: dom.forms.slice(0, cap),
    jsonLd: dom.jsonLd.map((entry) => ({ ...entry, parsed: null })).slice(0, cap),
    ids: dom.ids.slice(0, cap),
    text: {
      ...dom.text,
      excerpt: dom.text.excerpt === null ? null : makeExcerpt(dom.text.excerpt.text),
    },
    capsApplied: {
      links: true,
      images: true,
      scripts: true,
      forms: true,
      jsonLd: true,
    },
  };
}

/* ----------------------------------------------------------------- helpers */

function dedupeById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}
