// src/lib/checks/discovery/robots.ts
// Catalog ROBOTS-001 (inventory), ROBOTS-002 (the blocker) and ROBOTS-003 (AI
// crawlers).
//
// Two rules govern this file.
//
// 1. A missing robots.txt means DEFAULT ALLOW. It is not a failure and it is not
//    a warning; ROBOTS-001 is `info` for exactly that reason.
// 2. `Disallow: /` only matters when the rule actually applies to the crawler in
//    question. `Disallow: /` under `User-agent: SemrushBot` says nothing about
//    Google. Group precedence — most specific matching group wins, groups
//    sharing the winning token merge, no match at all means no rules — is
//    resolved by A1's `matchGroup`/`isAllowed`, imported from the `@/lib/fetcher`
//    public entrypoint. We never reimplement it here.

import { resolveWeight } from "@/contracts/ruleset";
import { isAllowed, matchGroup } from "@/lib/fetcher";
import type { RobotsRules } from "@/lib/fetcher";
import type {
  CapabilityRequirement,
  CheckDefinition,
  CheckResult,
  EvidenceItem,
  FixPlan,
  JsonValue,
  ScanSnapshot,
} from "@/contracts/scanner";
import { readRobots } from "./robots-source";
import type { RobotsSource } from "./robots-source";
import {
  ambiguous,
  evidenceItem,
  failResult,
  gatedResult,
  listOf,
  passResult,
  pathAndQuery,
  plural,
  pointerAnchor,
  requirementOutcome,
  resourceAnchor,
  unknownResult,
} from "./shared";

const ROBOTS_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "robots", whenUnavailable: "UNKNOWN" },
];

/** The crawlers whose access to your pages decides whether you appear in search. */
const SEARCH_CRAWLERS: readonly { readonly token: string; readonly label: string }[] = [
  { token: "Googlebot", label: "Googlebot" },
  { token: "bingbot", label: "Bingbot" },
];

/** The crawlers that feed AI answer engines. Blocking them can be deliberate. */
const AI_CRAWLERS: readonly { readonly token: string; readonly label: string; readonly note: string }[] = [
  { token: "GPTBot", label: "GPTBot", note: "OpenAI's crawler; feeds ChatGPT's browsing and training corpus" },
  { token: "ClaudeBot", label: "ClaudeBot", note: "Anthropic's crawler for Claude" },
  { token: "PerplexityBot", label: "PerplexityBot", note: "Perplexity's search index" },
  { token: "Google-Extended", label: "Google-Extended", note: "controls use of your content in Gemini and AI Overviews, separately from Search" },
  { token: "CCBot", label: "CCBot", note: "Common Crawl, which many models are trained from" },
  { token: "Applebot-Extended", label: "Applebot-Extended", note: "Apple Intelligence" },
];

interface AgentVerdict {
  readonly label: string;
  readonly token: string;
  readonly allowed: boolean;
  readonly matchedAgents: readonly string[] | null;
  readonly ruleCount: number;
}

function verdictFor(rules: RobotsRules, token: string, path: string, label: string): AgentVerdict {
  const group = matchGroup(rules, token);
  return {
    label,
    token,
    allowed: isAllowed(rules, path, token),
    matchedAgents: group === null ? null : [...group.agents],
    ruleCount: group === null ? 0 : group.rules.length,
  };
}

function verdictJson(verdict: AgentVerdict): JsonValue {
  return {
    crawler: verdict.label,
    allowed: verdict.allowed,
    matchedGroup: verdict.matchedAgents === null ? null : verdict.matchedAgents.join(", "),
    rulesInMatchedGroup: verdict.ruleCount,
  };
}

/** The path we ask about: the page we actually scanned. */
function scannedPath(snapshot: Readonly<ScanSnapshot>): string {
  return pathAndQuery(snapshot.target.finalUrl ?? snapshot.job.normalizedUrl);
}

