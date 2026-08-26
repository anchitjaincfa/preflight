// src/lib/checks/discovery/social.ts
// Catalog SOC-001..SOC-005 (metadata declared in the page) and SOCIAL-001 (the
// share image, actually fetched).
//
// The honesty line that runs through this file: we validate the tags and the
// image URL. We do not render the share card. What Slack, iMessage, LinkedIn
// and X actually draw depends on their own crawlers, their own caches and their
// own crops — so "your card will look right" is a manual review task, not
// something a fetch can prove.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  AssetObservation,
  CheckDefinition,
  CheckResult,
  EvidenceItem,
  FixPlan,
  JsonValue,
  ScanSnapshot,
} from "@/contracts/scanner";
import {
  HEAD_REQUIREMENTS,
  ambiguous,
  collapse,
  evidenceItem,
  failResult,
  findMetaAnyAttribute,
  gatedResult,
  headerValuesOf,
  htmlContext,
  linksWithRel,
  listOf,
  metaContent,
  notApplicableResult,
  observationAnchor,
  parseUrl,
  passResult,
  plural,
  pointerAnchor,
  requirementOutcome,
  sameUrl,
  sampleScope,
  sampledFail,
  sampledPass,
  samplingById,
  samplingForUnit,
  samplingEvidence,
  unknownResult,
} from "./shared";

const NO_RENDER_CAVEAT =
  "We validate the tags and the image; we do not render the card. Confirm the real preview by pasting the URL into Slack, iMessage or LinkedIn's Post Inspector.";

/* ================================================================== *
 * SOC-001 — Open Graph core tags (warning)
 * ================================================================== */

const OG_FIX: FixPlan = {
  summary: "Add og:title, og:description and og:type to the page head.",
  effort: "XS",
  precheck: [
    "Write the headline and one sentence you want people to see when your link is pasted into a chat. It does not have to match your <title>.",
    "Find the head: `metadata.openGraph` in a Next.js layout or page, `<meta property=\"og:...\">` in index.html, or the Open Graph fields in Webflow/Framer page settings.",
  ],
  apply: [
    'Add `<meta property="og:title" content="…">`, `<meta property="og:description" content="…">` and `<meta property="og:type" content="website">`.',
    'Add `<meta property="og:url" content="https://your-domain.com/">` too, so shares always resolve to the canonical address.',
    "Deploy.",
  ],
  verify: [
    "Paste the URL into LinkedIn's Post Inspector or Slack and confirm the title and description you wrote appear.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the tags. Platforms fall back to your <title> and meta description."],
  artifactKinds: ["html_snippet", "fix_prompt", "meta_kit"],
};

const OG_SHARED = {
  id: "metadata.open-graph-core",
  catalogId: "SOC-001",
  pillar: "metadata",
  severity: "warning",
  title: "The page has Open Graph title, description and type",
  whyItMatters:
    "Every time someone pastes your link into Slack, WhatsApp, LinkedIn or a DM, these tags decide what the preview says. Without them the preview is your bare URL, which reads as untrustworthy and gets clicked far less. This is usually the cheapest fix on the whole report.",
} as const;

