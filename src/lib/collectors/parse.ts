// src/lib/collectors/parse.ts
//
// HTML -> DomFacts. Pure: no I/O, no clock, no randomness. cheerio wraps parse5
// for HTML, which is why `DomFacts.parser` is the contracted literal "parse5".
//
// Conventions this module establishes, because `DomFacts` is frozen and has no
// dedicated field for them:
//
//  * `links` carries BOTH `<a>`/`<area>` anchors and `<link>` elements. A
//    `<link>` is the only place `rel="canonical"`, `rel="manifest"`,
//    `rel="icon"` and `rel="alternate" hreflang=".."` can live, and `LinkFact`
//    is the only shape with a `rel` + `hreflang` pair. `<link>` entries always
//    have `text: ""` and an `anchor.locator` selector naming the `link` tag, so
//    a check can filter either way.
//  * `anchor.locator` always starts with the containing region (`head > ` /
//    `body > ` / `> `). Next.js streams metadata into `<body>`; recording the
//    POSITION lets a check say "present but outside <head>" instead of
//    "absent".
//  * `classificationReasons` is a namespaced signal list:
//      - `doc:<reason>`          why `documentKind` was chosen
//      - `fingerprint:<vendor>:<signal>`  builder / stack markers
//      - `aria:missing-ref:<attr>:<id>`   dangling ARIA reference
//    Nothing else writes to it.

import { load } from "cheerio";

import type {
  Anchor,
  DomFacts,
  Excerpt,
  JsonValue,
  LinkFact,
  MetaFact,
} from "@/contracts/scanner";
import {
  anchor,
  collapseWhitespace,
  makeExcerpt,
  originOf,
  resolveUrl,
  sha256Hex,
  toJsonValue,
  wordCount,
} from "./util";

/** Local builder alias: DomFacts arrays are `readonly`, accumulators are not. */
type Mutable<T> = T extends readonly (infer E)[] ? E[] : never;

/* -------------------------------------------------------------------- caps */

export const DOM_CAPS = {
  metas: 150,
  headings: 200,
  links: 300,
  images: 200,
  scripts: 150,
  stylesheets: 60,
  forms: 25,
  controlsPerForm: 40,
  jsonLd: 25,
  ids: 1_000,
  classificationReasons: 40,
} as const;

/* ------------------------------------------------- spa-shell classification */

export const SPA_THRESHOLDS = {
  /** Below this many visible characters a page cannot be "contentful". */
  minTextChars: 200,
  minWords: 40,
  /** An empty mount node only implies a shell when text is also thin. */
  emptyMountTextChars: 600,
  /** Inline+referenced script mass relative to document size. */
  scriptRatio: 0.6,
  scriptRatioTextChars: 600,
} as const;

const MOUNT_IDS = [
  "root",
  "__next",
  "app",
  "__nuxt",
  "svelte",
  "application",
  "___gatsby",
] as const;

/* ------------------------------------------------------------ fingerprints */

interface FingerprintRule {
  readonly vendor: string;
  readonly signal: string;
  readonly needle: string;
}

/**
 * Builder / stack markers observable in the served HTML. Lower-cased substring
 * match against meta generator content, script/link/img URLs, class + data
 * attribute names, and comments.
 */