function sourceEvidence(snapshot: Readonly<ScanSnapshot>, source: RobotsSource): EvidenceItem {
  if (source.kind === "missing") {
    return evidenceItem(
      "url",
      "robots.txt",
      null,
      "A robots.txt fetch result",
      pointerAnchor(snapshot, "/resources/robots", "/robots.txt"),
    );
  }
  return evidenceItem(
    "url",
    "robots.txt",
    {
      url: source.resource.http.finalUrl,
      status: source.resource.http.status,
      exists: source.resource.exists,
      contentType: source.resource.http.contentType,
      bytes: source.resource.http.decodedBytes,
      parseErrors: [...source.resource.parseErrors],
      rulesRecoveredFrom: source.kind === "rules" ? source.via : null,
    },
    "A 200 text/plain robots.txt, or a 404 (which means default allow)",
    resourceAnchor(source.resource, "/resources/robots", source.resource.http.finalUrl),
  );
}

/* ================================================================== *
 * ROBOTS-001 — robots.txt inventory (info, weight 0)
 * ================================================================== */

const ROBOTS_INVENTORY_SHARED = {
  id: "seo.robots-txt",
  catalogId: "ROBOTS-001",
  pillar: "seo",
  severity: "info",
  title: "What your robots.txt says",
  whyItMatters:
    "robots.txt is the file crawlers read before anything else. Not having one is completely fine — it means \"crawl everything\", which is what most sites want. This is an inventory of what yours currently says, so nothing here can cost you points.",
} as const;

function evaluateRobotsInventory(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const outcome = requirementOutcome(snapshot, ROBOTS_REQUIREMENTS);
  if (outcome.kind !== "OK") {
    return gatedResult(
      snapshot,
      {
        ...ROBOTS_INVENTORY_SHARED,
        evidence: [],
        gatedSummary: "We could not fetch your robots.txt.",
      },
      outcome,
    );
  }

  const source = readRobots(snapshot);
  const evidence: EvidenceItem[] = [sourceEvidence(snapshot, source)];

  if (source.kind === "missing") {
    return unknownResult(snapshot, {
      ...ROBOTS_INVENTORY_SHARED,
      summary:
        "This scan holds no record of a robots.txt lookup, so we cannot tell you what yours says. We will not assume one way or the other.",
      evidence,
      gate: ambiguous(snapshot, "robots", "no robots.txt observation was recorded for this scan"),
    });
  }

  if (source.kind === "absent") {
    return passResult(snapshot, {
      ...ROBOTS_INVENTORY_SHARED,
      summary:
        "There is no robots.txt at your domain. That is the default, and it means every crawler is allowed everywhere — it is not a problem and does not need fixing. You only need the file when you want to keep crawlers out of something.",
      evidence,
    });
  }

  if (source.kind === "unreadable") {
    return unknownResult(snapshot, {
      ...ROBOTS_INVENTORY_SHARED,
      summary: `Your server returned a robots.txt but ${source.reason}.`,
      evidence,
      gate: ambiguous(snapshot, "robots", source.reason),
    });
  }

  const { rules } = source;
  const groupSummary = rules.groups.map((group) => ({
    userAgents: [...group.agents],
    allow: group.rules.filter((rule) => rule.type === "allow").length,
    disallow: group.rules.filter((rule) => rule.type === "disallow").length,
    crawlDelay: group.crawlDelay,
  }));

  evidence.push(
    evidenceItem(
      "text",
      "Parsed robots.txt groups",
      {
        groups: groupSummary,
        sitemaps: [...rules.sitemaps],
        unparsedLines: [...rules.unknownDirectives].slice(0, 10),
      },
      "An inventory only — no threshold is applied",
      resourceAnchor(source.resource, "/resources/robots/parsed", "/robots.txt"),
    ),
  );

  const parts: string[] = [];
  parts.push(
    rules.groups.length === 0
      ? "it contains no user-agent groups, so it imposes no restrictions"
      : `it declares ${rules.groups.length} user-agent ${plural(rules.groups.length, "group", "groups")} (${listOf(rules.groups.flatMap((group) => group.agents), 5)})`,
  );
  if (rules.sitemaps.length > 0) {
    parts.push(`and points at ${rules.sitemaps.length} ${plural(rules.sitemaps.length, "sitemap", "sitemaps")}`);
  } else {
    parts.push("and declares no Sitemap: line, which is a free way to help crawlers find your pages");
  }
  if (rules.unknownDirectives.length > 0) {
    parts.push(
      `${rules.unknownDirectives.length} ${plural(rules.unknownDirectives.length, "line was", "lines were")} not recognised and will be ignored by crawlers too`,
    );
  }

  return passResult(snapshot, {
    ...ROBOTS_INVENTORY_SHARED,
    summary: `Your robots.txt was served (HTTP ${source.resource.http.status}) and ${parts.join("; ")}. What those rules actually do to Google is checked separately.`,
    evidence,
  });
}

