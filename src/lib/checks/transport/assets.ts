// src/lib/checks/transport/assets.ts
// Catalog ASSET-001..007.
//
// Every check in this file speaks about a bounded sample and says so in its own
// words — "in the twelve files we sampled", never "your site". The evidence mode is
// SAMPLED and the sampling record travels with the result.
//
// ASSET-007 deserves its own note. Supabase anon keys, Firebase browser API keys
// and Stripe publishable keys are PUBLIC IDENTIFIERS. They are supposed to be in
// your page. Finding one is not a breach and we never write it up as one. The
// thing that actually protects that data is your Row Level Security policies or
// your Firebase rules, and those live on the provider's side where no external
// scanner can see them.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  AssetObservation,
  CheckDefinition,
  CheckResult,
  EvidenceItem,
  FixPlan,
  HttpObservation,
  JsonValue,
  SamplingMetadata,
  ScanSnapshot,
} from "@/contracts/scanner";
import {
  MAX_FINDINGS,
  assetChunks,
  htmlChunks,
  redactCredentials,
  scanForClientConfig,
  scanForPrivateCredentials,
} from "./signatures";
import {
  ASSET_REQUIREMENTS,
  HEAD_REQUIREMENTS,
  KIB,
  MIB,
  ambiguousGate,
  assetContext,
  describeSample,
  evidenceItem,
  failResult,
  fetchedAssets,
  findSampling,
  formatBytes,
  gatedResult,
  headerValues,
  htmlContext,
  listOffenders,
  looksImmutable,
  normText,
  observationAnchor,
  passResult,
  plural,
  pointerAnchor,
  sampledScope,
  samplingEvidence,
  unknownResult,
  unmetCapability,
} from "./shared";

const IMMUTABLE_MIN_MAX_AGE = 86_400; // one day
const ASSET_BUDGET_BYTES = 2 * MIB;
const LARGE_IMAGE_BYTES = 300 * KIB;
const VERY_LARGE_IMAGE_BYTES = 500 * KIB;

const RASTER_TYPES = ["image/png", "image/jpeg", "image/jpg", "image/gif", "image/bmp"];
const MODERN_TYPES = ["image/webp", "image/avif"];

/**
 * A URL is only ever shown after this. A credential in a query string must not be
 * republished by the check that is meant to catch it.
 */
function safeUrl(url: string): string {
  return redactCredentials(url);
}

function safeUrls(urls: readonly string[]): readonly string[] {
  return urls.map(safeUrl);
}

/** Anchor for one sampled asset, with the credential scrubbed from its locator. */
function safeAssetAnchor(asset: AssetObservation, index: number) {
  return observationAnchor(
    redactCredentials(asset.id),
    `/samples/assets/${index}`,
    safeUrl(asset.url),
  );
}

function headerOf(http: HttpObservation, name: string): string | null {
  const value = headerValues(http.headers, name)[0];
  return value === undefined ? null : value;
}

