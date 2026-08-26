// src/lib/checks/experience/mobile.ts
// Catalog MOB-001.
//
// A viewport meta tag either exists in the served <head> or it does not, and its
// content either allows sane zooming or blocks it. Both are facts we can read.
// Whether the layout actually reflows on a phone is NOT something HTML can tell
// us — that is a manual task (see ./manual.ts).

import { resolveWeight } from "@/contracts/ruleset";
import type { CheckDefinition, CheckResult, FixPlan, JsonValue, ScanSnapshot } from "@/contracts/scanner";
import {
  HEAD_REQUIREMENTS,
  evidenceItem,
  failResult,
  findMeta,
  gatedResult,
  htmlContext,
  normText,
  passResult,
  pointerAnchor,
} from "./shared";

function parseViewport(content: string): ReadonlyMap<string, string> {
  const pairs = new Map<string, string>();
  for (const part of content.split(",")) {
    const [rawKey, rawValue] = part.split("=");
    if (rawKey === undefined || rawValue === undefined) continue;
    pairs.set(normText(rawKey), normText(rawValue));
  }
  return pairs;
}

const VIEWPORT_FIX: FixPlan = {
  summary:
    'Put <meta name="viewport" content="width=device-width, initial-scale=1"> in the <head> and let people zoom.',
  effort: "XS",
  precheck: [
    "Find the file that renders your <head>: app/layout.tsx in Next.js, index.html in a Vite or Lovable project, the site settings panel in Webflow or Framer.",
    "Check whether a viewport tag is already there with different content, so you replace rather than duplicate it.",
  ],
  apply: [
    'Add or replace the tag with: <meta name="viewport" content="width=device-width, initial-scale=1">.',
    "Do not add user-scalable=no or maximum-scale=1 — those stop people pinching to zoom.",
    "Deploy.",
  ],
  verify: [
    "Open the page on a phone. Text should be readable without zooming, and pinch-to-zoom should still work.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Remove the tag you added. The page returns to its previous desktop-width behaviour on mobile."],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

function evaluateViewportMeta(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "mobile.viewport-meta",
    catalogId: "MOB-001",
    pillar: "mobile",
    severity: "critical",
    title: "Mobile viewport is configured",
    whyItMatters:
      "Without a viewport tag a phone renders your page at desktop width and shrinks it, so your text arrives about a third of its intended size and visitors leave. Most of your traffic is on a phone, so this is usually the single most expensive tag to be missing.",
  } as const;

  const context = htmlContext(snapshot, { needsBody: false });
  if (!context.ok) {
    return gatedResult(
      snapshot,
      { ...shared, evidence: [], gatedSummary: "We could not read this page's viewport tag." },
      context.outcome,
    );
  }
  const { dom } = context;

  const meta = findMeta(dom, "name", "viewport");
  if (meta === null || meta.content === null || normText(meta.content).length === 0) {
    return failResult(snapshot, {
      ...shared,
      summary:
        'There is no <meta name="viewport"> tag in the page head, so phones will render the page at desktop width and scale it down.',
      confirmation: "CONFIRMED",
      fix: VIEWPORT_FIX,
      evidence: [
        evidenceItem(
          "element",
          "Viewport meta tag",
          meta === null ? null : meta.content,
          'content="width=device-width, initial-scale=1"',
          meta?.anchor ?? pointerAnchor(snapshot, "/root/dom/metas", 'meta[name="viewport"]'),
        ),
      ],
    });
  }

  const content = meta.content;
  const parsed = parseViewport(content);
  const width = parsed.get("width") ?? "";
  const userScalable = parsed.get("user-scalable") ?? "";
  const maximumScale = Number.parseFloat(parsed.get("maximum-scale") ?? "");

  const problems: string[] = [];
  if (width !== "device-width") {
    problems.push(
      width === ""
        ? "it does not set width=device-width, so the page is not sized to the phone's screen"
        : `it sets width=${width} instead of width=device-width, which pins the layout to a fixed width`,
    );
  }
  if (userScalable === "no" || userScalable === "0") {
    problems.push("it sets user-scalable=no, which stops people pinching to zoom");
  }
  if (Number.isFinite(maximumScale) && maximumScale < 2) {
    problems.push(`it caps zoom at ${maximumScale}x, which stops people enlarging small text`);
  }

  const observed: JsonValue = {
    content,
    width: width === "" ? null : width,
    userScalable: userScalable === "" ? null : userScalable,
    maximumScale: Number.isFinite(maximumScale) ? maximumScale : null,
  };

  const evidence = [
    evidenceItem(
      "element",
      "Viewport meta tag",
      observed,
      'width=device-width, initial-scale=1, and zoom left unrestricted',
      meta.anchor,
    ),
  ];

  if (problems.length > 0) {
    return failResult(snapshot, {
      ...shared,
      summary: `The viewport tag is present but ${problems.join("; and ")}. We cannot tell from HTML whether the layout itself is responsive — check that on a real phone.`,
      confirmation: "CONFIRMED",
      fix: VIEWPORT_FIX,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The page sets width=device-width and leaves zooming available (content="${content}"). That is the tag doing its job; it does not prove the layout actually reflows on a small screen — open the site on a phone to confirm that.`,
    evidence,
  });
}

export const mobileChecks: readonly CheckDefinition[] = [
  {
    id: "mobile.viewport-meta",
    version: 1,
    pillar: "mobile",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: HEAD_REQUIREMENTS,
    evaluate: evaluateViewportMeta,
  },
];