/* ================================================================== *
 * ROBOTS-002 — an applicable Disallow: / (blocker)
 * ================================================================== */

const DISALLOW_FIX: FixPlan = {
  summary: "Stop robots.txt telling search engines to stay off the whole site.",
  effort: "S",
  precheck: [
    "Open https://your-domain.com/robots.txt in a browser and read it. You are looking for a `Disallow: /` line under `User-agent: *` or under `User-agent: Googlebot`.",
    "Decide whether it is deliberate. A staging domain, an internal tool or a client preview is supposed to be closed — if that is what this is, stop here and mark the finding as intended.",
    "Find where the file comes from: public/robots.txt in a Vite/Lovable/Bolt project, app/robots.ts in Next.js, the SEO panel in Webflow or Framer. Some hosts also serve a default one until you add your own.",
  ],
  apply: [
    "Delete the `Disallow: /` line, or narrow it to the paths you actually want kept out (`Disallow: /admin/`, `Disallow: /api/`).",
    "If you only want to keep one crawler out, put the rule in that crawler's own group rather than under `User-agent: *`.",
    "Add a `Sitemap: https://your-domain.com/sitemap.xml` line while you are in there.",
    "Deploy.",
  ],
  verify: [
    "Re-fetch https://your-domain.com/robots.txt and confirm the blanket disallow is gone.",
    "In Google Search Console, open Settings → robots.txt report (or the URL Inspection tool) and confirm your home page is no longer reported as blocked.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Put the `Disallow: /` line back. Crawling stops again within a day or so, once crawlers re-read the file.",
  ],
  artifactKinds: ["robots_txt", "fix_prompt"],
};

const DISALLOW_SHARED = {
  id: "seo.robots-disallow-all",
  catalogId: "ROBOTS-002",
  pillar: "seo",
  severity: "blocker",
  title: "robots.txt lets search engines crawl the site",
  whyItMatters:
    "A blanket `Disallow: /` tells search engines not to fetch any page on the site. They stop crawling, existing results go stale and eventually vanish, and — because they can no longer read your pages — they cannot even see a noindex tag to act on. It is the single most effective way to be invisible, and it is almost always left over from a staging setup.",
} as const;