function evaluateOpenGraph(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...OG_SHARED, evidence: [], gatedSummary: "We could not read this page's Open Graph tags." },
      context.outcome,
    );
  }
  const { dom } = context;

  const fields = ["og:title", "og:description", "og:type", "og:url", "og:site_name"] as const;
  const values: Record<string, string | null> = {};
  for (const field of fields) values[field] = metaContent(dom, field);

  const required = ["og:title", "og:description", "og:type"] as const;
  const missing = required.filter((field) => values[field] === null || values[field] === "");

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "element",
      "Open Graph tags",
      values as unknown as JsonValue,
      "og:title, og:description and og:type all present",
      findMetaAnyAttribute(dom, "og:title")?.anchor ??
        pointerAnchor(snapshot, "/root/dom/metas", 'meta[property^="og:"]'),
    ),
  ];

  if (missing.length > 0) {
    const fallbackTitle = collapse(dom.titles[0]?.value ?? "");
    return failResult(snapshot, {
      ...OG_SHARED,
      summary: `${listOf([...missing], 3)} ${plural(missing.length, "is", "are")} missing. ${fallbackTitle === "" ? "With no title to fall back on either, a shared link will show only the URL." : `Most platforms will fall back to your page title ("${fallbackTitle}"), which is better than nothing but is not what you would have written for a share card.`} ${NO_RENDER_CAVEAT}`,
      confirmation: "CONFIRMED",
      fix: OG_FIX,
      evidence,
    });
  }

  const extras: string[] = [];
  if (values["og:url"] === null) extras.push("og:url is not set, so shares of the www and non-www address are treated as different links");
  if (values["og:site_name"] === null) extras.push("og:site_name is not set, so the card will not show your brand name above the title");

  return passResult(snapshot, {
    ...OG_SHARED,
    summary: `og:title, og:description and og:type are all set (type "${values["og:type"] ?? ""}").${extras.length > 0 ? ` Two smaller gaps: ${extras.join("; ")}.` : ""} ${NO_RENDER_CAVEAT}`,
    evidence,
  });
}

/* ================================================================== *
 * SOC-002 — og:image declaration (warning)
 * ================================================================== */

const OG_IMAGE_FIX: FixPlan = {
  summary: "Declare an absolute og:image URL for a 1200×630 share image.",
  effort: "S",
  precheck: [
    "Export a 1200×630 PNG or JPG with your logo and a short line of text, large enough to read as a thumbnail. Keep it under about 1 MB.",
    "Upload it somewhere on your own domain — /public/og.png in a Next.js or Vite project.",
  ],
  apply: [
    'Add `<meta property="og:image" content="https://your-domain.com/og.png">`. The URL must be absolute; a path beginning with / is ignored by most crawlers.',
    'Add `<meta property="og:image:width" content="1200">` and `<meta property="og:image:height" content="630">` so platforms can lay the card out before the image loads.',
    'Add `<meta property="og:image:alt" content="…">` describing the image.',
    "Deploy.",
  ],
  verify: [
    "Open the og:image URL directly in a browser; it must load without a login.",
    "Paste your page URL into LinkedIn's Post Inspector and confirm the image appears (use its re-scrape button — these previews are cached hard).",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the tags. Shares go back to a text-only card."],
  artifactKinds: ["html_snippet", "og_image", "fix_prompt", "meta_kit"],
};

const OG_IMAGE_SHARED = {
  id: "metadata.open-graph-image",
  catalogId: "SOC-002",
  pillar: "metadata",
  severity: "warning",
  title: "A share image is declared",
  whyItMatters:
    "The image is most of the clickable area when your link appears in a feed or a chat. No og:image means a grey box with a URL in it — the visual equivalent of a link with no title. It is also the one thing people notice when a founder shares their own launch.",
} as const;

function evaluateOgImage(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...OG_IMAGE_SHARED, evidence: [], gatedSummary: "We could not read this page's share image tag." },
      context.outcome,
    );
  }
  const { dom } = context;

  const declared = metaContent(dom, "og:image") ?? metaContent(dom, "og:image:url");
  const anchor =
    findMetaAnyAttribute(dom, "og:image")?.anchor ??
    pointerAnchor(snapshot, "/root/dom/metas", 'meta[property="og:image"]');
  const width = Number.parseInt(metaContent(dom, "og:image:width") ?? "", 10);
  const height = Number.parseInt(metaContent(dom, "og:image:height") ?? "", 10);
  const alt = metaContent(dom, "og:image:alt");

  const observed: JsonValue = {
    "og:image": declared,
    "og:image:width": Number.isFinite(width) ? width : null,
    "og:image:height": Number.isFinite(height) ? height : null,
    "og:image:alt": alt,
  };
  const evidence = [
    evidenceItem(
      "element",
      "Open Graph image tags",
      observed,
      "An absolute og:image URL, ideally 1200×630",
      anchor,
    ),
  ];

  if (declared === null) {
    return failResult(snapshot, {
      ...OG_IMAGE_SHARED,
      summary: `No og:image is declared, so every share of this link shows a card with no picture. ${NO_RENDER_CAVEAT}`,
      confirmation: "CONFIRMED",
      fix: OG_IMAGE_FIX,
      evidence,
    });
  }

  const parsed = parseUrl(declared);
  const problems: string[] = [];
  if (parsed === null) {
    problems.push(`the URL is not absolute ("${declared}"); most crawlers refuse a relative path here`);
  } else if (parsed.protocol !== "https:") {
    problems.push(`the image is served over ${parsed.protocol.replace(":", "")}, and some platforms will not load a non-HTTPS image into a card`);
  }
  if (Number.isFinite(width) && Number.isFinite(height)) {
    if (width < 200 || height < 200) {
      problems.push(`the declared size is ${width}×${height}, below the 200×200 minimum most platforms enforce`);
    }
  }

  if (problems.length > 0) {
    return failResult(snapshot, {
      ...OG_IMAGE_SHARED,
      summary: `An og:image is declared but ${problems.join("; and ")}. ${NO_RENDER_CAVEAT}`,
      confirmation: "CONFIRMED",
      fix: OG_IMAGE_FIX,
      evidence,
    });
  }

  const notes: string[] = [];
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    notes.push("og:image:width and og:image:height are not declared, so a platform has to download the image before it can lay the card out");
  }
  if (alt === null) notes.push("og:image:alt is not set");

  return passResult(snapshot, {
    ...OG_IMAGE_SHARED,
    summary: `A share image is declared at ${parsed?.href ?? declared}${Number.isFinite(width) && Number.isFinite(height) ? ` (${width}×${height} as declared)` : ""}.${notes.length > 0 ? ` Smaller gaps: ${notes.join("; ")}.` : ""} Whether the file actually loads is checked separately. ${NO_RENDER_CAVEAT}`,
    evidence,
  });
}