const FINGERPRINTS: readonly FingerprintRule[] = [
  { vendor: "lovable", signal: "cdn", needle: "lovable.dev" },
  { vendor: "lovable", signal: "tagger", needle: "gpteng.co" },
  { vendor: "lovable", signal: "attr", needle: "data-lov-id" },
  { vendor: "lovable", signal: "attr", needle: "lovable-tagger" },
  { vendor: "v0", signal: "cdn", needle: "v0.dev" },
  { vendor: "v0", signal: "cdn", needle: "vusercontent.net" },
  { vendor: "bolt", signal: "cdn", needle: "bolt.new" },
  { vendor: "bolt", signal: "cdn", needle: "stackblitz" },
  { vendor: "replit", signal: "cdn", needle: "replit.com" },
  { vendor: "replit", signal: "cdn", needle: "repl.co" },
  { vendor: "replit", signal: "badge", needle: "replit-badge" },
  { vendor: "framer", signal: "cdn", needle: "framerusercontent.com" },
  { vendor: "framer", signal: "attr", needle: "data-framer-name" },
  { vendor: "framer", signal: "runtime", needle: "__framer" },
  { vendor: "webflow", signal: "attr", needle: "data-wf-page" },
  { vendor: "webflow", signal: "attr", needle: "data-wf-site" },
  { vendor: "webflow", signal: "cdn", needle: "assets.website-files.com" },
  { vendor: "webflow", signal: "cdn", needle: "webflow.io" },
  { vendor: "base44", signal: "cdn", needle: "base44.app" },
  { vendor: "base44", signal: "runtime", needle: "base44" },
  { vendor: "next", signal: "assets", needle: "/_next/" },
  { vendor: "next", signal: "runtime", needle: "__next_data__" },
  { vendor: "nuxt", signal: "runtime", needle: "__nuxt" },
  { vendor: "astro", signal: "runtime", needle: "astro-island" },
  { vendor: "gatsby", signal: "runtime", needle: "___gatsby" },
  { vendor: "vite", signal: "assets", needle: "/@vite/" },
  { vendor: "wordpress", signal: "assets", needle: "wp-content" },
  { vendor: "shopify", signal: "cdn", needle: "cdn.shopify.com" },
  { vendor: "squarespace", signal: "cdn", needle: "squarespace.com" },
  { vendor: "wix", signal: "cdn", needle: "wixstatic.com" },
  { vendor: "vercel", signal: "analytics", needle: "/_vercel/insights" },
];

/** Generator meta values worth recording verbatim-ish. */
const GENERATOR_VENDORS: readonly (readonly [string, string])[] = [
  ["lovable", "lovable"],
  ["v0", "v0"],
  ["framer", "framer"],
  ["webflow", "webflow"],
  ["wordpress", "wordpress"],
  ["astro", "astro"],
  ["hugo", "hugo"],
  ["gatsby", "gatsby"],
  ["next.js", "next"],
  ["nuxt", "nuxt"],
  ["squarespace", "squarespace"],
  ["wix", "wix"],
];

/* ------------------------------------------------------------------- input */

export interface ParseInput {
  readonly html: string;
  /** Final URL, used to resolve relative references. */
  readonly baseUrl: string;
  /** Target origin: decides internal vs external. */
  readonly origin: string;
  readonly contentType: string | null;
  /** Observation this DOM belongs to; every anchor points back to it. */
  readonly observationId: string;
  /** True when the body was cut short by a byte ceiling. */
  readonly bodyTruncated: boolean;
}

/* ------------------------------------------------------------------- entry */

export function parseHtml(input: ParseInput): DomFacts {
  const contentTypeBase =
    input.contentType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const htmlish =
    contentTypeBase === "" ||
    contentTypeBase === "text/html" ||
    contentTypeBase === "application/xhtml+xml";

  if (!htmlish) {
    return emptyDom(input, "non_html", [`doc:content-type:${contentTypeBase}`]);
  }

  try {
    return parseHtmlInner(input);
  } catch (error) {
    const message = error instanceof Error ? error.name : "unknown";
    return emptyDom(input, "malformed_html", [`doc:parser-threw:${message}`]);
  }
}

/* ------------------------------------------------------------------ engine */

