/**
 * src/lib/fetcher/robots.ts
 *
 * robots.txt parsing and matching, per RFC 9309, with the de-facto extensions
 * every crawler implements (`Allow`, `*` wildcards, `$` anchors, `Sitemap`,
 * `Crawl-delay`).
 *
 * Pure and dependency-free. A2 (collectors) and the SEO checks import
 * `parseRobots` / `isAllowed` from `src/lib/fetcher` - this is the one
 * implementation, so a check can never disagree with what the fetcher did.
 *
 * The subtle part is group selection. `Disallow: /` under
 * `User-agent: SomeOtherBot` says nothing about us, and a parser that flattens
 * every rule into one list will refuse to crawl half the web. Most specific
 * matching group wins; only if nothing matches do we fall back to `*`.
 */

export type RobotsRuleType = "allow" | "disallow";

export interface RobotsRule {
  readonly type: RobotsRuleType;
  /** The raw path pattern, e.g. `/private/`, `/*.pdf$`. */
  readonly path: string;
}

export interface RobotsGroup {
  /** Lowercased product tokens this group applies to. */
  readonly agents: readonly string[];
  readonly rules: readonly RobotsRule[];
  readonly crawlDelay: number | null;
}

export interface RobotsRules {
  readonly groups: readonly RobotsGroup[];
  readonly sitemaps: readonly string[];
  /** True when the file contained at least one usable group. */
  readonly hasGroups: boolean;
  /** Lines we could not interpret. Useful evidence, never a failure. */
  readonly unknownDirectives: readonly string[];
}

export const EMPTY_ROBOTS: RobotsRules = {
  groups: [],
  sitemaps: [],
  hasGroups: false,
  unknownDirectives: [],
};

/* -------------------------------------------------------------------------
 * Parsing
 * ---------------------------------------------------------------------- */

export function parseRobots(text: string): RobotsRules {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  const unknownDirectives: string[] = [];

  let agents: string[] = [];
  let rules: RobotsRule[] = [];
  let crawlDelay: number | null = null;
  // Consecutive user-agent lines accumulate into one group. The first rule
  // line closes the agent list; the next user-agent line starts a new group.
  let collectingAgents = false;

  const flush = (): void => {
    if (agents.length > 0) {
      groups.push({ agents: [...agents], rules: [...rules], crawlDelay });
    }
    agents = [];
    rules = [];
    crawlDelay = null;
  };

  for (const rawLine of splitLines(text)) {
    const line = stripComment(rawLine).trim();
    if (line === "") continue;

    const colon = line.indexOf(":");
    if (colon <= 0) {
      unknownDirectives.push(line.slice(0, 120));
      continue;
    }
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    switch (field) {
      case "user-agent":
      case "useragent": {
        if (!collectingAgents) {
          flush();
          collectingAgents = true;
        }
        const token = value.toLowerCase();
        if (token !== "") agents.push(token);
        break;
      }
      case "allow":
      case "disallow": {
        collectingAgents = false;
        if (agents.length === 0) {
          // A rule with no preceding user-agent line belongs to no group.
          // Silently dropping it is what every real crawler does.
          unknownDirectives.push(line.slice(0, 120));
          break;
        }
        // `Disallow:` with an empty value imposes no restriction at all.
        if (field === "disallow" && value === "") break;
        if (!value.startsWith("/") && !value.startsWith("*")) {
          unknownDirectives.push(line.slice(0, 120));
          break;
        }
        rules.push({ type: field === "allow" ? "allow" : "disallow", path: value });
        break;
      }
      case "crawl-delay": {
        collectingAgents = false;
        const parsed = Number(value);
        if (Number.isFinite(parsed) && parsed >= 0) crawlDelay = parsed;
        break;
      }
      case "sitemap": {
        // Sitemap is a file-level directive, not part of any group, and does
        // not close the current agent list.
        if (value !== "") sitemaps.push(value);
        break;
      }
      default:
        unknownDirectives.push(line.slice(0, 120));
        break;
    }
  }
  flush();

  return {
    groups,
    sitemaps,
    hasGroups: groups.length > 0,
    unknownDirectives,
  };
}

function splitLines(text: string): string[] {
  const withoutBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return withoutBom.split(/\r\n|\r|\n/);
}

function stripComment(line: string): string {
  const hash = line.indexOf("#");
  return hash < 0 ? line : line.slice(0, hash);
}

/* -------------------------------------------------------------------------
 * Group selection
 * ---------------------------------------------------------------------- */

/**
 * The product token we match on. `PreflightBot/1.0 (+https://...)` becomes
 * `preflightbot`.
 */
export function productToken(userAgent: string): string {
  const head = userAgent.trim().split(/[\s/]/)[0] ?? "";
  return head.toLowerCase();
}

interface GroupMatch {
  readonly group: RobotsGroup;
  readonly specificity: number;
}