/* ================================================================== *
 * SOC-003 — Twitter/X card (warning)
 * ================================================================== */

const TWITTER_FIX: FixPlan = {
  summary: "Add a twitter:card tag so X renders a large image instead of a bare link.",
  effort: "XS",
  precheck: [
    "Decide which card you want: `summary_large_image` for a full-width picture, `summary` for a small square thumbnail.",
    "Confirm you already have an og:image — X will use it when twitter:image is absent.",
  ],
  apply: [
    'Add `<meta name="twitter:card" content="summary_large_image">`.',
    'Optionally add `<meta name="twitter:title">`, `<meta name="twitter:description">` and `<meta name="twitter:image">` when you want X to show something different from your Open Graph tags.',
    "Deploy.",
  ],
  verify: [
    "Post the link in a draft X post and look at the preview it generates.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the tag. X falls back to your Open Graph tags and a smaller card."],
  artifactKinds: ["html_snippet", "fix_prompt", "meta_kit"],
};

const TWITTER_SHARED = {
  id: "metadata.twitter-card",
  catalogId: "SOC-003",
  pillar: "metadata",
  severity: "warning",
  title: "X/Twitter has something to render",
  whyItMatters:
    "X reads its own twitter:* tags first and falls back to Open Graph. The one tag that genuinely changes the result is twitter:card — without it you get a small thumbnail instead of the full-width image, which is a real difference in how much of a feed your link occupies.",
} as const;

const VALID_CARDS: readonly string[] = ["summary", "summary_large_image", "app", "player"];