function parseHtmlInner(input: ParseInput): DomFacts {
  const { html, baseUrl, origin, observationId: obsId } = input;
  const $ = load(html);
  const reasons = new Set<string>();
  const capsApplied = {
    links: false,
    images: false,
    scripts: false,
    forms: false,
    jsonLd: false,
  };

  const regionOf = (el: unknown): string => {
    const node = $(el as never);
    if (node.parents("head").length > 0) return "head > ";
    if (node.parents("body").length > 0) return "body > ";
    return "> ";
  };

  const anchorFor = (
    el: unknown,
    pointer: string,
    selector: string,
    excerpt: Excerpt | null,
  ): Anchor =>
    anchor({
      observationId: obsId,
      jsonPointer: pointer,
      locator: `${regionOf(el)}${selector}`,
      excerpt,
    });

  /* ---- html lang ---- */
  // The excerpt is the whole `<html ...>` open tag, not just the lang value.
  // DomFacts has no field for arbitrary root attributes, and builders stamp
  // their identity there (`data-wf-domain`, `data-framer-*`, `data-v0-*`), so
  // the anchor for the root element is where that evidence honestly belongs.
  const htmlEl = $("html").first();
  const langRaw = htmlEl.attr("lang");
  const htmlAttrs = htmlEl.length > 0 ? (htmlEl.get(0)?.attribs ?? {}) : {};
  const htmlOpenTag =
    htmlEl.length > 0
      ? `<html${Object.keys(htmlAttrs)
          .sort()
          .map((name) => ` ${name}="${String(htmlAttrs[name] ?? "")}"`)
          .join("")}>`
      : null;
  const htmlLang = {
    value: langRaw === undefined ? null : langRaw.trim(),
    anchor: anchor({
      observationId: obsId,
      jsonPointer: "/htmlLang/value",
      locator: "html[lang]",
      excerpt: htmlOpenTag === null ? null : makeExcerpt(htmlOpenTag),
    }),
  };

  /* ---- titles (every one, so a duplicate-title check is possible) ---- */
  const titles = $("title")
    .toArray()
    .map((el, index) => {
      const text = collapseWhitespace($(el).text());
      return {
        value: text,
        anchor: anchorFor(el, `/titles/${index}/value`, "title", makeExcerpt(text)),
      };
    });

  /* ---- metas ---- */
  const metas: MetaFact[] = [];
  for (const el of $("meta").toArray()) {
    if (metas.length >= DOM_CAPS.metas) break;
    const node = $(el);
    const index = metas.length;
    const content = node.attr("content") ?? null;
    let attribute: MetaFact["attribute"] | null = null;
    let key = "";
    const name = node.attr("name");
    const property = node.attr("property");
    const httpEquiv = node.attr("http-equiv");
    const charset = node.attr("charset");
    if (name !== undefined) {
      attribute = "name";
      key = name.trim().toLowerCase();
    } else if (property !== undefined) {
      attribute = "property";
      key = property.trim().toLowerCase();
    } else if (httpEquiv !== undefined) {
      attribute = "http-equiv";
      key = httpEquiv.trim().toLowerCase();
    } else if (charset !== undefined) {
      attribute = "charset";
      key = "charset";
    }
    if (attribute === null) continue;
    const selectorKey = attribute === "charset" ? "charset" : `${attribute}="${key}"`;
    metas.push({
      attribute,
      key,
      content: attribute === "charset" ? (charset ?? null) : content,
      anchor: anchorFor(
        el,
        `/metas/${index}`,
        `meta[${selectorKey}]`,
        makeExcerpt(attribute === "charset" ? (charset ?? null) : content),
      ),
    });
  }

  /* ---- headings ---- */
  const headings: Mutable<DomFacts["headings"]> = [];
  for (const el of $("h1, h2, h3, h4, h5, h6").toArray()) {
    if (headings.length >= DOM_CAPS.headings) break;
    const tag = tagNameOf(el);
    const level = Number(tag.slice(1));
    if (level < 1 || level > 6) continue;
    const text = collapseWhitespace($(el).text());
    const index = headings.length;
    headings.push({
      level: level as 1 | 2 | 3 | 4 | 5 | 6,
      text,
      anchor: anchorFor(el, `/headings/${index}`, tag, makeExcerpt(text)),
    });
  }

  /* ---- links: <a>, <area> and <link> ---- */
  const links: LinkFact[] = [];
  for (const el of $("a[href], area[href], link[href]").toArray()) {
    if (links.length >= DOM_CAPS.links) {
      capsApplied.links = true;
      break;
    }
    const node = $(el);
    const tag = tagNameOf(el);
    const hrefRaw = node.attr("href") ?? "";
    const rel = splitTokens(node.attr("rel"));
    const resolved = resolveUrl(baseUrl, hrefRaw);
    const text = tag === "link" ? "" : collapseWhitespace(node.text());
    const index = links.length;
    const selector =
      tag === "link" && rel.length > 0
        ? `link[rel="${rel.join(" ")}"]`
        : `${tag}:nth-of-type(${index + 1})`;
    links.push({
      hrefRaw,
      hrefResolved: resolved,
      text,
      rel,
      hreflang: node.attr("hreflang") ?? null,
      target: node.attr("target") ?? null,
      kind: classifyLink(hrefRaw, resolved, origin),
      anchor: anchorFor(
        el,
        `/links/${index}`,
        selector,
        makeExcerpt(text.length > 0 ? text : hrefRaw),
      ),
    });
  }

  /* ---- images ---- */
  const images: Mutable<DomFacts["images"]> = [];
  for (const el of $("img").toArray()) {
    if (images.length >= DOM_CAPS.images) {
      capsApplied.images = true;
      break;
    }
    const node = $(el);
    const index = images.length;
    const src = node.attr("src") ?? null;
    const alt = node.attr("alt");
    images.push({
      src: src === null ? null : (resolveUrl(baseUrl, src) ?? src),
      // null = attribute absent; "" = present but empty (decorative).
      alt: alt === undefined ? null : alt,
      width: parseDimension(node.attr("width")),
      height: parseDimension(node.attr("height")),
      loading: node.attr("loading") ?? null,
      anchor: anchorFor(
        el,
        `/images/${index}`,
        `img:nth-of-type(${index + 1})`,
        makeExcerpt(src),
      ),
    });
  }

  /* ---- scripts ---- */
  const scripts: Mutable<DomFacts["scripts"]> = [];
  let inlineScriptChars = 0;
  for (const el of $("script").toArray()) {
    const node = $(el);
    const srcRaw = node.attr("src") ?? null;
    const inline = srcRaw === null ? node.html() : null;
    if (inline !== null) inlineScriptChars += inline.length;
    if (scripts.length >= DOM_CAPS.scripts) {
      capsApplied.scripts = true;
      continue;
    }
    const index = scripts.length;
    scripts.push({
      src: srcRaw === null ? null : (resolveUrl(baseUrl, srcRaw) ?? srcRaw),
      type: node.attr("type") ?? null,
      async: node.attr("async") !== undefined,
      defer: node.attr("defer") !== undefined,
      inlineSha256: inline === null ? null : sha256Hex(inline),
      anchor: anchorFor(
        el,
        `/scripts/${index}`,
        `script:nth-of-type(${index + 1})`,
        makeExcerpt(srcRaw),
      ),
    });
  }

  /* ---- stylesheets ---- */
  const stylesheets: Mutable<DomFacts["stylesheets"]> = [];
  for (const el of $('link[rel~="stylesheet"][href]').toArray()) {
    if (stylesheets.length >= DOM_CAPS.stylesheets) break;
    const node = $(el);
    const index = stylesheets.length;
    const hrefRaw = node.attr("href") ?? "";
    stylesheets.push({
      href: resolveUrl(baseUrl, hrefRaw) ?? hrefRaw,
      media: node.attr("media") ?? null,
      integrity: node.attr("integrity") ?? null,
      anchor: anchorFor(
        el,
        `/stylesheets/${index}`,
        `link[rel~="stylesheet"]:nth-of-type(${index + 1})`,
        makeExcerpt(hrefRaw),
      ),
    });
  }

  /* ---- ids + ARIA reference integrity ---- */
  const idsSeen: string[] = [];
  const idCounts = new Map<string, number>();
  for (const el of $("[id]").toArray()) {
    const id = $(el).attr("id");
    if (id === undefined || id === "") continue;
    idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    if (idsSeen.length < DOM_CAPS.ids) idsSeen.push(id);
  }
  const idSet = new Set(idCounts.keys());
  const duplicateIds = [...idCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([id]) => id)
    .sort();

  for (const attr of ["aria-labelledby", "aria-describedby"] as const) {
    for (const el of $(`[${attr}]`).toArray()) {
      for (const ref of splitTokens($(el).attr(attr))) {
        if (!idSet.has(ref)) reasons.add(`aria:missing-ref:${attr}:${ref}`);
      }
    }
  }

  /* ---- forms ---- */
  const accessibleNameOf = (el: unknown): { label: string | null; name: string | null } => {
    const node = $(el as never);
    const id = node.attr("id");
    let label: string | null = null;
    if (id !== undefined && id !== "") {
      const forLabel = $(`label[for="${cssEscape(id)}"]`).first();
      if (forLabel.length > 0) label = collapseWhitespace(forLabel.text());
    }
    if (label === null) {
      const wrapping = node.closest("label");
      if (wrapping.length > 0) label = collapseWhitespace(wrapping.text());
    }
    const ariaLabel = node.attr("aria-label");
    if (ariaLabel !== undefined && ariaLabel.trim() !== "") {
      return { label, name: collapseWhitespace(ariaLabel) };
    }
    const labelledBy = splitTokens(node.attr("aria-labelledby"));
    if (labelledBy.length > 0) {
      const parts: string[] = [];
      for (const ref of labelledBy) {
        const target = $(`#${cssEscape(ref)}`).first();
        if (target.length > 0) parts.push(collapseWhitespace(target.text()));
      }
      const joined = collapseWhitespace(parts.join(" "));
      if (joined !== "") return { label, name: joined };
    }
    if (label !== null && label !== "") return { label, name: label };
    const title = node.attr("title");
    if (title !== undefined && title.trim() !== "") {
      return { label, name: collapseWhitespace(title) };
    }
    const placeholder = node.attr("placeholder");
    if (placeholder !== undefined && placeholder.trim() !== "") {
      return { label, name: collapseWhitespace(placeholder) };
    }
    return { label, name: null };
  };

  const forms: Mutable<DomFacts["forms"]> = [];
  for (const formEl of $("form").toArray()) {
    if (forms.length >= DOM_CAPS.forms) {
      capsApplied.forms = true;
      break;
    }
    const formIndex = forms.length;
    const formNode = $(formEl);
    const actionRaw = formNode.attr("action");
    const controls: Mutable<DomFacts["forms"][number]["controls"]> = [];
    for (const controlEl of formNode.find("input, select, textarea, button").toArray()) {
      if (controls.length >= DOM_CAPS.controlsPerForm) {
        capsApplied.forms = true;
        break;
      }
      const controlIndex = controls.length;
      const controlNode = $(controlEl);
      const tag = tagNameOf(controlEl);
      const { label, name } = accessibleNameOf(controlEl);
      controls.push({
        tag,
        type: controlNode.attr("type") ?? null,
        name: controlNode.attr("name") ?? null,
        labelText: label,
        accessibleName: name,
        required: controlNode.attr("required") !== undefined,
        anchor: anchorFor(
          controlEl,
          `/forms/${formIndex}/controls/${controlIndex}`,
          `form:nth-of-type(${formIndex + 1}) ${tag}:nth-of-type(${controlIndex + 1})`,
          makeExcerpt(controlNode.attr("name") ?? tag),
        ),
      });
    }
    forms.push({
      action:
        actionRaw === undefined
          ? null
          : (resolveUrl(baseUrl, actionRaw) ?? actionRaw),
      method: (formNode.attr("method") ?? "get").toLowerCase(),
      controls,
      anchor: anchorFor(
        formEl,
        `/forms/${formIndex}`,
        `form:nth-of-type(${formIndex + 1})`,
        makeExcerpt(actionRaw ?? null),
      ),
    });
  }

  /* ---- JSON-LD ---- */
  const jsonLd: Mutable<DomFacts["jsonLd"]> = [];
  for (const el of $('script[type="application/ld+json"]').toArray()) {
    if (jsonLd.length >= DOM_CAPS.jsonLd) {
      capsApplied.jsonLd = true;
      break;
    }
    const index = jsonLd.length;
    const raw = $(el).html() ?? "";
    let parsed: JsonValue | null = null;
    let parseError: string | null = null;
    let types: string[] = [];
    try {
      parsed = toJsonValue(JSON.parse(raw) as unknown);
      types = collectJsonLdTypes(parsed);
    } catch (error) {
      parseError = error instanceof Error ? error.message.slice(0, 200) : "invalid JSON";
    }
    jsonLd.push({
      rawSha256: sha256Hex(raw),
      parsed,
      parseError,
      types,
      anchor: anchorFor(
        el,
        `/jsonLd/${index}`,
        `script[type="application/ld+json"]:nth-of-type(${index + 1})`,
        makeExcerpt(raw),
      ),
    });
  }

  /* ---- landmarks ---- */
  const landmarks = countLandmarks($);

  /* ---- visible text ---- */
  const $text = load(html);
  $text("script, style, noscript, template, svg").remove();
  const bodyText = $text("body").length > 0 ? $text("body").text() : $text.root().text();
  const visible = collapseWhitespace(bodyText);
  const textContentChars = visible.length;
  const words = wordCount(visible);

  /* ---- fingerprints ---- */
  collectFingerprints($, html, metas, reasons);

  /* ---- document classification ---- */
  const documentKind = classifyDocument({
    html,
    $,
    textContentChars,
    words,
    inlineScriptChars,
    scriptCount: scripts.length,
    reasons,
  });

  const sortedReasons = [...reasons].sort().slice(0, DOM_CAPS.classificationReasons);
  if (input.bodyTruncated) sortedReasons.unshift("doc:body-truncated");

  return {
    parser: "parse5",
    documentKind,
    classificationReasons: sortedReasons,
    htmlLang,
    titles,
    metas,
    headings,
    links,
    images,
    scripts,
    stylesheets,
    forms,
    landmarks,
    ids: idsSeen,
    duplicateIds,
    jsonLd,
    text: {
      textContentChars,
      wordCount: words,
      excerpt: makeExcerpt(visible),
    },
    capsApplied,
  };
}