/** Best available byte count for one asset, or null when we genuinely do not know. */
function assetBytes(http: HttpObservation): number | null {
  const declared = headerOf(http, "content-length");
  if (declared !== null) {
    const parsed = Number.parseInt(declared, 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  if (http.decodedBytes > 0) return http.decodedBytes;
  if (http.wireBytes > 0) return http.wireBytes;
  return null;
}

function assetSummaryRow(asset: AssetObservation, http: HttpObservation): JsonValue {
  return {
    url: safeUrl(asset.url),
    kind: asset.kind,
    status: http.status,
    contentType: http.contentType,
    bytes: assetBytes(http),
  };
}

/* ------------------------------------------------------------------ *
 * ASSET-001 — performance.asset-reachability (critical)
 * ------------------------------------------------------------------ */

const REACHABILITY_FIX: FixPlan = {
  summary: "Fix or remove the references to files that are not there.",
  effort: "S",
  precheck: [
    "Open each URL in this report directly in a browser and confirm the failure yourself.",
    "For each one, find the tag in your page that references it and work out what it is meant to be: a stale path after a rename, a file that never made it into the deploy, or a third-party URL that has moved.",
    "Note the current reference before you change it.",
  ],
  apply: [
    "Where the file exists at a different path, correct the reference.",
    "Where the file no longer exists at all, delete the tag rather than leaving a broken reference in the markup.",
    "Where it is a third-party URL that has moved, take the current URL from the provider's documentation, or self-host the file so it stops moving.",
  ],
  verify: [
    "Load the page with the browser network panel open and confirm no request returns a 4xx or 5xx.",
    "Confirm the page still looks right after removing anything.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Restore the references you noted. These are markup changes and nothing is deleted from your project.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateAssetReachability(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "performance.asset-reachability",
    catalogId: "ASSET-001",
    pillar: "performance",
    severity: "critical",
    title: "The files the page asks for actually exist",
    whyItMatters:
      "A missing stylesheet takes your design with it and a missing script takes a feature with it, and both fail silently — the page still loads, it just looks or behaves wrong. This is the kind of breakage that appears after a rename and survives for months because nobody sees an error message.",
  } as const;

  const context = assetContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...shared,
        evidence: [],
        gatedSummary: "We did not fetch a sample of the files your page references.",
      },
      context.outcome,
    );
  }

  const { assets, sampling } = context.sample;
  const fetched = fetchedAssets(assets);
  const broken = fetched.filter(({ http }) => http.status >= 400);
  const unchecked = assets.filter((asset) => asset.http === null);
  const scope = sampledScope(sampling);

  const evidence: EvidenceItem[] = [
    samplingEvidence(snapshot, sampling),
    evidenceItem(
      "url",
      "Status of each file we sampled",
      {
        sampled: assets.length,
        fetched: fetched.length,
        weCouldNotCheck: unchecked.length,
        failing: broken.length,
        failures: broken
          .slice(0, 10)
          .map(({ asset, http }) => assetSummaryRow(asset, http)),
      },
      "Every sampled file returns a 2xx or 3xx status",
      broken[0] === undefined
        ? pointerAnchor(snapshot, "/samples/assets", "asset sample")
        : safeAssetAnchor(broken[0].asset, broken[0].index),
    ),
  ];

  if (fetched.length === 0) {
    return unknownResult(snapshot, {
      ...shared,
      summary: `We were not able to complete a request for any of the ${assets.length} ${plural(assets.length, "file")} we selected, so we cannot say whether they exist. That is a limit of our scan, not a finding about your site.`,
      evidence,
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "assets.sample",
          "none of the sampled asset requests completed, so we have no statuses to read",
        ),
      ]),
    });
  }

  if (broken.length > 0) {
    const urls = safeUrls(broken.map(({ asset }) => asset.url));
    return failResult(snapshot, {
      ...shared,
      summary: `${broken.length} of ${describeSample(sampling)} failed to load: ${listOffenders(urls)}. We saw each of those failures directly. This covers the sample only — a file we did not select could also be missing.`,
      confirmation: "CONFIRMED",
      fix: REACHABILITY_FIX,
      evidence,
      scope,
    });
  }

  const uncheckedNote =
    unchecked.length === 0
      ? ""
      : ` We could not complete a request for ${unchecked.length} further ${plural(unchecked.length, "file")}, so ${unchecked.length === 1 ? "it is" : "they are"} neither passing nor failing here.`;

  return passResult(snapshot, {
    ...shared,
    summary: `All ${fetched.length} of ${describeSample(sampling)} returned successfully.${uncheckedNote} This is a statement about the files we sampled, not about every file on your site.`,
    evidence,
    scope,
  });
}

/* ------------------------------------------------------------------ *
 * ASSET-002 — performance.asset-caching (warning)
 * ------------------------------------------------------------------ */

const CACHING_FIX: FixPlan = {
  summary:
    "Let browsers keep your build-hashed files for a year, so returning visitors download almost nothing.",
  effort: "S",
  precheck: [
    "Confirm the files named here really do have a content hash in their name — something like main.4f3a9c21.js. Only those may be cached for a year, because a change produces a new filename.",
    "Never apply a long cache to your HTML document or to a file whose name stays the same across deploys; you would be pinning old content into people's browsers.",
    "Note where cache headers are configured today: your host's headers file, a rules panel, or your framework's defaults.",
  ],
  apply: [
    "For paths containing build-hashed files, set Cache-Control: public, max-age=31536000, immutable.",
    "Leave the HTML document on a short cache or no-cache so new deploys are picked up immediately.",
    "Most frameworks already do this for their own build output — if these files come from a folder you added by hand, that is usually where the gap is.",
  ],
  verify: [
    "Load the page twice and confirm the second load serves those files from cache rather than the network.",
    "Deploy a change and confirm visitors see it immediately, which proves the HTML is not over-cached.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Remove the header rule. Anything already cached by a visitor expires on its own; nothing is broken by removing the rule.",
  ],
  artifactKinds: ["header_snippet", "fix_prompt"],
};