function evaluateTwitterCard(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...TWITTER_SHARED, evidence: [], gatedSummary: "We could not read this page's X card tags." },
      context.outcome,
    );
  }
  const { dom } = context;

  const card = metaContent(dom, "twitter:card");
  const values: JsonValue = {
    "twitter:card": card,
    "twitter:title": metaContent(dom, "twitter:title"),
    "twitter:description": metaContent(dom, "twitter:description"),
    "twitter:image": metaContent(dom, "twitter:image"),
    "twitter:site": metaContent(dom, "twitter:site"),
    "og:image (fallback)": metaContent(dom, "og:image"),
    "og:title (fallback)": metaContent(dom, "og:title"),
  };
  const evidence = [
    evidenceItem(
      "element",
      "X/Twitter card tags",
      values,
      'twitter:card set to "summary_large_image", or complete Open Graph tags to fall back to',
      findMetaAnyAttribute(dom, "twitter:card")?.anchor ??
        pointerAnchor(snapshot, "/root/dom/metas", 'meta[name="twitter:card"]'),
    ),
  ];

  const ogImage = metaContent(dom, "og:image");
  const ogTitle = metaContent(dom, "og:title");

  if (card !== null && !VALID_CARDS.includes(card.toLowerCase())) {
    return failResult(snapshot, {
      ...TWITTER_SHARED,
      summary: `twitter:card is set to "${card}", which is not one of the values X accepts (${VALID_CARDS.join(", ")}). X will ignore it and fall back to whatever your Open Graph tags say. ${NO_RENDER_CAVEAT}`,
      confirmation: "CONFIRMED",
      fix: TWITTER_FIX,
      evidence,
    });
  }

  if (card === null && (ogImage === null || ogTitle === null)) {
    return failResult(snapshot, {
      ...TWITTER_SHARED,
      summary: `There is no twitter:card tag and the Open Graph tags X would fall back to are incomplete${ogImage === null ? " (no og:image)" : ""}${ogTitle === null ? " (no og:title)" : ""}, so a link to this page posts as plain text. ${NO_RENDER_CAVEAT}`,
      confirmation: "CONFIRMED",
      fix: TWITTER_FIX,
      evidence,
    });
  }

  if (card === null) {
    return passResult(snapshot, {
      ...TWITTER_SHARED,
      summary: `No twitter:card tag is declared, but your Open Graph tags are complete and X falls back to them, so the link still previews — just as a smaller card. Adding twitter:card="summary_large_image" is what turns it into a full-width image. ${NO_RENDER_CAVEAT}`,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...TWITTER_SHARED,
    summary: `twitter:card is set to "${card}"${card.toLowerCase() === "summary" ? ", which renders the small square thumbnail; summary_large_image gives you the full-width picture" : ""}. ${NO_RENDER_CAVEAT}`,
    evidence,
  });
}

/* ================================================================== *
 * SOC-004 — favicon and touch icon (warning)
 * ================================================================== */

