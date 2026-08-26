// src/lib/checks/transport/perf.ts
// Catalog PERF-001..005.
//
// Everything here is measured from one request made by our scanner, or read out
// of the markup we were served. None of it is field performance. We never say
// "your site is slow for your visitors" — we say what we measured, from where,
// and once.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CheckDefinition,
  CheckResult,
  DomFacts,
  EvidenceItem,
  FixPlan,
  JsonValue,
  ScanSnapshot,
} from "@/contracts/scanner";
import { redactCredentials } from "./signatures";
import {
  BODY_REQUIREMENTS,
  KIB,
  ROOT_HTTP_REQUIREMENTS,
  ambiguousGate,
  evidenceItem,
  failResult,
  formatBytes,
  gatedResult,
  hostOf,
  htmlContext,
  httpContext,
  listOffenders,
  normText,
  passResult,
  plural,
  pointerAnchor,
  unknownResult,
  unmetCapability,
} from "./shared";

const TTFB_LIMIT_MS = 800;
const ROOT_HTML_LIMIT_BYTES = 500 * KIB;

/** Read an attribute out of a captured element excerpt, when the parser kept one. */
function attributeFromExcerpt(markup: string | null, attribute: string): string | null {
  if (markup === null) return null;
  const pattern = new RegExp(`\\b${attribute}\\s*=\\s*("([^"]*)"|'([^']*)')`, "iu");
  const match = pattern.exec(markup);
  if (match === null) return null;
  return match[2] ?? match[3] ?? null;
}

function hasBareAttribute(markup: string | null, attribute: string): boolean {
  if (markup === null) return false;
  return new RegExp(`\\b${attribute}\\b`, "iu").test(markup);
}

/* ------------------------------------------------------------------ *
 * PERF-001 — performance.scanner-ttfb (warning)
 * ------------------------------------------------------------------ */