/* ---------------------------------------------------------------- classify */

function classifyDocument(params: {
  readonly html: string;
  readonly $: ReturnType<typeof load>;
  readonly textContentChars: number;
  readonly words: number;
  readonly inlineScriptChars: number;
  readonly scriptCount: number;
  readonly reasons: Set<string>;
}): DomFacts["documentKind"] {
  const { html, $, textContentChars, words, inlineScriptChars, scriptCount, reasons } =
    params;

  // Malformed: structural nonsense that parse5 silently repaired.
  const openHtml = countMatches(html, /<html[\s>]/gi);
  const openBody = countMatches(html, /<body[\s>]/gi);
  const openHead = countMatches(html, /<head[\s>]/gi);
  const lt = countMatches(html, /</g);
  const gt = countMatches(html, />/g);
  if (openHtml > 1 || openBody > 1 || openHead > 1) {
    reasons.add("doc:duplicate-structural-tags");
    return "malformed_html";
  }
  if (Math.abs(lt - gt) > 2) {
    reasons.add("doc:unbalanced-angle-brackets");
    return "malformed_html";
  }
  if (!/<(html|head|body|div|main|section|article|p|h1|a|span)\b/i.test(html)) {
    reasons.add("doc:no-html-structure");
    return "malformed_html";
  }

  // SPA shell: an empty mount node, or too little text next to too much script.
  let emptyMount: string | null = null;
  for (const id of MOUNT_IDS) {
    const node = $(`#${id}`);
    if (node.length === 0) continue;
    const inner = collapseWhitespace(node.html() ?? "");
    if (inner === "") {
      emptyMount = id;
      break;
    }
  }
  if (emptyMount !== null && textContentChars < SPA_THRESHOLDS.emptyMountTextChars) {
    reasons.add(`doc:empty-mount:${emptyMount}`);
    reasons.add(`doc:text-chars:${textContentChars}`);
    return "spa_shell";
  }
  if (
    scriptCount > 0 &&
    textContentChars < SPA_THRESHOLDS.minTextChars &&
    words < SPA_THRESHOLDS.minWords
  ) {
    reasons.add("doc:thin-text-with-scripts");
    reasons.add(`doc:text-chars:${textContentChars}`);
    return "spa_shell";
  }
  const docChars = Math.max(1, html.length);
  const ratio = inlineScriptChars / docChars;
  if (
    ratio > SPA_THRESHOLDS.scriptRatio &&
    textContentChars < SPA_THRESHOLDS.scriptRatioTextChars
  ) {
    reasons.add(`doc:script-ratio:${ratio.toFixed(2)}`);
    return "spa_shell";
  }

  reasons.add("doc:contentful");
  reasons.add(`doc:text-chars:${textContentChars}`);
  return "contentful_html";
}