function evaluateAssetCaching(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "performance.asset-caching",
    catalogId: "ASSET-002",
    pillar: "performance",
    severity: "warning",
    title: "Build files are cached in visitors' browsers",
    whyItMatters:
      "A file whose name contains a build hash can never change without changing its name, so it is safe to keep forever. When it is not cached, every returning visitor and every page navigation re-downloads code they already have — which is felt on a phone and shows up on your bandwidth bill.",
  } as const;

  const context = assetContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...shared,
        evidence: [],
        gatedSummary: "We did not fetch a sample of the files your page references.",
      },
      context.outcome,
    );
  }

  const { assets, sampling } = context.sample;
  const scope = sampledScope(sampling);
  const fetched = fetchedAssets(assets).filter(({ http }) => http.status < 400);
  const hashed = fetched.filter(({ asset }) => looksImmutable(asset.url));

  const rows = hashed.map(({ asset, http }) => {
    const cacheControl = headerOf(http, "cache-control");
    const directives = normText(cacheControl);
    const maxAgeMatch = /max-age=(\d+)/u.exec(directives);
    const maxAge = maxAgeMatch === null ? null : Number.parseInt(maxAgeMatch[1] ?? "", 10);
    return {
      url: safeUrl(asset.url),
      cacheControl,
      maxAgeSeconds: maxAge !== null && Number.isFinite(maxAge) ? maxAge : null,
      immutable: directives.includes("immutable"),
      etag: headerOf(http, "etag") !== null,
      lastModified: headerOf(http, "last-modified") !== null,
    };
  });

  const weak = rows.filter(
    (row) => row.maxAgeSeconds === null || row.maxAgeSeconds < IMMUTABLE_MIN_MAX_AGE,
  );

  const evidence: EvidenceItem[] = [
    samplingEvidence(snapshot, sampling),
    evidenceItem(
      "header",
      "Cache-Control on the build-hashed files we sampled",
      {
        sampledFiles: assets.length,
        buildHashedFiles: hashed.length,
        withoutALongCache: weak.length,
        details: rows.slice(0, 10),
      },
      "public, max-age=31536000, immutable on build-hashed files",
      hashed[0] === undefined
        ? pointerAnchor(snapshot, "/samples/assets", "asset sample")
        : safeAssetAnchor(hashed[0].asset, hashed[0].index),
    ),
  ];

  if (fetched.length === 0) {
    return unknownResult(snapshot, {
      ...shared,
      summary:
        "None of the sampled requests completed, so we have no cache headers to read. That is a limit of our scan rather than a finding about your site.",
      evidence,
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "assets.sample",
          "no sampled asset request completed, so there were no cache headers to read",
        ),
      ]),
    });
  }

  if (hashed.length === 0) {
    return passResult(snapshot, {
      ...shared,
      summary: `None of ${describeSample(sampling)} has a build hash in its filename, so there is nothing here that is safe to cache for a year. We only make this recommendation for files whose name changes when their contents change — caching anything else that long would pin stale content into visitors' browsers.`,
      evidence,
      scope,
    });
  }

  if (weak.length > 0) {
    return failResult(snapshot, {
      ...shared,
      summary: `${weak.length} of the ${hashed.length} build-hashed ${plural(hashed.length, "file")} among ${describeSample(sampling)} ${weak.length === 1 ? "is" : "are"} served without a long cache (${listOffenders(weak.map((row) => row.url))}). Those filenames change whenever their contents change, so browsers could safely keep them for a year. We are generalising a caching policy from a sample, so check the rule rather than these specific files.`,
      confirmation: "INFERRED",
      fix: CACHING_FIX,
      evidence,
      scope,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `All ${hashed.length} build-hashed ${plural(hashed.length, "file")} among ${describeSample(sampling)} are served with a long cache lifetime, so returning visitors will not re-download them. We looked at the sample only.`,
    evidence,
    scope,
  });
}

/* ------------------------------------------------------------------ *
 * ASSET-003 — performance.asset-byte-budget (warning)
 * ------------------------------------------------------------------ */

