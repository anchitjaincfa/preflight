// src/lib/checks/discovery/robots-source.ts
//
// One place that turns `snapshot.resources.robots` into rules A1's matcher can
// answer questions about.
//
// COMMANDMENT 6: robots parsing and matching come from the `@/lib/fetcher`
// public entrypoint and nowhere else. We never reimplement group precedence
// here — a check that disagreed with the fetcher about "may we crawl this"
// would be worse than no check at all.
//
// `ResourceObservation.parsed` is contract-typed as an opaque JsonValue, so the
// readers below are deliberately tolerant: several recognised shapes, and an
// explicit "unreadable" outcome that makes the calling check return UNKNOWN
// instead of guessing.

import { EMPTY_ROBOTS, parseRobots } from "@/lib/fetcher";
import type { RobotsGroup, RobotsRule, RobotsRules } from "@/lib/fetcher";
import type { JsonValue, ResourceObservation, ScanSnapshot } from "@/contracts/scanner";
import { asArray, asObject, resourceExists } from "./shared";

export type RobotsSource =
  /** We never fetched robots.txt at all. */
  | { readonly kind: "missing" }
  /** We fetched it and the server did not serve one. Default allow. */
  | { readonly kind: "absent"; readonly resource: ResourceObservation<JsonValue> }
  /** We have rules we can reason about. */
  | {
      readonly kind: "rules";
      readonly rules: RobotsRules;
      /** How we recovered them, for the evidence trail. */
      readonly via: "collector-parse" | "collector-groups" | "excerpt";
      readonly resource: ResourceObservation<JsonValue>;
    }
  /** We have the file but not in a shape we can interpret. */
  | {
      readonly kind: "unreadable";
      readonly reason: string;
      readonly resource: ResourceObservation<JsonValue>;
    };

export function readRobots(snapshot: Readonly<ScanSnapshot>): RobotsSource {
  const resource = snapshot.resources.robots;
  if (resource === null) return { kind: "missing" };
  if (!resourceExists(resource)) return { kind: "absent", resource };

  const parsed = resource.parsed;

  // 1. The collector stores A1's own parse under `providerParsed`.
  const provider = coerceRules(fieldValue(parsed, "providerParsed"));
  if (provider !== null) return { kind: "rules", rules: provider, via: "collector-parse", resource };

  // 2. Or the parsed value is itself in A1's shape.
  const direct = coerceRules(parsed);
  if (direct !== null) return { kind: "rules", rules: direct, via: "collector-parse", resource };

  // 3. Or it is the collector's own group shape; re-serialise and let A1 parse
  //    it, so the matching semantics stay A1's.
  const rebuilt = fromCollectorGroups(parsed);
  if (rebuilt !== null) return { kind: "rules", rules: rebuilt, via: "collector-groups", resource };

  // 4. Last resort: the stored excerpt, but only when it is the whole file.
  const excerpt = resource.excerpt;
  if (excerpt !== null && !excerpt.truncated && excerpt.text.trim() !== "") {
    return { kind: "rules", rules: parseRobots(excerpt.text), via: "excerpt", resource };
  }

  // An empty served robots.txt is a real, readable file that imposes nothing.
  if (excerpt !== null && !excerpt.truncated && excerpt.text.trim() === "") {
    return { kind: "rules", rules: EMPTY_ROBOTS, via: "excerpt", resource };
  }

  return {
    kind: "unreadable",
    reason:
      "we fetched robots.txt but could not recover its rules from the stored evidence, so we will not guess whether it blocks anyone",
    resource,
  };
}

/** Sitemap URLs declared by robots.txt, wherever the collector recorded them. */
export function robotsDeclaredSitemaps(source: RobotsSource): readonly string[] {
  if (source.kind === "missing") return [];
  if (source.kind === "rules" && source.rules.sitemaps.length > 0) return source.rules.sitemaps;
  const list = asArray(fieldValue(source.resource.parsed, "sitemaps"));
  if (list === null) return [];
  return list.filter((item): item is string => typeof item === "string" && item.trim() !== "");
}