const FAVICON_FIX: FixPlan = {
  summary: "Declare a favicon and an Apple touch icon.",
  effort: "XS",
  precheck: [
    "Export your mark at 32×32 (favicon) and 180×180 (Apple touch icon). A square version of your logo with generous padding works.",
    "Put both in your public/ or static/ folder.",
  ],
  apply: [
    'Add `<link rel="icon" href="/favicon.ico" sizes="any">` and `<link rel="icon" href="/icon.svg" type="image/svg+xml">`.',
    'Add `<link rel="apple-touch-icon" href="/apple-touch-icon.png">`.',
    "In Next.js you can instead drop icon.png and apple-icon.png into app/ and the framework emits these tags for you.",
    "Deploy.",
  ],
  verify: [
    "Hard-refresh the page and look at the browser tab. Then add the site to a phone home screen and check the icon there.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the link tags. The browser falls back to requesting /favicon.ico."],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

const FAVICON_SHARED = {
  id: "metadata.favicon",
  catalogId: "SOC-004",
  pillar: "metadata",
  severity: "warning",
  title: "The site declares its icons",
  whyItMatters:
    "The favicon is the smallest, most repeated piece of branding you have: it is in every open tab, every bookmark and every browser-history row. A default grey globe next to your name reads, to anyone evaluating you, as unfinished.",
} as const;

function evaluateFavicon(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...FAVICON_SHARED, evidence: [], gatedSummary: "We could not read this page's icon declarations." },
      context.outcome,
    );
  }
  const { dom } = context;

  const icons = [
    ...linksWithRel(dom, "icon"),
    ...linksWithRel(dom, "shortcut icon"),
    ...linksWithRel(dom, "mask-icon"),
  ];
  const appleIcons = linksWithRel(dom, "apple-touch-icon");

  const observed: JsonValue = {
    icons: icons.map((link) => ({ rel: [...link.rel], href: link.hrefResolved ?? link.hrefRaw })),
    appleTouchIcons: appleIcons.map((link) => link.hrefResolved ?? link.hrefRaw),
  };
  const evidence = [
    evidenceItem(
      "element",
      "Icon link tags",
      observed,
      'At least one <link rel="icon"> and one <link rel="apple-touch-icon">',
      icons[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/links", 'link[rel="icon"]'),
    ),
  ];

  const fetchCaveat =
    "We read the declarations; we did not fetch the icon files, so a declared icon could still 404.";

  if (icons.length === 0 && appleIcons.length === 0) {
    return failResult(snapshot, {
      ...FAVICON_SHARED,
      summary: `The page declares no icon at all. Browsers will still try /favicon.ico by convention — we did not fetch it to find out whether one is there — but nothing here tells them what to use, and nothing covers the phone home-screen icon. ${fetchCaveat}`,
      confirmation: "INFERRED",
      fix: FAVICON_FIX,
      evidence,
    });
  }

  if (appleIcons.length === 0) {
    return passResult(snapshot, {
      ...FAVICON_SHARED,
      summary: `The page declares ${icons.length} browser ${plural(icons.length, "icon", "icons")} but no apple-touch-icon, so a visitor who adds your site to an iPhone home screen gets a screenshot of the page instead of your logo. ${fetchCaveat}`,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...FAVICON_SHARED,
    summary: `The page declares ${icons.length} browser ${plural(icons.length, "icon", "icons")} and ${appleIcons.length} Apple touch ${plural(appleIcons.length, "icon", "icons")}. ${fetchCaveat}`,
    evidence,
  });
}

/* ================================================================== *
 * SOC-005 — theme colour and manifest link (info, weight 0)
 * ================================================================== */

const THEME_SHARED = {
  id: "metadata.theme-color",
  catalogId: "SOC-005",
  pillar: "metadata",
  severity: "info",
  title: "Theme colour and web app manifest declarations",
  whyItMatters:
    "theme-color tints the browser chrome on Android and in some desktop browsers, and a manifest is what lets a site be installed to a home screen. Neither is required for an ordinary website — this is an inventory of what you currently declare, not a standard you are failing.",
} as const;

function evaluateThemeColor(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...THEME_SHARED, evidence: [], gatedSummary: "We could not read this page's theme colour tags." },
      context.outcome,
    );
  }
  const { dom } = context;

  const themeMetas = dom.metas.filter((meta) => meta.key.toLowerCase() === "theme-color");
  const manifest = linksWithRel(dom, "manifest");
  const colorScheme = metaContent(dom, "color-scheme");

  const observed: JsonValue = {
    themeColor: themeMetas.map((meta) => collapse(meta.content)),
    colorScheme,
    manifestHref: manifest.map((link) => link.hrefResolved ?? link.hrefRaw),
  };

  const declared: string[] = [];
  if (themeMetas.length > 0) declared.push(`theme-color (${themeMetas.map((meta) => collapse(meta.content)).join(", ")})`);
  if (colorScheme !== null) declared.push(`color-scheme (${colorScheme})`);
  if (manifest.length > 0) declared.push("a web app manifest link");

  return passResult(snapshot, {
    ...THEME_SHARED,
    summary:
      declared.length === 0
        ? "The page declares no theme-color and no web app manifest. For a normal marketing or product site that is fine and costs you nothing; both matter mainly if you want the site to feel app-like when installed to a phone."
        : `The page declares ${listOf(declared, 3)}. Recorded for completeness — none of this affects your score.`,
    evidence: [
      evidenceItem(
        "element",
        "Theme and manifest declarations",
        observed,
        "An inventory only — no threshold is applied",
        themeMetas[0]?.anchor ?? manifest[0]?.anchor ?? pointerAnchor(snapshot, "/root/dom/metas"),
      ),
    ],
  });
}

/* ================================================================== *
 * SOCIAL-001 — the share image, fetched (warning, SAMPLED)
 * ================================================================== */