function specificityFor(agentValue: string, token: string): number {
  if (agentValue === "*") return 0;
  // Google's long-standing behaviour: the robots.txt value matches when it is
  // a case-insensitive prefix of the crawler's product token, so `preflight`
  // catches `preflightbot`. Longer value means more specific.
  if (token === agentValue) return agentValue.length + 1;
  if (token.startsWith(agentValue)) return agentValue.length;
  return -1;
}

/**
 * The group (or merged groups) that applies to `userAgent`. Groups sharing the
 * winning token are merged, per RFC 9309 section 2.2.1. Returns null when the
 * file has no group for us at all - which means "no rules", i.e. allowed.
 */
export function matchGroup(rules: RobotsRules | null, userAgent: string): RobotsGroup | null {
  if (rules === null || rules.groups.length === 0) return null;
  const token = productToken(userAgent);

  let best = -1;
  for (const group of rules.groups) {
    for (const agent of group.agents) {
      const score = specificityFor(agent, token);
      if (score > best) best = score;
    }
  }
  if (best < 0) return null;

  const matched: GroupMatch[] = [];
  for (const group of rules.groups) {
    for (const agent of group.agents) {
      if (specificityFor(agent, token) === best) {
        matched.push({ group, specificity: best });
        break;
      }
    }
  }
  if (matched.length === 0) return null;
  if (matched.length === 1) {
    const only = matched[0];
    return only === undefined ? null : only.group;
  }

  const mergedRules: RobotsRule[] = [];
  const mergedAgents: string[] = [];
  let mergedDelay: number | null = null;
  for (const { group } of matched) {
    mergedRules.push(...group.rules);
    mergedAgents.push(...group.agents);
    if (group.crawlDelay !== null) {
      mergedDelay = mergedDelay === null ? group.crawlDelay : Math.max(mergedDelay, group.crawlDelay);
    }
  }
  return { agents: mergedAgents, rules: mergedRules, crawlDelay: mergedDelay };
}

export function crawlDelayFor(rules: RobotsRules | null, userAgent: string): number | null {
  return matchGroup(rules, userAgent)?.crawlDelay ?? null;
}

/* -------------------------------------------------------------------------
 * Path matching
 * ---------------------------------------------------------------------- */

/**
 * Percent-decode the octets that are unreserved anyway, and uppercase the
 * hex of the ones that are not, so `/a%2Fb` and `/a%2fb` compare equal while
 * `%2F` never silently becomes a path separator.
 */
function normalizePath(path: string): string {
  let out = "";
  for (let i = 0; i < path.length; i += 1) {
    const char = path[i];
    if (char !== "%" || i + 2 >= path.length) {
      out += char ?? "";
      continue;
    }
    const hex = path.slice(i + 1, i + 3);
    if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
      out += char;
      continue;
    }
    const code = Number.parseInt(hex, 16);
    const decoded = String.fromCharCode(code);
    if (/[A-Za-z0-9\-._~]/.test(decoded)) {
      out += decoded;
    } else {
      out += `%${hex.toUpperCase()}`;
    }
    i += 2;
  }
  return out;
}

function patternToRegExp(pattern: string): RegExp {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  let source = "^";
  for (const char of normalizePath(body)) {
    if (char === "*") {
      source += "[\\s\\S]*";
    } else {
      source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  if (anchored) source += "$";
  return new RegExp(source);
}

const patternCache = new Map<string, RegExp>();

function compiled(pattern: string): RegExp {
  const cached = patternCache.get(pattern);
  if (cached !== undefined) return cached;
  const regex = patternToRegExp(pattern);
  // Bounded so a hostile robots.txt with thousands of distinct rules cannot
  // grow this map without limit across a long-lived worker.
  if (patternCache.size > 2000) patternCache.clear();
  patternCache.set(pattern, regex);
  return regex;
}

/**
 * Is `path` (a path + optional query, e.g. `/docs?x=1`) crawlable by
 * `userAgent`?
 *
 * Absent rules mean allowed. A group that does not apply to us is ignored
 * entirely - that is the whole point of the group machinery.
 */
export function isAllowed(
  rules: RobotsRules | null,
  path: string,
  userAgent: string,
): boolean {
  const group = matchGroup(rules, userAgent);
  if (group === null || group.rules.length === 0) return true;

  const target = normalizePath(startsWithSlash(path));

  let bestAllow = -1;
  let bestDisallow = -1;
  for (const rule of group.rules) {
    if (!compiled(rule.path).test(target)) continue;
    // Longest matching pattern wins; wildcards count as their literal
    // characters, matching Google's reference parser.
    const length = rule.path.length;
    if (rule.type === "allow") {
      if (length > bestAllow) bestAllow = length;
    } else if (length > bestDisallow) {
      bestDisallow = length;
    }
  }

  if (bestDisallow < 0) return true;
  // Longest match wins; a tie goes to Allow (RFC 9309 section 2.2.2).
  return bestAllow >= bestDisallow;
}

function startsWithSlash(path: string): string {
  if (path === "") return "/";
  if (path.startsWith("/")) return path;
  // Accept a full URL for convenience; only its path + query is matched.
  try {
    const url = new URL(path);
    return `${url.pathname}${url.search}`;
  } catch {
    return `/${path}`;
  }
}