/* ------------------------------------------------------------------ *
 * Shape readers
 * ------------------------------------------------------------------ */

function fieldValue(value: JsonValue | null, key: string): JsonValue | null {
  const object = asObject(value);
  if (object === null) return null;
  return object[key] ?? null;
}

/** Strictly validate A1's `RobotsRules` shape before handing it to the matcher. */
function coerceRules(value: JsonValue | null): RobotsRules | null {
  const object = asObject(value);
  if (object === null) return null;
  const rawGroups = asArray(object["groups"]);
  if (rawGroups === null) return null;

  const groups: RobotsGroup[] = [];
  for (const rawGroup of rawGroups) {
    const group = asObject(rawGroup);
    if (group === null) return null;
    const agents = asArray(group["agents"]);
    const rules = asArray(group["rules"]);
    if (agents === null || rules === null) return null;
    const parsedRules: RobotsRule[] = [];
    for (const rawRule of rules) {
      const rule = asObject(rawRule);
      if (rule === null) return null;
      const type = rule["type"];
      const path = rule["path"];
      if ((type !== "allow" && type !== "disallow") || typeof path !== "string") return null;
      parsedRules.push({ type, path });
    }
    const delay = group["crawlDelay"];
    groups.push({
      agents: agents.filter((agent): agent is string => typeof agent === "string"),
      rules: parsedRules,
      crawlDelay: typeof delay === "number" && Number.isFinite(delay) ? delay : null,
    });
  }

  const sitemaps = asArray(object["sitemaps"]) ?? [];
  const unknown = asArray(object["unknownDirectives"]) ?? [];
  return {
    groups,
    sitemaps: sitemaps.filter((item): item is string => typeof item === "string"),
    hasGroups: groups.length > 0,
    unknownDirectives: unknown.filter((item): item is string => typeof item === "string"),
  };
}

/**
 * The collector's own group shape (`{ userAgents, allow, disallow, crawlDelay }`).
 * We rebuild a robots.txt from it and run A1's parser over that, rather than
 * translating rule precedence ourselves.
 */
function fromCollectorGroups(value: JsonValue | null): RobotsRules | null {
  const object = asObject(value);
  if (object === null) return null;
  const rawGroups = asArray(object["groups"]);
  if (rawGroups === null) return null;

  const lines: string[] = [];
  let sawGroup = false;
  for (const rawGroup of rawGroups) {
    const group = asObject(rawGroup);
    if (group === null) return null;
    const agents = asArray(group["userAgents"]);
    if (agents === null) return null;
    const allow = asArray(group["allow"]) ?? [];
    const disallow = asArray(group["disallow"]) ?? [];
    let wrote = false;
    for (const agent of agents) {
      if (typeof agent !== "string" || !safeValue(agent)) continue;
      lines.push(`User-agent: ${agent}`);
      wrote = true;
    }
    if (!wrote) continue;
    sawGroup = true;
    for (const path of disallow) {
      if (typeof path === "string" && safeValue(path)) lines.push(`Disallow: ${path}`);
    }
    for (const path of allow) {
      if (typeof path === "string" && safeValue(path)) lines.push(`Allow: ${path}`);
    }
    const delay = group["crawlDelay"];
    if (typeof delay === "number" && Number.isFinite(delay)) lines.push(`Crawl-delay: ${delay}`);
  }

  for (const sitemap of asArray(object["sitemaps"]) ?? []) {
    if (typeof sitemap === "string" && safeValue(sitemap)) lines.push(`Sitemap: ${sitemap}`);
  }

  if (!sawGroup && lines.length === 0) return null;
  return parseRobots(lines.join("\n"));
}

/** A value carrying a newline or a comment marker cannot be re-serialised faithfully. */
function safeValue(value: string): boolean {
  return !/[\r\n#]/u.test(value);
}