const TTFB_FIX: FixPlan = {
  summary:
    "Make the home page's first byte arrive faster by serving it from cache or from a location closer to your visitors.",
  effort: "M",
  precheck: [
    "Measure the page three times in a row from the same place and write down each number. A single slow reading is often a cold start, not a slow site.",
    "Check whether the home page is rendered on every request or served as a pre-built file — in Next.js that is the difference between a dynamic route and a static or revalidated one.",
    "Note whether the page queries a database or an external API before rendering, and where that service is hosted relative to your site.",
  ],
  apply: [
    "If the home page's content does not change per visitor, make it static or add a revalidation window so it is served from cache instead of rebuilt each time.",
    "If it must be dynamic, move the slowest call off the critical path: cache its result, or render the page without it and load it after first paint.",
    "If your database and your site are in different regions, move one of them; cross-continent round trips are usually the largest single number here.",
  ],
  verify: [
    "Measure the page three more times and compare against the numbers you wrote down.",
    "Check the response headers for a cache hit from your host or CDN on the second request.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Revert the caching or rendering-mode change — it is one setting per route, and the page returns to its previous behaviour immediately.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateTtfb(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "performance.scanner-ttfb",
    catalogId: "PERF-001",
    pillar: "performance",
    severity: "warning",
    title: "How long the server took to send the first byte",
    whyItMatters:
      "Nothing at all appears on screen until the first byte arrives, so this number sits underneath every other speed measurement. A slow first byte is usually a rendering or database decision rather than a design problem, which makes it one of the cheaper things to improve.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We have no timing for a request to your home page." },
      context.outcome,
    );
  }

  const { http } = context;
  const ttfb = http.timingMs.ttfb;

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "metric",
      "Timings for our single request",
      {
        ttfbMs: ttfb,
        dnsMs: http.timingMs.dns,
        connectMs: http.timingMs.connect,
        tlsMs: http.timingMs.tls,
        totalMs: http.timingMs.total,
        remoteAddress: http.remoteAddress,
        redirectHops: http.redirects.length,
      },
      `Time to first byte under ${TTFB_LIMIT_MS} ms`,
      pointerAnchor(snapshot, "/root/http/timingMs", http.finalUrl),
    ),
  ];

  if (ttfb === null) {
    return unknownResult(snapshot, {
      ...shared,
      summary:
        "We completed the request but did not get a usable time-to-first-byte reading for it, so we have nothing to report here. That is a gap in our measurement, not a finding about your site.",
      evidence,
      gate: ambiguousGate([
        unmetCapability(snapshot, "http.root", "the request completed without a first-byte timing"),
      ]),
    });
  }

  const preamble = `We measured ${Math.round(ttfb)} ms to first byte, once, from our scanner's region`;
  const caveat =
    "This is one reading from one place, so it is a signal rather than a measurement of what your visitors experience — and it includes the time spent on the redirect hops above.";

  if (ttfb > TTFB_LIMIT_MS) {
    return failResult(snapshot, {
      ...shared,
      summary: `${preamble}, which is above the ${TTFB_LIMIT_MS} ms mark we use. ${caveat} Take a second reading before acting: a cold start on a serverless host can produce this number once and never again.`,
      confirmation: "INFERRED",
      fix: TTFB_FIX,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `${preamble}, comfortably under the ${TTFB_LIMIT_MS} ms mark we use. ${caveat}`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * PERF-002 — performance.root-html-bytes (warning)
 * ------------------------------------------------------------------ */

const ROOT_BYTES_FIX: FixPlan = {
  summary:
    "Shrink the HTML document itself — the file the browser must download before it can start on anything else.",
  effort: "M",
  precheck: [
    "Save the page source to a file and look at what is largest: inlined data, a very long list of pre-rendered items, base64 images inside the markup, or an inlined stylesheet.",
    "Confirm the response is compressed: look for a Content-Encoding header of gzip, br or zstd. Turning that on is usually the single biggest win.",
    "Note the current size so you can compare.",
  ],
  apply: [
    "Turn on compression at your host if it is not already on — most hosts do this with one setting.",
    "Move base64-encoded images out of the HTML into real image files the browser can cache and load in parallel.",
    "If the page pre-renders a long list, render the first screenful and load the rest when the visitor scrolls.",
  ],
  verify: [
    "Reload the page and check that the document transfer size has dropped and the page still looks identical.",
    "Re-run the Preflight scan and compare against the number in this report.",
  ],
  rollback: [
    "Each of these steps is independent and reversible: turn compression back off, or restore the inlined content. No data is lost either way.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateRootBytes(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "performance.root-html-bytes",
    catalogId: "PERF-002",
    pillar: "performance",
    severity: "warning",
    title: "Size of the HTML document itself",
    whyItMatters:
      "The HTML document is the first thing a browser downloads and it blocks everything after it. This is not your total page weight — images, scripts and fonts are counted separately — but it is the part that is on the critical path before anything can be drawn.",
  } as const;

  const context = httpContext(snapshot);
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We never received a home page body to measure." },
      context.outcome,
    );
  }

  const { http } = context;
  const compressed =
    http.contentEncoding !== null && normText(http.contentEncoding).length > 0 &&
    normText(http.contentEncoding) !== "identity";

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "metric",
      "Bytes of the root HTML document",
      {
        decodedBytes: http.decodedBytes,
        wireBytes: http.wireBytes,
        contentEncoding: http.contentEncoding,
        truncatedByOurLimit: http.truncated,
      },
      `Under ${formatBytes(ROOT_HTML_LIMIT_BYTES)} of decoded HTML, compressed on the wire`,
      pointerAnchor(snapshot, "/root/http/decodedBytes", http.finalUrl),
    ),
  ];

  const scopeNote =
    "This is the HTML document on its own. It is not your total page weight — the images, scripts, stylesheets and fonts the page then loads are measured separately, and only from a sample.";

  if (http.decodedBytes > ROOT_HTML_LIMIT_BYTES) {
    return failResult(snapshot, {
      ...shared,
      summary: `The HTML document is ${formatBytes(http.decodedBytes)} once decoded${http.truncated ? " (and we stopped reading at our own limit, so the real figure is at least this)" : ""}, above the ${formatBytes(ROOT_HTML_LIMIT_BYTES)} mark we use. It travelled as ${formatBytes(http.wireBytes)} on the wire${compressed ? ` using ${http.contentEncoding} compression` : ", with no compression applied"}. ${scopeNote}`,
      confirmation: "CONFIRMED",
      fix: ROOT_BYTES_FIX,
      evidence,
    });
  }

  if (http.truncated) {
    return unknownResult(snapshot, {
      ...shared,
      summary: `We stopped reading the HTML document at our own size limit, so we cannot tell you how large it actually is. ${scopeNote}`,
      evidence,
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "http.root",
          "we stopped reading the response at our size limit, so the byte count is a floor and not a total",
        ),
      ]),
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The HTML document is ${formatBytes(http.decodedBytes)} decoded and ${formatBytes(http.wireBytes)} on the wire${compressed ? ` using ${http.contentEncoding} compression` : ", with no compression applied — turning compression on at your host would usually cut this by two thirds"}. ${scopeNote}`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * PERF-003 — performance.blocking-markup (warning)
 * ------------------------------------------------------------------ */

const MAX_BLOCKING_SCRIPTS = 2;
const MAX_STYLESHEETS = 4;

const BLOCKING_FIX: FixPlan = {
  summary:
    "Let the page start drawing before every script has downloaded, by marking scripts as deferred.",
  effort: "S",
  precheck: [
    "List the script tags this report names and work out what each one is for: your app itself, analytics, a chat widget, a cookie banner.",
    "Note that your app's own entry script is usually loaded by your framework and already deferred — the ones worth changing are usually the third-party tags someone pasted in.",
    "Save a copy of the file containing the tags before you edit it.",
  ],
  apply: [
    "Add the defer attribute to each third-party script tag that does not need to run before the page draws. Analytics, chat and pixel tags are almost always in that group.",
    "Use async instead of defer only for tags that are genuinely independent of your page's own code.",
    "Change one tag at a time so you can tell which change caused any difference.",
  ],
  verify: [
    "Load the page and confirm it still looks and behaves identically, including any widget you changed.",
    "Check that analytics still record a page view.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Remove the defer or async attribute you added. This is a one-word change per tag and reverses instantly.",
  ],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

function evaluateBlockingMarkup(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "performance.blocking-markup",
    catalogId: "PERF-003",
    pillar: "performance",
    severity: "warning",
    title: "Scripts and stylesheets that hold up the first paint",
    whyItMatters:
      "A plain script tag makes the browser stop building the page until that file has downloaded and run. On a fast laptop this is invisible; on a mid-range phone it is the difference between a page appearing and a visitor waiting at a blank screen.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      {
        ...shared,
        evidence: [],
        gatedSummary: "We could not read the script and stylesheet tags on your page.",
      },
      context.outcome,
    );
  }

  const { dom } = context;
  const blocking = dom.scripts.filter(
    (script) =>
      script.src !== null &&
      !script.async &&
      !script.defer &&
      normText(script.type) !== "module" &&
      normText(script.type) !== "application/json" &&
      normText(script.type) !== "application/ld+json",
  );
  const blockingSources = blocking.map((script) => redactCredentials(script.src ?? ""));
  const renderStylesheets = dom.stylesheets.filter((sheet) => {
    const media = normText(sheet.media);
    return media.length === 0 || media === "all" || media === "screen";
  });

  const observed: JsonValue = {
    scriptTagsTotal: dom.scripts.length,
    externalScriptsWithoutAsyncOrDefer: blocking.length,
    blockingScriptSources: blockingSources.slice(0, 8),
    stylesheetLinks: dom.stylesheets.length,
    stylesheetsThatApplyToScreen: renderStylesheets.length,
  };

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "element",
      "Scripts and stylesheets in the served markup",
      observed,
      `At most ${MAX_BLOCKING_SCRIPTS} external scripts without async or defer, and at most ${MAX_STYLESHEETS} render-applying stylesheets`,
      blocking[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/scripts", "script"),
    ),
  ];

  const limitation =
    "We are reading tags, not watching a browser: we cannot see whether these tags sit in the head or the body, and we cannot prove any of them actually delayed a paint. Confirm with a browser profile before doing surgery.";

  if (blocking.length > MAX_BLOCKING_SCRIPTS || renderStylesheets.length > MAX_STYLESHEETS) {
    const parts: string[] = [];
    if (blocking.length > MAX_BLOCKING_SCRIPTS) {
      parts.push(
        `${blocking.length} external ${plural(blocking.length, "script")} carry neither async nor defer (${listOffenders(blockingSources)})`,
      );
    }
    if (renderStylesheets.length > MAX_STYLESHEETS) {
      parts.push(`${renderStylesheets.length} separate stylesheets apply to the screen`);
    }
    return failResult(snapshot, {
      ...shared,
      summary: `In the HTML we were served, ${parts.join(", and ")}. Each of those is downloaded and processed before the browser can finish drawing. ${limitation}`,
      confirmation: "INFERRED",
      fix: BLOCKING_FIX,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The markup loads ${dom.scripts.length} script ${plural(dom.scripts.length, "tag")}, of which ${blocking.length} would block drawing, and ${renderStylesheets.length} ${plural(renderStylesheets.length, "stylesheet")} that apply to the screen. That is a reasonable shape for a marketing page. ${limitation}`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * PERF-004 — performance.image-markup (warning)
 * ------------------------------------------------------------------ */