function evaluateDisallowAll(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const outcome = requirementOutcome(snapshot, ROBOTS_REQUIREMENTS);
  if (outcome.kind !== "OK") {
    return gatedResult(
      snapshot,
      {
        ...DISALLOW_SHARED,
        evidence: [],
        gatedSummary: "We could not fetch your robots.txt, so we cannot say whether it blocks search engines.",
      },
      outcome,
    );
  }

  const source = readRobots(snapshot);
  const evidence: EvidenceItem[] = [sourceEvidence(snapshot, source)];

  if (source.kind === "missing") {
    return unknownResult(snapshot, {
      ...DISALLOW_SHARED,
      summary:
        "This scan holds no record of a robots.txt lookup, so we will not claim either that you are blocked or that you are not. A blocker finding has to rest on evidence we actually hold.",
      evidence,
      gate: ambiguous(snapshot, "robots", "no robots.txt observation was recorded for this scan"),
    });
  }

  if (source.kind === "absent") {
    return passResult(snapshot, {
      ...DISALLOW_SHARED,
      summary:
        "There is no robots.txt on this domain, which means the default: every crawler may fetch every page. Nothing is blocking search engines here.",
      evidence,
    });
  }

  if (source.kind === "unreadable") {
    return unknownResult(snapshot, {
      ...DISALLOW_SHARED,
      summary: `Your server returned a robots.txt but ${source.reason}. We will not guess at a blocker, so read the file yourself at ${source.resource.http.finalUrl}.`,
      evidence,
      gate: ambiguous(snapshot, "robots", source.reason),
    });
  }

  const path = scannedPath(snapshot);
  const verdicts = SEARCH_CRAWLERS.map((crawler) =>
    verdictFor(source.rules, crawler.token, path, crawler.label),
  );
  const blocked = verdicts.filter((verdict) => !verdict.allowed);

  evidence.push(
    evidenceItem(
      "text",
      "Effective robots.txt rules for search crawlers",
      { path, crawlers: verdicts.map(verdictJson) },
      `Every search crawler allowed to fetch ${path}`,
      resourceAnchor(source.resource, "/resources/robots/parsed", "/robots.txt"),
    ),
  );

  if (blocked.length === 0) {
    const groups = verdicts
      .filter((verdict) => verdict.matchedAgents !== null)
      .map((verdict) => `${verdict.label} follows the "${verdict.matchedAgents?.join(", ") ?? ""}" group`);
    return passResult(snapshot, {
      ...DISALLOW_SHARED,
      summary: `Your robots.txt allows search engines to crawl ${path}. ${groups.length === 0 ? "No group in the file applies to Googlebot or Bingbot, which means no rules apply to them at all." : `${listOf(groups, 2)}, and neither is blocked.`} Any Disallow rules aimed at other bots do not affect search engines.`,
      evidence,
    });
  }

  const detail = blocked
    .map((verdict) => {
      const group = verdict.matchedAgents === null ? "no group" : `the "${verdict.matchedAgents.join(", ")}" group`;
      return `${verdict.label} is blocked by ${group}`;
    })
    .join("; ");

  return failResult(snapshot, {
    ...DISALLOW_SHARED,
    summary: `Your robots.txt forbids ${listOf(blocked.map((verdict) => verdict.label), 3)} from fetching ${path}: ${detail}. While that rule stands, this page cannot be crawled and will not appear in ${blocked.length === verdicts.length ? "search results" : `${blocked[0]?.label ?? "search"} results`}. If this is a staging domain or a deliberately private site, that is correct — mark it as intended.`,
    confirmation: "CONFIRMED",
    fix: DISALLOW_FIX,
    evidence,
  });
}

/* ================================================================== *
 * ROBOTS-003 — AI crawler rules (warning)
 * ================================================================== */

const AI_CRAWLER_FIX: FixPlan = {
  summary: "Decide, deliberately, which AI crawlers you let read your site — then say so in robots.txt.",
  effort: "S",
  precheck: [
    "Decide what you actually want. Letting these crawlers in makes it possible for ChatGPT, Claude, Perplexity and Google's AI Overviews to describe and cite you. Keeping them out protects your content from being used for training. Both are legitimate; you are choosing, not fixing.",
    "Check whether the rule currently in place was a decision or a default — a lot of hosts and templates ship a blanket AI block nobody chose.",
  ],
  apply: [
    "To let them in: remove the Disallow rules from the GPTBot / ClaudeBot / PerplexityBot / Google-Extended groups, or narrow them to the paths you want kept private.",
    "To keep them out on purpose: leave the rules exactly as they are and mark this finding as intended.",
    "Remember Google-Extended is separate from Googlebot — blocking it removes you from Gemini and AI Overviews without affecting ordinary search.",
    "Deploy.",
  ],
  verify: [
    "Re-fetch https://your-domain.com/robots.txt and read the groups back.",
    "Re-run the Preflight scan; this check will describe the new state.",
  ],
  rollback: ["Restore the previous robots.txt. These crawlers re-read it within a day."],
  artifactKinds: ["robots_txt", "fix_prompt"],
};

const AI_CRAWLER_SHARED = {
  id: "aeo.ai-crawler-rules",
  catalogId: "ROBOTS-003",
  pillar: "aeo",
  severity: "warning",
  title: "What you currently tell AI crawlers",
  whyItMatters:
    "An increasing share of the people looking for what you sell will ask an assistant rather than a search box. Those assistants can only describe and cite sites their crawlers were allowed to read. Blocking them is a perfectly reasonable choice — this check tells you which choice your robots.txt is currently making, so it is a decision rather than an accident.",
} as const;