const BUDGET_FIX: FixPlan = {
  summary: "Bring the weight of the code and media the page loads down.",
  effort: "L",
  precheck: [
    "Run your framework's bundle analyser, or open the browser network panel sorted by size, and identify the three largest files.",
    "For each one, work out whether the whole page needs it immediately: a charting library used on one screen, an icon set where you use six icons, a date library, an animation package.",
    "Note the current total so you can measure the change.",
  ],
  apply: [
    "Load the heaviest component only when it is needed, using your framework's dynamic import.",
    "Replace whole-library imports with the specific functions you use, so the bundler can drop the rest.",
    "Convert large images to WebP or AVIF and serve them at the size they are displayed.",
    "Do these one at a time and measure after each, so you know which one paid.",
  ],
  verify: [
    "Compare the network panel total before and after.",
    "Click through every page and feature to confirm nothing that was loaded eagerly is now missing.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Each change is independent: revert the specific import or image you changed. Nothing here is a one-way door.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateAssetBudget(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "performance.asset-byte-budget",
    catalogId: "ASSET-003",
    pillar: "performance",
    severity: "warning",
    title: "Weight of the files we sampled",
    whyItMatters:
      "Every kilobyte of JavaScript has to be downloaded, parsed and executed before the page becomes usable, and on a mid-range phone the parsing costs more than the download. This is the sampled weight, not your total page weight — but if the sample is already heavy, the total is heavier.",
  } as const;

  const context = assetContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...shared,
        evidence: [],
        gatedSummary: "We did not fetch a sample of the files your page references.",
      },
      context.outcome,
    );
  }

  const { assets, sampling } = context.sample;
  const scope = sampledScope(sampling);
  const fetched = fetchedAssets(assets).filter(({ http }) => http.status < 400);
  const sizes = fetched.map(({ asset, http }) => ({
    url: safeUrl(asset.url),
    kind: asset.kind,
    bytes: assetBytes(http),
  }));
  const unknownSizes = sizes.filter((entry) => entry.bytes === null);
  const known = sizes.filter(
    (entry): entry is { url: string; kind: AssetObservation["kind"]; bytes: number } =>
      entry.bytes !== null,
  );
  const total = known.reduce((sum, entry) => sum + entry.bytes, 0);
  const byKind = known.reduce<Record<string, number>>((acc, entry) => {
    acc[entry.kind] = (acc[entry.kind] ?? 0) + entry.bytes;
    return acc;
  }, {});
  const largest = [...known].sort((a, b) => b.bytes - a.bytes).slice(0, 5);

  const evidence: EvidenceItem[] = [
    samplingEvidence(snapshot, sampling),
    evidenceItem(
      "metric",
      "Bytes across the files we sampled",
      {
        filesWithAKnownSize: known.length,
        filesWithNoUsableSize: unknownSizes.length,
        totalBytes: total,
        bytesByKind: byKind,
        largest: largest.map((entry) => ({ url: entry.url, kind: entry.kind, bytes: entry.bytes })),
      },
      `Under ${formatBytes(ASSET_BUDGET_BYTES)} across the sampled files`,
      pointerAnchor(snapshot, "/samples/assets", "asset sample"),
    ),
  ];

  if (known.length === 0 || unknownSizes.length > 0) {
    return unknownResult(snapshot, {
      ...shared,
      summary: `${known.length === 0 ? "None" : `${unknownSizes.length} of ${sizes.length}`} of the files we sampled reported a size we can trust, so any total we gave you would be a guess. Missing or incorrect Content-Length headers are common when a host answers a HEAD request, and it is our measurement that is limited here, not your site.`,
      evidence,
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "assets.sample",
          "some sampled files reported no usable size, so a total would be misleading",
        ),
      ]),
    });
  }

  const scopeNote = `This is ${describeSample(sampling)} — it is not your total page weight. A full measurement needs a browser loading the page; the optional PageSpeed pass in this report gives you one when it is available.`;

  if (total > ASSET_BUDGET_BYTES) {
    return failResult(snapshot, {
      ...shared,
      summary: `The ${known.length} sampled ${plural(known.length, "file")} come to ${formatBytes(total)}, above the ${formatBytes(ASSET_BUDGET_BYTES)} we use as a marker. The largest is ${largest[0]?.url ?? "unknown"} at ${formatBytes(largest[0]?.bytes ?? 0)}. ${scopeNote}`,
      confirmation: "INFERRED",
      fix: BUDGET_FIX,
      evidence,
      scope,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The ${known.length} sampled ${plural(known.length, "file")} come to ${formatBytes(total)}, under the ${formatBytes(ASSET_BUDGET_BYTES)} we use as a marker. ${scopeNote}`,
    evidence,
    scope,
  });
}

/* ------------------------------------------------------------------ *
 * ASSET-004 — performance.image-weight (warning)
 * ------------------------------------------------------------------ */

const IMAGE_WEIGHT_FIX: FixPlan = {
  summary: "Re-export the heavy images at the size they are shown, in a modern format.",
  effort: "M",
  precheck: [
    "For each image named here, open the page and note how wide it actually appears — often a few hundred pixels for something exported at three thousand.",
    "Keep the original files somewhere. You are producing new derivatives, not editing the source.",
    "Check whether your framework or host already offers image optimisation you are not using: next/image, a Netlify or Vercel image endpoint, Cloudinary, or Webflow's and Framer's built-in responsive images.",
  ],
  apply: [
    "If your platform has built-in image optimisation, switch to it — it is less work than re-exporting by hand and handles the responsive sizes for you.",
    "Otherwise, export each image at roughly twice its displayed width and save it as WebP or AVIF.",
    "Replace the reference and keep the old file in place until you have confirmed the new one renders.",
  ],
  verify: [
    "Reload the page and confirm each image still looks sharp, including on a high-density phone screen.",
    "Check the network panel and confirm the file sizes have dropped.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Point the reference back at the original file, which you kept. Nothing was deleted.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateImageWeight(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "performance.image-weight",
    catalogId: "ASSET-004",
    pillar: "performance",
    severity: "warning",
    title: "Images are not far heavier than they need to be",
    whyItMatters:
      "A hero image exported straight out of a design tool is routinely ten times the size it needs to be, and it is usually the single largest thing a visitor downloads. On mobile data it is also the thing they wait for while looking at an empty rectangle.",
  } as const;

  const context = assetContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...shared,
        evidence: [],
        gatedSummary: "We did not fetch a sample of the files your page references.",
      },
      context.outcome,
    );
  }

  const { assets, sampling } = context.sample;
  const scope = sampledScope(sampling);
  const images = fetchedAssets(assets).filter(
    ({ asset, http }) => asset.kind === "image" && http.status < 400,
  );

  const rows = images.map(({ asset, http }) => {
    const type = normText(http.contentType);
    return {
      url: safeUrl(asset.url),
      contentType: http.contentType,
      bytes: assetBytes(http),
      modernFormat: MODERN_TYPES.some((modern) => type.startsWith(modern)),
      raster: RASTER_TYPES.some((raster) => type.startsWith(raster)),
    };
  });

  const measured = rows.filter(
    (row): row is (typeof rows)[number] & { bytes: number } => row.bytes !== null,
  );
  const large = measured.filter((row) => row.bytes > LARGE_IMAGE_BYTES);
  const veryLarge = measured.filter((row) => row.bytes > VERY_LARGE_IMAGE_BYTES);
  const legacyLarge = large.filter((row) => row.raster && !row.modernFormat);

  const evidence: EvidenceItem[] = [
    samplingEvidence(snapshot, sampling),
    evidenceItem(
      "metric",
      "Images among the files we sampled",
      {
        imagesSampled: images.length,
        imagesWithAKnownSize: measured.length,
        overThreshold: large.length,
        overThresholdBytes: LARGE_IMAGE_BYTES,
        inALegacyFormat: legacyLarge.length,
        details: measured
          .slice()
          .sort((a, b) => b.bytes - a.bytes)
          .slice(0, 5),
      },
      `Individual images under ${formatBytes(LARGE_IMAGE_BYTES)}, in WebP or AVIF where possible`,
      images[0] === undefined
        ? pointerAnchor(snapshot, "/samples/assets", "asset sample")
        : safeAssetAnchor(images[0].asset, images[0].index),
    ),
  ];

  if (images.length === 0) {
    return passResult(snapshot, {
      ...shared,
      summary: `${describeSample(sampling)} did not include any images we could measure, so there is nothing to weigh here. If your images load from a CDN we did not sample, or arrive with JavaScript, they are not covered by this result.`,
      evidence,
      scope,
    });
  }

  if (measured.length === 0) {
    return unknownResult(snapshot, {
      ...shared,
      summary:
        "We sampled some images but none of them reported a size we can trust, so we cannot tell you how heavy they are.",
      evidence,
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "assets.sample",
          "the sampled images reported no usable size, so their weight is unknown",
        ),
      ]),
    });
  }

  const limitation =
    "We can measure the file, not how large it is displayed, so we cannot say exactly how much is wasted — open the page and compare each image's file size with its on-screen size before re-exporting.";

  if (veryLarge.length > 0 || large.length >= 2) {
    const worst = [...large].sort((a, b) => b.bytes - a.bytes);
    return failResult(snapshot, {
      ...shared,
      summary: `${large.length} of the ${measured.length} ${plural(measured.length, "image")} in ${describeSample(sampling)} ${large.length === 1 ? "is" : "are"} over ${formatBytes(LARGE_IMAGE_BYTES)}, the largest being ${worst[0]?.url ?? ""} at ${formatBytes(worst[0]?.bytes ?? 0)}${legacyLarge.length > 0 ? `, and ${legacyLarge.length} of the heavy ones ${legacyLarge.length === 1 ? "is" : "are"} still PNG or JPEG rather than WebP or AVIF` : ""}. ${limitation}`,
      confirmation: "INFERRED",
      fix: IMAGE_WEIGHT_FIX,
      evidence,
      scope,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The ${measured.length} ${plural(measured.length, "image")} we measured in ${describeSample(sampling)} are all reasonably sized${large.length === 1 ? ", with one just over our threshold" : ""}. ${limitation}`,
    evidence,
    scope,
  });
}