/* ------------------------------------------------------------- fingerprints */

function collectFingerprints(
  $: ReturnType<typeof load>,
  html: string,
  metas: readonly MetaFact[],
  reasons: Set<string>,
): void {
  const haystacks: string[] = [];

  for (const el of $("script[src], link[href], img[src]").toArray()) {
    const node = $(el);
    const value = node.attr("src") ?? node.attr("href");
    if (value !== undefined) haystacks.push(value.toLowerCase());
  }
  for (const el of $("[class]").toArray().slice(0, 400)) {
    const value = $(el).attr("class");
    if (value !== undefined) haystacks.push(value.toLowerCase());
  }
  // Data-attribute names and HTML comments, taken straight from the source.
  for (const match of html.matchAll(/\sdata-[a-z0-9-]+/gi)) {
    haystacks.push(match[0].trim().toLowerCase());
  }
  for (const match of html.matchAll(/<!--([\s\S]{0,400}?)-->/g)) {
    haystacks.push((match[1] ?? "").toLowerCase());
  }
  for (const meta of metas) {
    if (meta.content !== null) haystacks.push(meta.content.toLowerCase());
  }
  // Inline script text carries runtime globals such as __NEXT_DATA__.
  for (const el of $("script:not([src])").toArray().slice(0, 40)) {
    haystacks.push(($(el).html() ?? "").slice(0, 4_000).toLowerCase());
  }

  const joined = haystacks.join("\n");
  for (const rule of FINGERPRINTS) {
    if (joined.includes(rule.needle)) {
      reasons.add(`fingerprint:${rule.vendor}:${rule.signal}`);
    }
  }
  for (const meta of metas) {
    if (meta.key !== "generator" || meta.content === null) continue;
    const lower = meta.content.toLowerCase();
    for (const [needle, vendor] of GENERATOR_VENDORS) {
      if (lower.includes(needle)) reasons.add(`fingerprint:${vendor}:generator`);
    }
  }
}