function evaluateAiCrawlers(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const outcome = requirementOutcome(snapshot, ROBOTS_REQUIREMENTS);
  if (outcome.kind !== "OK") {
    return gatedResult(
      snapshot,
      {
        ...AI_CRAWLER_SHARED,
        evidence: [],
        gatedSummary: "We could not fetch your robots.txt, so we cannot report what it tells AI crawlers.",
      },
      outcome,
    );
  }

  const source = readRobots(snapshot);
  const evidence: EvidenceItem[] = [sourceEvidence(snapshot, source)];

  if (source.kind === "missing") {
    return unknownResult(snapshot, {
      ...AI_CRAWLER_SHARED,
      summary:
        "This scan holds no record of a robots.txt lookup, so we cannot report what you currently tell AI crawlers.",
      evidence,
      gate: ambiguous(snapshot, "robots", "no robots.txt observation was recorded for this scan"),
    });
  }

  if (source.kind === "absent") {
    return passResult(snapshot, {
      ...AI_CRAWLER_SHARED,
      summary:
        "There is no robots.txt on this domain, so every AI crawler is allowed by default — GPTBot, ClaudeBot, PerplexityBot, Google-Extended and the rest can all read your pages. If you would rather they did not, that is a robots.txt you need to add, not a defect to fix.",
      evidence,
    });
  }

  if (source.kind === "unreadable") {
    return unknownResult(snapshot, {
      ...AI_CRAWLER_SHARED,
      summary: `Your server returned a robots.txt but ${source.reason}, so we cannot report what it tells AI crawlers.`,
      evidence,
      gate: ambiguous(snapshot, "robots", source.reason),
    });
  }

  const path = scannedPath(snapshot);
  const verdicts = AI_CRAWLERS.map((crawler) =>
    verdictFor(source.rules, crawler.token, path, crawler.label),
  );
  const blocked = verdicts.filter((verdict) => !verdict.allowed);
  const allowed = verdicts.filter((verdict) => verdict.allowed);

  evidence.push(
    evidenceItem(
      "text",
      "Effective robots.txt rules for AI crawlers",
      {
        path,
        crawlers: verdicts.map((verdict, index) => ({
          ...(verdictJson(verdict) as Record<string, JsonValue>),
          whatItFeeds: AI_CRAWLERS[index]?.note ?? null,
        })),
      },
      "A deliberate decision, either way",
      resourceAnchor(source.resource, "/resources/robots/parsed", "/robots.txt"),
    ),
  );

  if (blocked.length === 0) {
    return passResult(snapshot, {
      ...AI_CRAWLER_SHARED,
      summary: `Your robots.txt lets all ${verdicts.length} of the AI crawlers we check fetch ${path}: ${listOf(verdicts.map((verdict) => verdict.label), 6)}. That means ChatGPT, Claude, Perplexity and Google's AI Overviews can read and cite this page. If you would rather they could not, add a group for them.`,
      evidence,
    });
  }

  return failResult(snapshot, {
    ...AI_CRAWLER_SHARED,
    summary: `Your robots.txt blocks ${listOf(blocked.map((verdict) => verdict.label), 6)} from ${path}${allowed.length > 0 ? `, while allowing ${listOf(allowed.map((verdict) => verdict.label), 4)}` : ""}. Those assistants therefore cannot read this page and will not cite it. Read that as a description, not a defect: if you blocked them on purpose, this is working, and you should mark it as intended. If you did not — a lot of templates and hosts ship this rule by default — it is worth deciding on rather than inheriting.`,
    confirmation: "INFERRED",
    fix: AI_CRAWLER_FIX,
    evidence,
  });
}

/* ================================================================== *
 * Definitions
 * ================================================================== */

export const robotsChecks: readonly CheckDefinition[] = [
  {
    id: "seo.robots-txt",
    version: 1,
    pillar: "seo",
    severity: "info",
    weight: resolveWeight("info"),
    requirements: ROBOTS_REQUIREMENTS,
    evaluate: evaluateRobotsInventory,
  },
  {
    id: "seo.robots-disallow-all",
    version: 1,
    pillar: "seo",
    severity: "blocker",
    weight: resolveWeight("blocker"),
    requirements: ROBOTS_REQUIREMENTS,
    evaluate: evaluateDisallowAll,
  },
  {
    id: "aeo.ai-crawler-rules",
    version: 1,
    pillar: "aeo",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: ROBOTS_REQUIREMENTS,
    evaluate: evaluateAiCrawlers,
  },
];