/* ------------------------------------------------------------------ *
 * ASSET-005 — security.source-maps (warning)
 * ------------------------------------------------------------------ */

const SOURCE_MAP_FIX: FixPlan = {
  summary:
    "Decide deliberately whether your original source should be downloadable, and stop publishing maps if it should not.",
  effort: "S",
  precheck: [
    "Download one of the map files and open it. If it contains nothing but your own front-end components, publishing it is a choice, not a problem — plenty of good teams do it on purpose so browser errors are readable.",
    "What actually matters is whether the source it exposes contains anything you would not paste into a public repository: an internal API path, a comment describing an unreleased feature, or a hard-coded value that should have been an environment variable.",
    "Check your build configuration for where source maps are enabled.",
  ],
  apply: [
    "If you want the debugging benefit without the publication, upload the maps to your error tracker (Sentry, Rollbar, Bugsnag all accept them) and stop deploying them alongside your bundle.",
    "In Next.js that means leaving productionBrowserSourceMaps off; in Vite, set build.sourcemap to false or 'hidden'.",
    "If you decide to keep publishing them, note it as an accepted decision rather than leaving it as an open finding.",
  ],
  verify: [
    "Deploy and request one of the .map URLs; it should now return a 404.",
    "Confirm your error tracker still shows readable stack traces if you moved the maps there.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Turn the build setting back on and redeploy. Source maps are build output, so nothing in your source changes either way.",
  ],
  artifactKinds: ["fix_prompt", "config_snippet"],
};