const RASTER_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".bmp"];
const MODERN_EXTENSIONS = [".webp", ".avif"];

const IMAGE_MARKUP_FIX: FixPlan = {
  summary:
    "Give every image a width and a height in the markup, and let images below the first screen load lazily.",
  effort: "S",
  precheck: [
    "Open each image file this report names and note its real pixel dimensions.",
    "Decide which images are visible without scrolling — those must NOT be lazy-loaded, or your main image will arrive later than it does today.",
    "If you use a framework image component (next/image, an Astro or Nuxt image, a Webflow or Framer image block), set the dimensions there rather than editing raw HTML.",
  ],
  apply: [
    'Add width and height attributes matching the file\'s real pixel size to each img tag. The browser uses them to reserve space, so the page stops jumping as images arrive.',
    'Add loading="lazy" to images that appear below the first screen. Leave the ones at the top of the page alone.',
    "Where the same image is offered at several sizes, add a srcset so phones download the small version.",
  ],
  verify: [
    "Reload the page and watch it draw — text should no longer jump downwards as images appear.",
    "Confirm the image at the top of the page still appears immediately.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Remove the attributes you added. They are additive markup attributes and removing them restores the previous behaviour exactly.",
  ],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

interface ImageProblemCounts {
  readonly missingDimensions: readonly string[];
  readonly missingLazy: readonly string[];
  readonly legacyWithoutSrcset: readonly string[];
}

function inspectImages(dom: DomFacts): ImageProblemCounts {
  const missingDimensions: string[] = [];
  const missingLazy: string[] = [];
  const legacyWithoutSrcset: string[] = [];

  dom.images.forEach((image, index) => {
    const src = redactCredentials(image.src ?? "(no src attribute)");
    const lower = normText(image.src);
    const isDataUri = lower.startsWith("data:");
    const isSvg = lower.includes(".svg");
    const markup = image.anchor.excerpt?.text ?? null;
    const srcset = attributeFromExcerpt(markup, "srcset");

    if (!isDataUri && (image.width === null || image.height === null)) {
      missingDimensions.push(src);
    }
    if (index >= 2 && normText(image.loading) !== "lazy" && !isDataUri) {
      missingLazy.push(src);
    }
    if (
      !isSvg &&
      !isDataUri &&
      RASTER_EXTENSIONS.some((extension) => lower.includes(extension)) &&
      !MODERN_EXTENSIONS.some((extension) => lower.includes(extension)) &&
      (srcset === null || srcset.trim().length === 0)
    ) {
      legacyWithoutSrcset.push(src);
    }
  });

  return { missingDimensions, missingLazy, legacyWithoutSrcset };
}

function evaluateImageMarkup(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "performance.image-markup",
    catalogId: "PERF-004",
    pillar: "performance",
    severity: "warning",
    title: "Images declare their size and load in the right order",
    whyItMatters:
      "An image with no declared width and height makes the page jump as it loads, which is the single most irritating thing a visitor experiences on a phone and is measured directly by Google as layout shift. Images below the fold that load eagerly compete for bandwidth with the one image the visitor is actually looking at.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: true });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not read the image tags on your page." },
      context.outcome,
    );
  }

  const { dom } = context;

  if (dom.images.length === 0) {
    return passResult(snapshot, {
      ...shared,
      summary:
        "The served HTML contains no image tags, so there is nothing here to size or defer. If your images are added by JavaScript after the page loads, we cannot see them and this result does not cover them.",
      evidence: [
        evidenceItem(
          "element",
          "Image tags in the served markup",
          { images: 0 },
          "Every image carries a width, a height and a sensible loading attribute",
          pointerAnchor(snapshot, "/root/dom/images", "img"),
        ),
      ],
    });
  }

  const problems = inspectImages(dom);
  const observed: JsonValue = {
    imagesInMarkup: dom.images.length,
    missingWidthOrHeight: problems.missingDimensions.length,
    belowFoldWithoutLazyLoading: problems.missingLazy.length,
    legacyRasterWithoutSrcset: problems.legacyWithoutSrcset.length,
    examples: {
      missingWidthOrHeight: problems.missingDimensions.slice(0, 5),
      belowFoldWithoutLazyLoading: problems.missingLazy.slice(0, 5),
      legacyRasterWithoutSrcset: problems.legacyWithoutSrcset.slice(0, 5),
    },
    imageListTruncatedByParser: dom.capsApplied.images,
  };

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "element",
      "Image tags in the served markup",
      observed,
      "Every image carries a width and a height; images below the first screen use loading=lazy",
      dom.images[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/images", "img"),
    ),
  ];

  const limitation =
    "We are reading markup, not rendering the page, so we cannot know how large each image is displayed or which ones are genuinely above the fold — treat the below-the-fold grouping as our best guess from source order.";

  const failing =
    problems.missingDimensions.length >= 2 ||
    problems.missingLazy.length >= 3 ||
    problems.legacyWithoutSrcset.length >= 3;

  if (failing) {
    const parts: string[] = [];
    if (problems.missingDimensions.length > 0) {
      parts.push(
        `${problems.missingDimensions.length} of ${dom.images.length} ${plural(dom.images.length, "image")} declare no width or height, so the page will shift as they arrive`,
      );
    }
    if (problems.missingLazy.length > 0) {
      parts.push(
        `${problems.missingLazy.length} further down the page load eagerly instead of lazily`,
      );
    }
    if (problems.legacyWithoutSrcset.length > 0) {
      parts.push(
        `${problems.legacyWithoutSrcset.length} are PNG or JPEG with no srcset, so a phone downloads the desktop-sized file`,
      );
    }
    return failResult(snapshot, {
      ...shared,
      summary: `In the HTML we were served, ${parts.join("; ")}. ${limitation}`,
      confirmation: "INFERRED",
      fix: IMAGE_MARKUP_FIX,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `All ${dom.images.length} ${plural(dom.images.length, "image")} in the served markup are in reasonable shape: ${problems.missingDimensions.length} without declared dimensions, ${problems.missingLazy.length} below the first screen loading eagerly. ${limitation}`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * PERF-005 — performance.font-loading (warning)
 * ------------------------------------------------------------------ */

const FONT_EXTENSIONS = [".woff2", ".woff", ".ttf", ".otf", ".eot"];
const THIRD_PARTY_FONT_HOSTS = [
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "use.typekit.net",
  "p.typekit.net",
  "fonts.bunny.net",
  "use.fontawesome.com",
  "cdn.fontshare.com",
];

const FONT_FIX: FixPlan = {
  summary:
    "Add crossorigin to every font preload so the browser downloads each font once instead of twice.",
  effort: "XS",
  precheck: [
    "Find the preload tags this report names in whatever file renders your page head.",
    "Confirm each one is genuinely a font preload — it will have as=\"font\" and point at a .woff2 or .woff file.",
    "Note that fonts are always fetched anonymously by the browser, which is why a preload without crossorigin never matches the real request.",
  ],
  apply: [
    'Add the crossorigin attribute to each font preload link: <link rel="preload" as="font" type="font/woff2" href="…" crossorigin>.',
    "Do not add crossorigin to preloads for scripts, styles or images — it only belongs on fonts.",
    "Deploy.",
  ],
  verify: [
    "Open the browser network panel, reload, and confirm each font file now appears once rather than twice.",
    "Confirm the page still renders in the right typeface.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Remove the crossorigin attribute you added. It is one word per tag and reverses instantly.",
  ],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

function evaluateFontLoading(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "performance.font-loading",
    catalogId: "PERF-005",
    pillar: "performance",
    severity: "warning",
    title: "How the page loads its fonts",
    whyItMatters:
      "A custom font that arrives late leaves your headline invisible or in the wrong typeface for the first moment of the visit. A font preload written without crossorigin is worse than no preload at all: the browser downloads the file twice and the second download is the one it uses.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not read the head of your page." },
      context.outcome,
    );
  }

  const { dom } = context;

  const preloadLinks = dom.links.filter((link) =>
    link.rel.some((rel) => normText(rel) === "preload"),
  );
  const fontPreloads = preloadLinks.filter((link) => {
    const markup = link.anchor.excerpt?.text ?? null;
    const as = normText(attributeFromExcerpt(markup, "as"));
    const href = normText(link.hrefResolved ?? link.hrefRaw);
    return as === "font" || FONT_EXTENSIONS.some((extension) => href.includes(extension));
  });
  const preloadsMissingCrossorigin = fontPreloads.filter((link) => {
    const markup = link.anchor.excerpt?.text ?? null;
    if (markup === null) return false; // no markup captured — never guess
    return !hasBareAttribute(markup, "crossorigin");
  });

  const preconnectHosts = dom.links
    .filter((link) =>
      link.rel.some((rel) => normText(rel) === "preconnect" || normText(rel) === "dns-prefetch"),
    )
    .map((link) => hostOf(link.hrefResolved ?? link.hrefRaw))
    .filter((host): host is string => host !== null);

  const fontStylesheetHosts = dom.stylesheets
    .map((sheet) => hostOf(sheet.href))
    .filter((host): host is string => host !== null)
    .filter((host) => THIRD_PARTY_FONT_HOSTS.some((known) => host.endsWith(known)));

  const observed: JsonValue = {
    fontPreloadLinks: fontPreloads.length,
    fontPreloadsWithoutCrossorigin: preloadsMissingCrossorigin.length,
    thirdPartyFontStylesheetHosts: [...new Set(fontStylesheetHosts)],
    preconnectOrDnsPrefetchHosts: [...new Set(preconnectHosts)],
    stylesheetsInMarkup: dom.stylesheets.length,
  };

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "element",
      "Font-related tags in the served head",
      observed,
      "Font preloads carry crossorigin; third-party font hosts are preconnected",
      fontPreloads[0]?.anchor ??
        pointerAnchor(snapshot, "/root/dom/links", 'link[rel="preload"][as="font"]'),
    ),
  ];

  const limitation =
    "We cannot observe how the text actually behaves while a font loads — whether it flashes, or stays invisible — because that needs a browser. This is a check of the tags only.";

  if (preloadsMissingCrossorigin.length > 0) {
    return failResult(snapshot, {
      ...shared,
      summary: `${preloadsMissingCrossorigin.length} font ${plural(preloadsMissingCrossorigin.length, "preload")} in your head ${preloadsMissingCrossorigin.length === 1 ? "is" : "are"} missing the crossorigin attribute. Fonts are always fetched anonymously, so a preload without it never matches the real request and the browser downloads the file twice. ${limitation}`,
      confirmation: "INFERRED",
      fix: FONT_FIX,
      evidence,
    });
  }

  const unconnected = [...new Set(fontStylesheetHosts)].filter(
    (host) => !preconnectHosts.some((preconnected) => preconnected.endsWith(host)),
  );

  const hostNote =
    fontStylesheetHosts.length === 0
      ? "The page does not load fonts from a third-party host in its markup."
      : unconnected.length === 0
        ? `The page loads fonts from ${listOffenders([...new Set(fontStylesheetHosts)])} and preconnects to that host first, which is the right shape.`
        : `The page loads fonts from ${listOffenders(unconnected)} without a preconnect to that host — adding one saves a DNS lookup and a TLS handshake before the font can start downloading. We are not scoring that, because a preconnect tag may be added by your framework in a way we cannot see in the served markup.`;

  return passResult(snapshot, {
    ...shared,
    summary: `${fontPreloads.length === 0 ? "There are no font preloads to get wrong" : `All ${fontPreloads.length} font ${plural(fontPreloads.length, "preload")} carry crossorigin`}. ${hostNote} ${limitation}`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * Definitions
 * ------------------------------------------------------------------ */

export const perfChecks: readonly CheckDefinition[] = [
  {
    id: "performance.scanner-ttfb",
    version: 1,
    pillar: "performance",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateTtfb,
  },
  {
    id: "performance.root-html-bytes",
    version: 1,
    pillar: "performance",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ROOT_HTTP_REQUIREMENTS,
    evaluate: evaluateRootBytes,
  },
  {
    id: "performance.blocking-markup",
    version: 1,
    pillar: "performance",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateBlockingMarkup,
  },
  {
    id: "performance.image-markup",
    version: 1,
    pillar: "performance",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: BODY_REQUIREMENTS,
    evaluate: evaluateImageMarkup,
  },
  {
    id: "performance.font-loading",
    version: 1,
    pillar: "performance",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: [{ capability: "http.root", whenUnavailable: "UNKNOWN" }, { capability: "dom.raw", whenUnavailable: "UNKNOWN" }],
    evaluate: evaluateFontLoading,
  },
];