/* ----------------------------------------------------------------- helpers */

const LANDMARK_TAGS = [
  "main",
  "nav",
  "header",
  "footer",
  "aside",
  "article",
  "section",
  "form",
] as const;

const LANDMARK_ROLES = [
  "banner",
  "navigation",
  "main",
  "contentinfo",
  "complementary",
  "search",
  "region",
  "form",
] as const;

function countLandmarks($: ReturnType<typeof load>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const tag of LANDMARK_TAGS) out[tag] = $(tag).length;
  for (const role of LANDMARK_ROLES) out[`role=${role}`] = $(`[role="${role}"]`).length;
  out["skip-link"] = $('a[href^="#"]').length;
  return out;
}

function classifyLink(
  hrefRaw: string,
  resolved: string | null,
  origin: string,
): LinkFact["kind"] {
  const trimmed = hrefRaw.trim();
  if (trimmed.startsWith("#")) return "fragment";
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("mailto:")) return "mailto";
  if (lower.startsWith("tel:")) return "tel";
  if (resolved === null) return "other";
  return originOf(resolved) === origin ? "internal" : "external";
}

function splitTokens(value: string | undefined): string[] {
  if (value === undefined) return [];
  return value
    .split(/\s+/)
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.length > 0);
}

function parseDimension(value: string | undefined): number | null {
  if (value === undefined) return null;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : null;
}