function evaluateSourceMaps(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.source-maps",
    catalogId: "ASSET-005",
    pillar: "security",
    severity: "warning",
    title: "Whether your original source code is downloadable",
    whyItMatters:
      "A source map lets anyone reconstruct your original, un-minified front-end code from your published bundle. That is not a vulnerability — front-end code is delivered to the browser anyway, and many teams publish maps deliberately so error reports are readable. It matters only because it turns skim-reading your code into something anyone can do, so it is worth knowing you are doing it.",
  } as const;

  const context = assetContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...shared,
        evidence: [],
        gatedSummary: "We did not fetch a sample of the files your page references.",
      },
      context.outcome,
    );
  }

  const { assets, sampling } = context.sample;
  const scope = sampledScope(sampling);
  const fetched = fetchedAssets(assets);

  const reachableMaps = fetched.filter(
    ({ asset, http }) => normText(asset.url).includes(".map") && http.status < 400,
  );
  const missingMaps = fetched.filter(
    ({ asset, http }) => normText(asset.url).includes(".map") && http.status >= 400,
  );
  const declaredBy = fetched.filter(
    ({ http }) =>
      headerOf(http, "sourcemap") !== null || headerOf(http, "x-sourcemap") !== null,
  );

  const evidence: EvidenceItem[] = [
    samplingEvidence(snapshot, sampling),
    evidenceItem(
      "url",
      "Source maps among the files we sampled",
      {
        reachableMaps: safeUrls(reachableMaps.map(({ asset }) => asset.url)),
        mapsThatReturnedAnError: missingMaps.length,
        filesDeclaringAMapByHeader: safeUrls(declaredBy.map(({ asset }) => asset.url)),
      },
      "A deliberate decision either way",
      reachableMaps[0] === undefined
        ? pointerAnchor(snapshot, "/samples/assets", "asset sample")
        : safeAssetAnchor(reachableMaps[0].asset, reachableMaps[0].index),
    ),
  ];

  if (reachableMaps.length > 0) {
    return failResult(snapshot, {
      ...shared,
      summary: `${reachableMaps.length} source ${plural(reachableMaps.length, "map")} in ${describeSample(sampling)} ${reachableMaps.length === 1 ? "is" : "are"} publicly downloadable (${listOffenders(safeUrls(reachableMaps.map(({ asset }) => asset.url)))}). Anyone can use ${reachableMaps.length === 1 ? "it" : "them"} to read your original front-end source. This is a disclosure decision rather than a vulnerability — if it was deliberate, mark it accepted and move on. We looked only at the sample, so there may be others.`,
      confirmation: "CONFIRMED",
      fix: SOURCE_MAP_FIX,
      evidence,
      scope,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `We found no downloadable source maps among ${describeSample(sampling)}${missingMaps.length > 0 ? `, and ${missingMaps.length} referenced ${plural(missingMaps.length, "map")} returned an error, which is the expected result when maps are kept out of the deploy` : ""}. This covers the sample only.`,
    evidence,
    scope,
  });
}

/* ------------------------------------------------------------------ *
 * ASSET-006 — security.bundled-credential-signatures (critical)
 * ------------------------------------------------------------------ */

