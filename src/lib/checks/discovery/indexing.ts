// src/lib/checks/discovery/indexing.ts
//
// Reading "may a search engine index this page?" out of one fetched response.
//
// Two places carry the answer and both are honoured: the `X-Robots-Tag`
// response header and `<meta name="robots">` (plus its per-crawler variants).
// Shared by SEO-001 on the home page and LINK-004 on sampled pages.
//
// Pure. No I/O, no clock, no randomness.

import type { Anchor, JsonValue, PageObservation } from "@/contracts/scanner";
import { collapse, headerValuesOf, observationAnchor, regionOf } from "./shared";
import type { Region } from "./shared";

/**
 * Directive names that may legally appear in an `X-Robots-Tag` value. Used to
 * tell a leading user-agent qualifier (`googlebot: noindex`) apart from a
 * directive that simply happens to contain a colon (`max-snippet:-1`).
 */
const DIRECTIVE_NAMES: readonly string[] = [
  "all",
  "index",
  "noindex",
  "follow",
  "nofollow",
  "none",
  "noarchive",
  "nosnippet",
  "noimageindex",
  "nocache",
  "notranslate",
  "noodp",
  "noyaca",
  "indexifembedded",
  "max-snippet",
  "max-image-preview",
  "max-video-preview",
  "unavailable_after",
];

/**
 * Meta names and `X-Robots-Tag` qualifiers that steer a *search* crawler. A
 * directive addressed to some other bot tells us nothing about Google.
 */
const SEARCH_AGENTS: readonly string[] = [
  "robots",
  "google",
  "googlebot",
  "googlebot-news",
  "googlebot-image",
  "bing",
  "bingbot",
  "msnbot",
  "slurp",
  "duckduckbot",
  "yandex",
  "yandexbot",
  "applebot",
  "baiduspider",
];

export interface IndexingDirective {
  readonly source: "header" | "meta";
  /** `*` when the directive carries no user-agent qualifier. */
  readonly agent: string;
  readonly tokens: readonly string[];
  readonly raw: string;
  /** Only meaningful for `source: "meta"`. */
  readonly region: Region;
  readonly appliesToSearchEngines: boolean;
  readonly anchor: Anchor;
}

export interface IndexingFacts {
  readonly directives: readonly IndexingDirective[];
  /** Directives that tell a search engine not to index this page. */
  readonly blocking: readonly IndexingDirective[];
  /** True when we read the served HTML as well as the headers. */
  readonly sawMarkup: boolean;
}

function isNoindex(tokens: readonly string[]): boolean {
  return tokens.some((token) => token === "noindex" || token === "none");
}

function splitTokens(value: string): readonly string[] {
  return value
    .split(",")
    .map((token) => collapse(token).toLowerCase())
    .filter((token) => token !== "");
}

/**
 * `noindex` / `googlebot: noindex, nofollow` / `max-snippet:-1, noindex`.
 * Returns the agent qualifier (or `*`) and the directive tokens.
 */
export function parseRobotsHeaderValue(value: string): {
  readonly agent: string;
  readonly tokens: readonly string[];
} {
  const trimmed = collapse(value);
  const colon = trimmed.indexOf(":");
  if (colon > 0) {
    const candidate = trimmed.slice(0, colon).trim().toLowerCase();
    if (!DIRECTIVE_NAMES.includes(candidate) && /^[a-z0-9._*-]+$/u.test(candidate)) {
      return { agent: candidate, tokens: splitTokens(trimmed.slice(colon + 1)) };
    }
  }
  return { agent: "*", tokens: splitTokens(trimmed) };
}

function appliesToSearch(agent: string): boolean {
  if (agent === "*") return true;
  return SEARCH_AGENTS.includes(agent.toLowerCase());
}

/**
 * Every indexing directive we can see on one fetched page.
 *
 * Honest limits, stated wherever this is reported: we read the HTML the server
 * sent, so a tag a script adds or removes in the browser is invisible to us,
 * and a tag we did see is reported with its position rather than assumed to be
 * in `<head>`.
 */
export function readIndexing(page: PageObservation, pointerBase: string): IndexingFacts {
  const directives: IndexingDirective[] = [];

  const headerName = "x-robots-tag";
  const headerValues = headerValuesOf(page.http, headerName);
  headerValues.forEach((value, index) => {
    const { agent, tokens } = parseRobotsHeaderValue(value);
    if (tokens.length === 0) return;
    directives.push({
      source: "header",
      agent,
      tokens,
      raw: collapse(value),
      region: "unknown",
      appliesToSearchEngines: appliesToSearch(agent),
      anchor: observationAnchor(
        page.id,
        `${pointerBase}/http/headers/${headerName}/${index}`,
        `${headerName} response header`,
        { text: collapse(value).slice(0, 1024), truncated: false, sourceSha256: page.http.bodySha256 },
      ),
    });
  });

  const dom = page.dom;
  if (dom !== null) {
    dom.metas.forEach((meta, index) => {
      if (meta.attribute !== "name") return;
      const key = meta.key.trim().toLowerCase();
      if (!SEARCH_AGENTS.includes(key)) return;
      const tokens = splitTokens(meta.content ?? "");
      if (tokens.length === 0) return;
      directives.push({
        source: "meta",
        agent: key === "robots" ? "*" : key,
        tokens,
        raw: `<meta name="${meta.key}" content="${collapse(meta.content)}">`,
        region: regionOf(meta.anchor),
        appliesToSearchEngines: true,
        anchor: meta.anchor.locator === null
          ? observationAnchor(page.id, `${pointerBase}/dom/metas/${index}`, `meta[name="${meta.key}"]`)
          : meta.anchor,
      });
    });
  }

  const blocking = directives.filter(
    (directive) => directive.appliesToSearchEngines && isNoindex(directive.tokens),
  );

  return { directives, blocking, sawMarkup: dom !== null };
}

export function directiveJson(directive: IndexingDirective): JsonValue {
  return {
    source: directive.source,
    agent: directive.agent,
    directives: [...directive.tokens],
    position: directive.source === "meta" ? directive.region : "response header",
    raw: directive.raw,
  };
}