function tagNameOf(el: unknown): string {
  const tag = (el as { tagName?: unknown }).tagName;
  return typeof tag === "string" ? tag.toLowerCase() : "unknown";
}

function countMatches(input: string, re: RegExp): number {
  let count = 0;
  for (const _ of input.matchAll(re)) count += 1;
  return count;
}

/** Minimal CSS identifier escaping for id/for lookups. */
function cssEscape(value: string): string {
  return value.replace(/["\\\]\[#.:>~+*^$|=()' ]/g, "\\$&");
}

function collectJsonLdTypes(value: JsonValue): string[] {
  const out = new Set<string>();
  const visit = (node: JsonValue, depth: number): void => {
    if (depth > 12 || node === null) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (typeof node !== "object") return;
    const record = node as { readonly [key: string]: JsonValue };
    const type = record["@type"];
    if (typeof type === "string") out.add(type);
    else if (Array.isArray(type)) {
      for (const t of type) if (typeof t === "string") out.add(t);
    }
    for (const key of Object.keys(record)) {
      if (key === "@type") continue;
      const child = record[key];
      if (child !== undefined) visit(child, depth + 1);
    }
  };
  visit(value, 0);
  return [...out].sort();
}

function emptyDom(
  input: ParseInput,
  documentKind: DomFacts["documentKind"],
  reasons: readonly string[],
): DomFacts {
  const a = anchor({
    observationId: input.observationId,
    jsonPointer: "/htmlLang/value",
    locator: null,
    excerpt: null,
  });
  return {
    parser: "parse5",
    documentKind,
    classificationReasons: [...reasons].sort(),
    htmlLang: { value: null, anchor: a },
    titles: [],
    metas: [],
    headings: [],
    links: [],
    images: [],
    scripts: [],
    stylesheets: [],
    forms: [],
    landmarks: {},
    ids: [],
    duplicateIds: [],
    jsonLd: [],
    text: { textContentChars: 0, wordCount: 0, excerpt: null },
    capsApplied: {
      links: false,
      images: false,
      scripts: false,
      forms: false,
      jsonLd: false,
    },
  };
}