const BUNDLED_SECRET_FIX: FixPlan = {
  summary:
    "Rotate the credential at the provider, then move it behind a server-side call so it never reaches a browser again.",
  effort: "M",
  precheck: [
    "Confirm the match is real. Open the location named in the evidence and compare the value with your provider's dashboard. Placeholders in examples look identical from outside.",
    "If it is real, assume it is already copied — anything served to a browser has been read by crawlers and archives.",
    "Find everywhere the value is used so the rotation does not take a working feature down with it.",
  ],
  apply: [
    "Rotate the credential at the provider first. That is the step that protects you; removing it from the bundle does nothing on its own.",
    "Store the replacement in a server-side environment variable. In Next.js the NEXT_PUBLIC_ prefix compiles a value into the browser bundle deliberately — a private key must never carry it.",
    "Move the call that uses the credential into an API route, a server action or an edge function, so the browser asks your server instead of holding the key.",
    "Deploy, then review the provider's logs for use of the old value.",
  ],
  verify: [
    "Reload the page and search the bundle for the value; it should be gone.",
    "Confirm the feature that used it still works with the new credential.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "There is no rollback for the rotation and there should not be — the old value must stay dead. If the feature breaks, fix the server-side wiring rather than restoring the key to the bundle.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateBundledCredentials(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.bundled-credential-signatures",
    catalogId: "ASSET-006",
    pillar: "security",
    severity: "critical",
    title: "No private credentials in the files the page downloads",
    whyItMatters:
      "A server-side key that ends up in a JavaScript bundle is readable by every visitor, and it normally carries the authority to spend money or read your database. We look only for signatures that could not be anything except a private credential — the public keys that are designed to ship in the browser are inventoried separately and are not a problem.",
  } as const;

  const context = assetContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...shared,
        evidence: [],
        gatedSummary: "We did not fetch a sample of the files your page references.",
      },
      context.outcome,
    );
  }

  const { assets, sampling } = context.sample;
  const scope = sampledScope(sampling);
  const findings = scanForPrivateCredentials(assetChunks(snapshot));

  if (findings.length > 0) {
    const shown = findings.slice(0, MAX_FINDINGS);
    const evidence: EvidenceItem[] = [samplingEvidence(snapshot, sampling)];
    for (const finding of shown) {
      evidence.push(
        evidenceItem(
          "text",
          `Possible ${finding.label}`,
          { signature: finding.signatureId, where: finding.where, value: finding.redacted },
          "No private credential visible to a browser",
          finding.anchor,
        ),
      );
    }
    const labels = [...new Set(findings.map((finding) => finding.label))];
    return failResult(snapshot, {
      ...shared,
      summary: `We matched ${findings.length} ${plural(findings.length, "value")} in the addresses and headers of ${describeSample(sampling)} against signatures that only private credentials use (${labels.join(", ")}). We have redacted ${findings.length === 1 ? "it" : "them"} — this report keeps a prefix and a fingerprint, never the value. Confirm the match is a real key rather than a placeholder, then rotate it.`,
      confirmation: "CONFIRMED",
      fix: BUNDLED_SECRET_FIX,
      evidence,
      scope,
    });
  }

  const evidence: EvidenceItem[] = [
    samplingEvidence(snapshot, sampling),
    evidenceItem(
      "collection_error",
      "What we were able to inspect",
      {
        filesSampled: assets.length,
        weInspected: "the address and the response headers of each sampled file",
        weDidNotInspect: "the contents of the JavaScript bundles themselves",
        matches: 0,
      },
      "The contents of each sampled script, which our snapshot does not carry",
      pointerAnchor(snapshot, "/samples/assets", "asset sample"),
    ),
  ];

  return unknownResult(snapshot, {
    ...shared,
    summary: `We found no private-credential signature in the addresses or response headers of ${describeSample(sampling)} — but we do not hold the contents of those bundles, so we cannot tell you there is nothing inside them. Saying "no secrets found" on evidence we never collected would be dishonest, so this is recorded as unknown. To answer it properly, search your own build output for the provider prefixes before each release.`,
    evidence,
    gate: ambiguousGate([
      unmetCapability(
        snapshot,
        "assets.sample",
        "we hold each sampled file's address and headers but not its contents, so bundle interiors were never searched",
      ),
    ]),
  });
}

/* ------------------------------------------------------------------ *
 * ASSET-007 — security.client-config-inventory (info, weight 0)
 * ------------------------------------------------------------------ */