const SHARE_IMAGE_FIX: FixPlan = {
  summary: "Make the declared share image actually load, publicly, as an image.",
  effort: "S",
  precheck: [
    "Open the og:image URL in a private browser window. If it asks for a login, redirects, or 404s, that is exactly what the social crawlers see.",
    "Check where the file is meant to live — public/og.png in a Next.js or Vite project, the Assets panel in Webflow or Framer.",
  ],
  apply: [
    "Upload the image to the URL you declared, or change og:image to the URL where the file really is.",
    "Serve it from your own domain over HTTPS with no authentication and no hotlink protection.",
    "Make sure the response Content-Type is an image type (image/png, image/jpeg, image/webp).",
    "Deploy.",
  ],
  verify: [
    "`curl -sI <the og:image URL>` should return 200 and an image/* content type.",
    "Re-scrape the page in LinkedIn's Post Inspector — these previews cache for days, so a fix will not show until you force it.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Point og:image back at the previous URL."],
  artifactKinds: ["og_image", "fix_prompt"],
};

const SHARE_IMAGE_SHARED = {
  id: "metadata.share-image-fetched",
  catalogId: "SOCIAL-001",
  pillar: "metadata",
  severity: "warning",
  title: "The declared share image loads",
  whyItMatters:
    "A declared og:image that does not load is the worst of both worlds: the tag is there, so nobody notices, and every share still renders an empty box. The usual causes are a file that never got deployed and a path that only works on localhost.",
} as const;

function findAssetFor(
  snapshot: Readonly<ScanSnapshot>,
  url: string,
): AssetObservation | null {
  const direct = snapshot.samples.assets.find((asset) => asset.url === url);
  if (direct !== undefined) return direct;
  return snapshot.samples.assets.find((asset) => sameUrl(asset.url, url)) ?? null;
}

function evaluateShareImage(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  const gatedInit = {
    ...SHARE_IMAGE_SHARED,
    evidence: [],
    gatedSummary: "We could not check whether the share image loads.",
  };
  if (!context.ok) return gatedResult(snapshot, gatedInit, context.outcome);

  const declared = metaContent(context.dom, "og:image") ?? metaContent(context.dom, "og:image:url");
  if (declared === null) {
    return notApplicableResult(snapshot, {
      ...SHARE_IMAGE_SHARED,
      summary: "No share image is declared on this page, so there is no file for us to try to load. The missing declaration is reported separately.",
      notApplicableReason: "The page declares no og:image, so there is nothing to fetch.",
      evidence: [
        evidenceItem(
          "element",
          "Declared share image",
          null,
          "An absolute og:image URL",
          pointerAnchor(snapshot, "/root/dom/metas", 'meta[property="og:image"]'),
        ),
      ],
    });
  }

  const outcome = requirementOutcome(snapshot, [
    { capability: "assets.sample", whenUnavailable: "UNKNOWN" },
  ]);
  if (outcome.kind !== "OK") return gatedResult(snapshot, gatedInit, outcome);

  const parsed = parseUrl(declared);
  const asset = parsed === null ? null : findAssetFor(snapshot, parsed.href);
  const sampling =
    samplingById(snapshot, asset?.sampleId ?? null) ?? samplingForUnit(snapshot, "asset");

  if (asset === null || sampling === null) {
    return unknownResult(snapshot, {
      ...SHARE_IMAGE_SHARED,
      summary: `The page declares a share image at ${declared}, but it was not among the files we fetched on this scan, so we cannot say whether it loads. Open the URL in a private window to check it yourself. ${NO_RENDER_CAVEAT}`,
      evidence: [
        evidenceItem(
          "url",
          "Declared share image",
          declared,
          "A file we fetched and confirmed returns an image",
          pointerAnchor(snapshot, "/root/dom/metas", 'meta[property="og:image"]'),
        ),
      ],
      gate: ambiguous(
        snapshot,
        "assets.sample",
        "the share image was not one of the files this scan's asset budget reached",
      ),
    });
  }

  const http = asset.http;
  const scope = sampleScope(sampling, "file", "files");
  const contentType = http === null ? null : http.contentType ?? headerValuesOf(http, "content-type")[0] ?? null;
  const lengthHeader = http === null ? null : headerValuesOf(http, "content-length")[0] ?? null;
  const declaredWidth = Number.parseInt(metaContent(context.dom, "og:image:width") ?? "", 10);
  const declaredHeight = Number.parseInt(metaContent(context.dom, "og:image:height") ?? "", 10);

  const observed: JsonValue = {
    url: asset.url,
    status: http?.status ?? null,
    finalUrl: http?.finalUrl ?? null,
    contentType,
    contentLength: lengthHeader,
    declaredWidth: Number.isFinite(declaredWidth) ? declaredWidth : null,
    declaredHeight: Number.isFinite(declaredHeight) ? declaredHeight : null,
    errorId: asset.errorId,
  };

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "url",
      "Share image fetch",
      observed,
      "HTTP 200 with an image/* content type",
      observationAnchor(asset.id, "/samples/assets", asset.url),
    ),
    samplingEvidence(snapshot, sampling),
  ];

  if (http === null || asset.errorId !== null) {
    return sampledFail(snapshot, {
      ...SHARE_IMAGE_SHARED,
      sampling,
      summary: `We tried to load your share image (${asset.url}) as part of ${scope} we fetched, and the request failed. Anyone sharing this link gets an empty card. ${NO_RENDER_CAVEAT}`,
      confirmation: "CONFIRMED",
      fix: SHARE_IMAGE_FIX,
      evidence,
    });
  }

  if (http.status < 200 || http.status >= 400) {
    return sampledFail(snapshot, {
      ...SHARE_IMAGE_SHARED,
      sampling,
      summary: `Your share image returns HTTP ${http.status}. The tag points at ${asset.url}, but nothing is served there, so every share of this page renders an empty card. ${NO_RENDER_CAVEAT}`,
      confirmation: "CONFIRMED",
      fix: SHARE_IMAGE_FIX,
      evidence,
    });
  }

  if (contentType !== null && !contentType.toLowerCase().startsWith("image/")) {
    return sampledFail(snapshot, {
      ...SHARE_IMAGE_SHARED,
      sampling,
      summary: `Your share image URL returns HTTP ${http.status} but with content type "${contentType}" rather than an image type. Crawlers that check the type will refuse to render it — this usually means the URL is being served your app's HTML instead of the file. ${NO_RENDER_CAVEAT}`,
      confirmation: "CONFIRMED",
      fix: SHARE_IMAGE_FIX,
      evidence,
    });
  }

  const dimensionNote =
    Number.isFinite(declaredWidth) && Number.isFinite(declaredHeight)
      ? ` The page declares it as ${declaredWidth}×${declaredHeight}; we take that on trust — we did not decode the file to measure it.`
      : " The page does not declare the image's dimensions, and we did not decode the file to measure them.";

  return sampledPass(snapshot, {
    ...SHARE_IMAGE_SHARED,
    sampling,
    summary: `Your share image loads: ${asset.url} returned HTTP ${http.status}${contentType === null ? "" : ` as ${contentType}`}, among ${scope} we fetched.${dimensionNote} ${NO_RENDER_CAVEAT}`,
    evidence,
  });
}

/* ================================================================== *
 * Definitions
 * ================================================================== */

export const socialChecks: readonly CheckDefinition[] = [
  {
    id: "metadata.open-graph-core",
    version: 1,
    pillar: "metadata",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateOpenGraph,
  },
  {
    id: "metadata.open-graph-image",
    version: 1,
    pillar: "metadata",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateOgImage,
  },
  {
    id: "metadata.twitter-card",
    version: 1,
    pillar: "metadata",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateTwitterCard,
  },
  {
    id: "metadata.favicon",
    version: 1,
    pillar: "metadata",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateFavicon,
  },
  {
    id: "metadata.theme-color",
    version: 1,
    pillar: "metadata",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateThemeColor,
  },
  {
    id: "metadata.share-image-fetched",
    version: 1,
    pillar: "metadata",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: [
      ...HEAD_REQUIREMENTS,
      { capability: "assets.sample", whenUnavailable: "UNKNOWN" },
    ],
    evaluate: evaluateShareImage,
  },
];