function evaluateClientConfig(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "security.client-config-inventory",
    catalogId: "ASSET-007",
    pillar: "security",
    severity: "info",
    title: "Browser-side service configuration we could see",
    whyItMatters:
      "Supabase anon keys, Firebase browser API keys and Stripe publishable keys are public identifiers. They are designed to be in your page, every visitor's browser receives them, and finding one is not a leak. This is an inventory so you know what your front end is wired to. What actually protects that data is your Row Level Security policies or your Firebase rules — and those live on the provider's side, where nothing scanning you from outside can see them.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not read the markup of your page." },
      context.outcome,
    );
  }

  const { dom } = context;
  const sampling: SamplingMetadata | null = findSampling(snapshot, "asset");
  const chunks = [...htmlChunks(snapshot, dom), ...assetChunks(snapshot)];
  const findings = scanForClientConfig(chunks);
  const scope = sampling === null ? undefined : sampledScope(sampling);

  const grouped = new Map<string, { label: string; meaning: string; count: number }>();
  for (const finding of findings) {
    const existing = grouped.get(finding.signatureId);
    if (existing === undefined) {
      grouped.set(finding.signatureId, {
        label: finding.label,
        meaning: finding.meaning,
        count: 1,
      });
    } else {
      existing.count += 1;
    }
  }

  const evidence: EvidenceItem[] = [];
  if (sampling !== null) evidence.push(samplingEvidence(snapshot, sampling));
  evidence.push(
    evidenceItem(
      "text",
      "Public client configuration found",
      {
        distinctKinds: grouped.size,
        inventory: [...grouped.entries()].map(([id, entry]) => ({
          signature: id,
          label: entry.label,
          occurrences: entry.count,
          isPublicByDesign: true,
          meaning: entry.meaning,
        })),
        weCouldNotCheck:
          "whether Row Level Security or Firebase rules are configured — that is only visible from inside your provider account",
      },
      "An inventory. None of these values is a secret and none of them is scored.",
      pointerAnchor(snapshot, "/root/dom", "client configuration"),
    ),
  );

  const base = {
    ...shared,
    evidence,
    ...(scope === undefined ? {} : { scope }),
  };

  if (findings.length === 0) {
    return passResult(snapshot, {
      ...base,
      summary:
        "We did not find any Supabase, Firebase, Stripe or PostHog client configuration in the markup and file addresses we read. That may simply mean your front end loads it in a way we cannot see. Nothing here is scored either way.",
    });
  }

  const labels = [...grouped.values()].map((entry) => entry.label);
  const supabase = [...grouped.keys()].some((id) => id.startsWith("supabase."));
  const firebase = [...grouped.keys()].some((id) => id.startsWith("firebase."));

  const followUp =
    supabase || firebase
      ? ` The thing worth checking is on the other side: ${supabase ? "open your Supabase dashboard and confirm Row Level Security is enabled on every table with a policy that matches what the anon role should be allowed to do" : ""}${supabase && firebase ? ", and " : ""}${firebase ? "open your Firebase console and confirm your Firestore and Storage rules are not left in test mode" : ""}. We cannot see either of those from outside, so we are not scoring them — but they are what actually decides whether your data is safe.`
      : "";

  return passResult(snapshot, {
    ...base,
    summary: `Your front end carries ${grouped.size} ${plural(grouped.size, "kind")} of public client configuration: ${labels.join(", ")}. These are public identifiers, not secrets — they are meant to be in the page and every visitor already has them, so their presence is not a finding.${followUp}`,
  });
}

/* ------------------------------------------------------------------ *
 * Definitions
 * ------------------------------------------------------------------ */

export const assetChecks: readonly CheckDefinition[] = [
  {
    id: "performance.asset-reachability",
    version: 1,
    pillar: "performance",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: ASSET_REQUIREMENTS,
    evaluate: evaluateAssetReachability,
  },
  {
    id: "performance.asset-caching",
    version: 1,
    pillar: "performance",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ASSET_REQUIREMENTS,
    evaluate: evaluateAssetCaching,
  },
  {
    id: "performance.asset-byte-budget",
    version: 1,
    pillar: "performance",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ASSET_REQUIREMENTS,
    evaluate: evaluateAssetBudget,
  },
  {
    id: "performance.image-weight",
    version: 1,
    pillar: "performance",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ASSET_REQUIREMENTS,
    evaluate: evaluateImageWeight,
  },
  {
    id: "security.source-maps",
    version: 1,
    pillar: "security",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ASSET_REQUIREMENTS,
    evaluate: evaluateSourceMaps,
  },
  {
    id: "security.bundled-credential-signatures",
    version: 1,
    pillar: "security",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: ASSET_REQUIREMENTS,
    evaluate: evaluateBundledCredentials,
  },
  {
    id: "security.client-config-inventory",
    version: 1,
    pillar: "security",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateClientConfig,
  },
];
