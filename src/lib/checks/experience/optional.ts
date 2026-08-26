// src/lib/checks/experience/optional.ts
// Catalog PSI-001 .. PSI-011 and LLM-001 .. LLM-005 — the optional-provider checks.
//
// Two rules govern this whole file:
//
//  1. When the provider was not available — no key configured, or the call
//     failed — every check here returns UNKNOWN with evidenceMode "OPTIONAL"
//     and a gate that names the reason. Never a PASS. Never a number we made up.
//  2. Every LLM check is `info` with weight 0 and can never move the numeric
//     score. It is commentary, recorded with the model and prompt hash that
//     produced it.
//
// Lab data and field data are labelled distinctly throughout: a Lighthouse lab
// run on a Google machine is not your users' experience.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CapabilityRequirement,
  CheckDefinition,
  CheckResult,
  FixPlan,
  Gate,
  JsonValue,
  Pillar,
  ScanSnapshot,
  Severity,
} from "@/contracts/scanner";
import {
  evidenceItem,
  failResult,
  notApplicableResult,
  passResult,
  pointerAnchor,
  prerequisiteGate,
  unknownResult,
} from "./shared";

/* ------------------------------------------------------------------ *
 * Provider availability
 * ------------------------------------------------------------------ */

const PSI_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "psi", whenUnavailable: "UNKNOWN" },
];
const LLM_REQUIREMENTS: readonly CapabilityRequirement[] = [
  { capability: "llm", whenUnavailable: "UNKNOWN" },
];

type PsiBlock = NonNullable<ScanSnapshot["optional"]["psi"]>;
type LlmBlock = NonNullable<ScanSnapshot["optional"]["llm"]>;

function providerGate(snapshot: Readonly<ScanSnapshot>, capability: "psi" | "llm"): Gate {
  const status = snapshot.capabilities[capability];
  const reason = status.state === "UNAVAILABLE" ? status.reason : "OPTIONAL_KEY_MISSING";
  return prerequisiteGate([{ capability, state: status.state, reason }]);
}

const PSI_UNAVAILABLE_SUMMARY =
  "PageSpeed Insights did not run for this scan, so we have no measurement to show you. We would rather show you nothing than a number we invented.";

const LLM_UNAVAILABLE_SUMMARY =
  "The optional AI review did not run for this scan, so there is no commentary here. This never affects your score either way.";

function psiUnavailable(
  snapshot: Readonly<ScanSnapshot>,
  init: {
    readonly id: `${Pillar}.${string}`;
    readonly catalogId: string;
    readonly pillar: Pillar;
    readonly severity: Severity;
    readonly title: string;
    readonly whyItMatters: string;
  },
): CheckResult {
  const gate = providerGate(snapshot, "psi");
  return unknownResult(snapshot, {
    ...init,
    weight: resolveWeight(init.severity),
    evidenceMode: "OPTIONAL",
    summary: PSI_UNAVAILABLE_SUMMARY,
    gate,
    evidence: [
      evidenceItem(
        "provider",
        "PageSpeed Insights availability",
        gate.unmet.map((entry) => ({ capability: entry.capability, state: entry.state, reason: entry.reason })),
        "A completed PageSpeed Insights run for this URL",
        pointerAnchor(snapshot, "/optional/psi"),
      ),
    ],
  });
}

function psiBlock(snapshot: Readonly<ScanSnapshot>): PsiBlock | null {
  if (snapshot.capabilities.psi.state !== "AVAILABLE") return null;
  return snapshot.optional.psi;
}

/* ------------------------------------------------------------------ *
 * Metric lookup
 * ------------------------------------------------------------------ */

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/gu, "");
}

interface MetricHit {
  readonly key: string;
  readonly value: number;
}

/**
 * PSI metric keys are produced by the collector, so we match generously:
 * exact key first, then a punctuation- and case-insensitive match. A metric we
 * cannot find is absent, never zero.
 */
function readMetric(psi: PsiBlock, candidates: readonly string[]): MetricHit | null {
  for (const candidate of candidates) {
    const direct = psi.metrics[candidate];
    if (typeof direct === "number" && Number.isFinite(direct)) {
      return { key: candidate, value: direct };
    }
  }
  const normalized = new Map<string, MetricHit>();
  for (const [key, value] of Object.entries(psi.metrics)) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const slug = normalizeKey(key);
    if (!normalized.has(slug)) normalized.set(slug, { key, value });
  }
  for (const candidate of candidates) {
    const hit = normalized.get(normalizeKey(candidate));
    if (hit !== undefined) return hit;
  }
  return null;
}

/** LCP is the one metric where seconds vs milliseconds is unambiguous: no page paints in under 60 ms. */
function secondsOrMillisToMillis(value: number): number {
  return value <= 60 ? value * 1000 : value;
}

function formatMillis(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
}

function formatKib(bytes: number): string {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(2)} MiB` : `${Math.round(bytes / 1024)} KiB`;
}

function missingMetricResult(
  snapshot: Readonly<ScanSnapshot>,
  init: {
    readonly id: `${Pillar}.${string}`;
    readonly catalogId: string;
    readonly pillar: Pillar;
    readonly severity: Severity;
    readonly title: string;
    readonly whyItMatters: string;
    readonly metricLabel: string;
  },
): CheckResult {
  return unknownResult(snapshot, {
    ...init,
    weight: resolveWeight(init.severity),
    evidenceMode: "OPTIONAL",
    summary: `PageSpeed Insights ran, but it did not report ${init.metricLabel} for this page, so there is nothing to compare against the threshold.`,
    gate: prerequisiteGate([
      {
        capability: "psi",
        state: snapshot.capabilities.psi.state,
        reason: `PageSpeed Insights returned no value for ${init.metricLabel}`,
      },
    ]),
    evidence: [
      evidenceItem(
        "provider",
        "Metric availability",
        { metric: init.metricLabel, reportedMetrics: Object.keys(psiBlock(snapshot)?.metrics ?? {}).slice(0, 20) },
        `A numeric value for ${init.metricLabel}`,
        pointerAnchor(snapshot, "/optional/psi/metrics"),
      ),
    ],
  });
}

/* ------------------------------------------------------------------ *
 * Threshold-driven PSI checks (PSI-002 .. PSI-008)
 * ------------------------------------------------------------------ */

interface ThresholdConfig {
  readonly id: `${Pillar}.${string}`;
  readonly catalogId: string;
  readonly pillar: Pillar;
  readonly title: string;
  readonly whyItMatters: string;
  readonly metricLabel: string;
  readonly keys: readonly string[];
  readonly normalize: (value: number) => number;
  readonly format: (value: number) => string;
  readonly warn: number;
  readonly critical: number | null;
  readonly expected: string;
  readonly dataKind: "lab" | "field";
  readonly fix: FixPlan;
}

const LAB_CAVEAT =
  "This is a Lighthouse lab measurement from a Google test machine on a simulated mobile connection — a useful signal, not a record of what your users experienced.";

function thresholdEvaluate(config: ThresholdConfig): (snapshot: Readonly<ScanSnapshot>) => CheckResult {
  return (snapshot) => {
    const base = {
      id: config.id,
      catalogId: config.catalogId,
      pillar: config.pillar,
      title: config.title,
      whyItMatters: config.whyItMatters,
    };
    const psi = psiBlock(snapshot);
    if (psi === null) {
      return psiUnavailable(snapshot, { ...base, severity: "warning" });
    }
    const hit = readMetric(psi, config.keys);
    if (hit === null) {
      return missingMetricResult(snapshot, { ...base, severity: "warning", metricLabel: config.metricLabel });
    }

    const value = config.normalize(hit.value);
    const overCritical = config.critical !== null && value > config.critical;
    const overWarning = value > config.warn;
    const severity: Severity = overCritical ? "critical" : "warning";

    const observed: JsonValue = {
      metric: config.metricLabel,
      providerKey: hit.key,
      rawValue: hit.value,
      normalizedValue: value,
      display: config.format(value),
      dataKind: config.dataKind,
      lighthouseVersion: psi.lighthouseVersion,
      strategy: psi.strategy,
      fetchedAt: psi.fetchedAt,
    };
    const evidence = [
      evidenceItem("metric", config.metricLabel, observed, config.expected, pointerAnchor(snapshot, "/optional/psi/metrics", hit.key)),
    ];

    if (!overWarning) {
      return passResult(snapshot, {
        ...base,
        severity: "warning",
        weight: resolveWeight("warning"),
        evidenceMode: "OPTIONAL",
        summary: `${config.metricLabel} measured ${config.format(value)}, inside the ${config.expected} target. ${config.dataKind === "lab" ? LAB_CAVEAT : "This is field data from real Chrome users over the last 28 days."}`,
        evidence,
      });
    }

    return failResult(snapshot, {
      ...base,
      severity,
      weight: resolveWeight(severity),
      evidenceMode: "OPTIONAL",
      summary: `${config.metricLabel} measured ${config.format(value)}, past the ${overCritical ? "critical" : "warning"} threshold of ${config.format(overCritical && config.critical !== null ? config.critical : config.warn)}. ${config.dataKind === "lab" ? LAB_CAVEAT : "This is field data from real Chrome users over the last 28 days."}`,
      confirmation: "INFERRED",
      fix: config.fix,
      evidence,
    });
  };
}

const LCP_FIX: FixPlan = {
  summary: "Make the biggest thing on the first screen arrive sooner.",
  effort: "M",
  precheck: [
    "Run pagespeed.web.dev on this URL and look at the element named under 'Largest Contentful Paint element' — that is what people are waiting for.",
    "Note whether it is a hero image, a heading held back by a web font, or a block your app renders after loading data.",
  ],
  apply: [
    "If it is an image: export it at the size it is displayed, save it as WebP or AVIF, set explicit width and height, and add fetchpriority=\"high\". Do not lazy-load it.",
    "If it is text: preload the font file and set font-display: swap so the words paint in a fallback face rather than waiting.",
    "If it appears only after data loads: render the heading and the layout on the server so the shape of the page arrives immediately.",
    "Deploy, then wait for the deployment to finish before measuring.",
  ],
  verify: [
    "Re-run pagespeed.web.dev on the same URL and confirm LCP has dropped below 2.5 s.",
    "Re-run the Preflight scan with PageSpeed enabled.",
  ],
  rollback: [
    "Every step here is reversible: remove the preload tags, restore the original image, or put the client-side rendering back.",
  ],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

const CLS_FIX: FixPlan = {
  summary: "Reserve space for anything that loads late so the page stops jumping.",
  effort: "S",
  precheck: [
    "Load the page on a throttled connection and watch what moves after the first paint: images, banners, embedded widgets, fonts.",
  ],
  apply: [
    "Give every <img> and <video> explicit width and height attributes (or a CSS aspect-ratio) so the browser holds the space before the file arrives.",
    "Reserve a fixed height for cookie banners, announcement bars and ad slots instead of letting them push content down.",
    "Load web fonts with font-display: swap and a fallback of a similar size so the text does not reflow.",
    "Deploy.",
  ],
  verify: [
    "Re-run pagespeed.web.dev and confirm CLS is below 0.1.",
    "Scroll the page on a phone: nothing should jump under your thumb.",
  ],
  rollback: ["Remove the dimensions and reserved heights you added."],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

const TBT_FIX: FixPlan = {
  summary: "Ship less JavaScript on first load so taps register immediately.",
  effort: "M",
  precheck: [
    "In the PageSpeed report, open 'Reduce JavaScript execution time' and note which files dominate.",
    "Check which of them are third-party (chat widgets, analytics, A/B testing) versus your own code.",
  ],
  apply: [
    "Defer third-party widgets until they are needed — load the chat bubble on click, not on page load.",
    "Add defer or async to script tags that do not need to run before the page paints.",
    "Split large bundles so the home page only loads the code the home page uses.",
    "Deploy.",
  ],
  verify: [
    "Re-run pagespeed.web.dev and confirm Total Blocking Time is under 200 ms.",
    "On a mid-range phone, tap your main button the instant the page appears — it should respond.",
  ],
  rollback: ["Restore the previous script tags and bundle configuration."],
  artifactKinds: ["fix_prompt"],
};

const TTFB_FIX: FixPlan = {
  summary: "Cut the time your server takes to send the first byte of the page.",
  effort: "M",
  precheck: [
    "Check whether the home page is rendered on every request or served from a cache.",
    "Check where your hosting region is relative to the people you are selling to.",
  ],
  apply: [
    "Serve the marketing pages from a static or cached response instead of rendering them per request.",
    "Move slow database or API calls off the critical path, or cache their results.",
    "Make sure a CDN is in front of the origin so repeat visitors are served from an edge close to them.",
    "Deploy.",
  ],
  verify: ["Re-run pagespeed.web.dev and confirm the server response time is under 800 ms."],
  rollback: ["Revert the caching configuration to its previous state."],
  artifactKinds: ["config_snippet", "fix_prompt"],
};

const WEIGHT_FIX: FixPlan = {
  summary: "Cut the total download weight of the page, starting with images.",
  effort: "M",
  precheck: [
    "In the PageSpeed report, open 'Avoid enormous network payloads' and note the largest files.",
    "Check whether any single image is over about 300 KiB.",
  ],
  apply: [
    "Re-export large images as WebP or AVIF at the dimensions they are actually displayed.",
    "Lazy-load images below the first screen with loading=\"lazy\".",
    "Remove fonts, icon packs and libraries the page does not use.",
    "Deploy.",
  ],
  verify: ["Re-run pagespeed.web.dev and confirm total byte weight is under 3 MiB."],
  rollback: ["Restore the original assets."],
  artifactKinds: ["fix_prompt"],
};

const RENDER_BLOCKING_FIX: FixPlan = {
  summary: "Stop stylesheets and scripts in the head from holding up the first paint.",
  effort: "S",
  precheck: [
    "In the PageSpeed report, open 'Eliminate render-blocking resources' and list the files named.",
  ],
  apply: [
    "Add defer to script tags in the head that are not needed before the page paints.",
    "Load non-critical stylesheets (print styles, below-the-fold widgets) with media attributes so they do not block.",
    "Preload the font files the first screen actually uses, and drop the weights it does not.",
    "Deploy.",
  ],
  verify: ["Re-run pagespeed.web.dev and confirm the render-blocking saving has dropped below 300 ms."],
  rollback: ["Remove the defer and media attributes you added."],
  artifactKinds: ["html_snippet", "fix_prompt"],
};

const UNUSED_JS_FIX: FixPlan = {
  summary: "Stop shipping JavaScript this page never runs.",
  effort: "M",
  precheck: [
    "In the PageSpeed report, open 'Reduce unused JavaScript' and note which files are mostly unused.",
    "Separate third-party scripts from your own bundle before changing anything.",
  ],
  apply: [
    "Remove libraries and widgets the page does not use at all.",
    "Import heavy components dynamically so they load when the visitor reaches them.",
    "Load analytics, chat and A/B tools after the page is interactive rather than in the head.",
    "Deploy.",
  ],
  verify: ["Re-run pagespeed.web.dev and confirm unused JavaScript is under 200 KiB."],
  rollback: ["Restore the previous imports and script tags."],
  artifactKinds: ["fix_prompt"],
};

const THRESHOLD_CHECKS: readonly ThresholdConfig[] = [
  {
    id: "performance.psi-lab-lcp",
    catalogId: "PSI-002",
    pillar: "performance",
    title: "Largest Contentful Paint (lab)",
    whyItMatters:
      "This is how long someone waits before the main thing on your page — usually the hero image or headline — actually appears. Past about four seconds most people on a phone have already gone back.",
    metricLabel: "Largest Contentful Paint",
    keys: ["largestContentfulPaint", "lcpMs", "lcp", "largest-contentful-paint", "LARGEST_CONTENTFUL_PAINT_MS"],
    normalize: secondsOrMillisToMillis,
    format: formatMillis,
    warn: 2500,
    critical: 4000,
    expected: "2.5 s or faster",
    dataKind: "lab",
    fix: LCP_FIX,
  },
  {
    id: "performance.psi-lab-cls",
    catalogId: "PSI-003",
    pillar: "performance",
    title: "Cumulative Layout Shift (lab)",
    whyItMatters:
      "This measures how much the page jumps around while it loads. It is the reason people tap the wrong button, and it makes an otherwise good site feel unfinished.",
    metricLabel: "Cumulative Layout Shift",
    keys: ["cumulativeLayoutShift", "cls", "cumulative-layout-shift", "CUMULATIVE_LAYOUT_SHIFT_SCORE"],
    normalize: (value) => value,
    format: (value) => value.toFixed(3),
    warn: 0.1,
    critical: 0.25,
    expected: "0.1 or lower",
    dataKind: "lab",
    fix: CLS_FIX,
  },
  {
    id: "performance.psi-lab-tbt",
    catalogId: "PSI-004",
    pillar: "performance",
    title: "Total Blocking Time (lab, mobile)",
    whyItMatters:
      "This is roughly how long the page ignores taps because JavaScript is busy. A visitor taps your main button, nothing happens, and they tap again. It is a lab stand-in for real interaction delay, not a measurement of it.",
    metricLabel: "Total Blocking Time",
    keys: ["totalBlockingTime", "tbtMs", "tbt", "total-blocking-time", "TOTAL_BLOCKING_TIME_MS"],
    normalize: (value) => value,
    format: formatMillis,
    warn: 200,
    critical: 600,
    expected: "200 ms or less",
    dataKind: "lab",
    fix: TBT_FIX,
  },
  {
    id: "performance.psi-document-latency",
    catalogId: "PSI-005",
    pillar: "performance",
    title: "Server response time (lab)",
    whyItMatters:
      "Everything else on the page waits for this. A slow first byte usually means the page is being rebuilt from scratch on every request, or the server is a long way from the visitor.",
    metricLabel: "Server response time",
    keys: ["serverResponseTime", "timeToFirstByte", "ttfbMs", "ttfb", "server-response-time", "documentLatencyMs"],
    normalize: (value) => value,
    format: formatMillis,
    warn: 800,
    critical: null,
    expected: "under 800 ms",
    dataKind: "lab",
    fix: TTFB_FIX,
  },
  {
    id: "performance.psi-total-byte-weight",
    catalogId: "PSI-006",
    pillar: "performance",
    title: "Total page weight (lab)",
    whyItMatters:
      "This is how much a visitor downloads to see your page once. On a phone plan, several megabytes is both slow and expensive, and it is nearly always a handful of oversized images.",
    metricLabel: "Total byte weight",
    keys: ["totalByteWeight", "totalBytes", "total-byte-weight", "totalByteWeightBytes"],
    normalize: (value) => value,
    format: formatKib,
    warn: 3145728,
    critical: null,
    expected: "under 3 MiB",
    dataKind: "lab",
    fix: WEIGHT_FIX,
  },
  {
    id: "performance.psi-render-blocking",
    catalogId: "PSI-007",
    pillar: "performance",
    title: "Render-blocking resources (lab estimate)",
    whyItMatters:
      "Files in the head of the page can hold up the first paint. Lighthouse estimates how much sooner the page would appear without them — an estimate, not a promise.",
    metricLabel: "Estimated render-blocking saving",
    keys: ["renderBlockingResources", "renderBlockingSavingsMs", "render-blocking-resources", "renderBlockingMs"],
    normalize: (value) => value,
    format: formatMillis,
    warn: 300,
    critical: null,
    expected: "under 300 ms of estimated saving",
    dataKind: "lab",
    fix: RENDER_BLOCKING_FIX,
  },
  {
    id: "performance.psi-unused-javascript",
    catalogId: "PSI-008",
    pillar: "performance",
    title: "Unused JavaScript (lab estimate)",
    whyItMatters:
      "Code the page downloads but never runs still costs the visitor time and battery. Some of it may be used later on other routes, so treat this as a prompt to look rather than a defect.",
    metricLabel: "Unused JavaScript",
    keys: ["unusedJavascript", "unusedJsBytes", "unused-javascript", "unusedJavaScriptBytes"],
    normalize: (value) => value,
    format: formatKib,
    warn: 204800,
    critical: null,
    expected: "under 200 KiB",
    dataKind: "lab",
    fix: UNUSED_JS_FIX,
  },
];

/* ------------------------------------------------------------------ *
 * PSI-001 — Lighthouse performance score (diagnostic, weight 0)
 * ------------------------------------------------------------------ */

function evaluatePsiScore(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const base = {
    id: "performance.psi-lighthouse-score",
    catalogId: "PSI-001",
    pillar: "performance",
    severity: "info",
    weight: 0,
    title: "Lighthouse performance score",
    whyItMatters:
      "The headline number people quote from PageSpeed Insights. It moves between runs and it is not part of your Preflight score — the individual measurements underneath it are what we act on.",
  } as const;

  const psi = psiBlock(snapshot);
  if (psi === null) return psiUnavailable(snapshot, base);

  if (psi.performanceScore === null) {
    return unknownResult(snapshot, {
      ...base,
      evidenceMode: "OPTIONAL",
      summary: "PageSpeed Insights ran but returned no performance score for this URL.",
      gate: prerequisiteGate([
        {
          capability: "psi",
          state: snapshot.capabilities.psi.state,
          reason: "PageSpeed Insights returned no performance score",
        },
      ]),
      evidence: [
        evidenceItem(
          "provider",
          "Lighthouse performance score",
          null,
          "A score between 0 and 100",
          pointerAnchor(snapshot, "/optional/psi/performanceScore"),
        ),
      ],
    });
  }

  const score = psi.performanceScore <= 1 ? Math.round(psi.performanceScore * 100) : Math.round(psi.performanceScore);
  return passResult(snapshot, {
    ...base,
    evidenceMode: "OPTIONAL",
    summary: `Lighthouse scored this page ${score} out of 100 on mobile (Lighthouse ${psi.lighthouseVersion}). The score varies run to run and does not feed into your Preflight score.`,
    evidence: [
      evidenceItem(
        "metric",
        "Lighthouse performance score",
        { score, lighthouseVersion: psi.lighthouseVersion, strategy: psi.strategy, fetchedAt: psi.fetchedAt },
        "Diagnostic only — not used in the Preflight score",
        pointerAnchor(snapshot, "/optional/psi/performanceScore"),
      ),
    ],
  });
}

/* ------------------------------------------------------------------ *
 * PSI-009 — accessibility score (diagnostic, weight 0)
 * ------------------------------------------------------------------ */

function evaluatePsiAccessibility(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const base = {
    id: "a11y.psi-accessibility-score",
    catalogId: "PSI-009",
    pillar: "a11y",
    severity: "info",
    weight: 0,
    title: "Lighthouse accessibility score",
    whyItMatters:
      "Lighthouse runs automated accessibility audits in a real browser, which catches things static HTML cannot — colour contrast among them. Automated audits cover only part of accessibility, so a good score is a floor, not a certificate.",
  } as const;

  const psi = psiBlock(snapshot);
  if (psi === null) return psiUnavailable(snapshot, base);

  const hit = readMetric(psi, ["accessibilityScore", "accessibility", "a11yScore", "categories.accessibility"]);
  if (hit === null) {
    return missingMetricResult(snapshot, { ...base, metricLabel: "an accessibility score" });
  }

  const score = hit.value <= 1 ? Math.round(hit.value * 100) : Math.round(hit.value);
  return passResult(snapshot, {
    ...base,
    evidenceMode: "OPTIONAL",
    summary: `Lighthouse scored this page ${score} out of 100 on its automated accessibility audits. We record the score only — the individual failed audit IDs are not part of the data we store, so use pagespeed.web.dev to see them.`,
    evidence: [
      evidenceItem(
        "metric",
        "Lighthouse accessibility score",
        { score, providerKey: hit.key, lighthouseVersion: psi.lighthouseVersion },
        "Diagnostic only — not used in the Preflight score",
        pointerAnchor(snapshot, "/optional/psi/metrics", hit.key),
      ),
    ],
  });
}

/* ------------------------------------------------------------------ *
 * PSI-010 — mobile audits (diagnostic, weight 0)
 * ------------------------------------------------------------------ */

function evaluatePsiMobile(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const base = {
    id: "mobile.psi-mobile-audits",
    catalogId: "PSI-010",
    pillar: "mobile",
    severity: "info",
    weight: 0,
    title: "Mobile audits from a real browser",
    whyItMatters:
      "Tap-target size and content width are things only a browser can measure. When PageSpeed reports them we pass them through, because they answer questions our HTML checks honestly cannot.",
  } as const;

  const psi = psiBlock(snapshot);
  if (psi === null) return psiUnavailable(snapshot, base);

  const audits: { readonly label: string; readonly hit: MetricHit | null }[] = [
    { label: "viewport", hit: readMetric(psi, ["viewport", "viewportAudit", "hasViewportMeta"]) },
    { label: "tap targets", hit: readMetric(psi, ["tapTargets", "tap-targets", "tapTargetsScore"]) },
    { label: "content sized to viewport", hit: readMetric(psi, ["contentWidth", "content-width"]) },
    { label: "legible font sizes", hit: readMetric(psi, ["fontSize", "font-size", "legibleFontSizes"]) },
  ];
  const present = audits.filter((audit): audit is { label: string; hit: MetricHit } => audit.hit !== null);

  if (present.length === 0) {
    return missingMetricResult(snapshot, { ...base, metricLabel: "any mobile-specific audit" });
  }

  const observed: JsonValue = present.map((audit) => ({
    audit: audit.label,
    providerKey: audit.hit.key,
    value: audit.hit.value,
  }));
  const failing = present.filter((audit) => audit.hit.value < 1);

  return passResult(snapshot, {
    ...base,
    evidenceMode: "OPTIONAL",
    summary: `PageSpeed reported ${present.length} mobile audit${present.length === 1 ? "" : "s"} for this page${failing.length > 0 ? `, of which ${failing.length} did not score a clean pass (${failing.map((audit) => audit.label).join(", ")})` : ", all scoring a clean pass"}. This came from a remote browser run, not from our own deterministic HTML checks.`,
    evidence: [
      evidenceItem(
        "metric",
        "Mobile audits reported by PageSpeed",
        observed,
        "Diagnostic only — not used in the Preflight score",
        pointerAnchor(snapshot, "/optional/psi/metrics"),
      ),
    ],
  });
}

/* ------------------------------------------------------------------ *
 * PSI-011 — field Core Web Vitals (real users, when CrUX has data)
 * ------------------------------------------------------------------ */

interface FieldMetric {
  readonly label: string;
  readonly hit: MetricHit;
  readonly value: number;
  readonly warn: number;
  readonly critical: number;
  readonly display: string;
}

function evaluatePsiFieldCwv(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const base = {
    id: "performance.psi-field-cwv",
    catalogId: "PSI-011",
    pillar: "performance",
    title: "Core Web Vitals from real visitors",
    whyItMatters:
      "This is the only performance evidence in the whole report that comes from actual people using your site, gathered by Chrome over the last 28 days. It is what Google uses, and it outranks every lab number above. New sites have no data yet, which is normal and not a problem.",
  } as const;

  const psi = psiBlock(snapshot);
  if (psi === null) return psiUnavailable(snapshot, { ...base, severity: "warning" });

  const lcp = readMetric(psi, ["fieldLcpMs", "cruxLcpP75Ms", "lcpP75Ms", "fieldLargestContentfulPaint", "field_lcp"]);
  const inp = readMetric(psi, ["fieldInpMs", "cruxInpP75Ms", "inpP75Ms", "fieldInteractionToNextPaint", "field_inp"]);
  const cls = readMetric(psi, ["fieldClsP75", "cruxClsP75", "clsP75", "fieldCumulativeLayoutShift", "field_cls"]);

  const metrics: FieldMetric[] = [];
  if (lcp !== null) {
    const value = secondsOrMillisToMillis(lcp.value);
    metrics.push({ label: "LCP", hit: lcp, value, warn: 2500, critical: 4000, display: formatMillis(value) });
  }
  if (inp !== null) {
    metrics.push({ label: "INP", hit: inp, value: inp.value, warn: 200, critical: 500, display: formatMillis(inp.value) });
  }
  if (cls !== null) {
    metrics.push({ label: "CLS", hit: cls, value: cls.value, warn: 0.1, critical: 0.25, display: cls.value.toFixed(3) });
  }

  if (metrics.length === 0) {
    return unknownResult(snapshot, {
      ...base,
      severity: "warning",
      weight: resolveWeight("warning"),
      evidenceMode: "OPTIONAL",
      summary:
        "Chrome has no real-user data for this URL yet, which is normal for a site that has just launched or has little traffic. There is nothing to report, and this does not count against you.",
      gate: prerequisiteGate([
        {
          capability: "psi",
          state: snapshot.capabilities.psi.state,
          reason: "no CrUX field data exists for this URL or origin",
        },
      ]),
      evidence: [
        evidenceItem(
          "provider",
          "Real-user Core Web Vitals",
          null,
          "28-day p75 LCP, INP and CLS from the Chrome UX Report",
          pointerAnchor(snapshot, "/optional/psi/metrics"),
        ),
      ],
    });
  }

  const observed: JsonValue = metrics.map((metric) => ({
    metric: metric.label,
    providerKey: metric.hit.key,
    p75: metric.value,
    display: metric.display,
    goodThreshold: metric.warn,
    poorThreshold: metric.critical,
    dataKind: "field",
  }));
  const evidence = [
    evidenceItem(
      "metric",
      "Core Web Vitals at the 75th percentile of real visits",
      observed,
      "LCP 2.5 s, INP 200 ms, CLS 0.1 at p75",
      pointerAnchor(snapshot, "/optional/psi/metrics"),
    ),
  ];

  const poor = metrics.filter((metric) => metric.value > metric.critical);
  const needsWork = metrics.filter((metric) => metric.value > metric.warn && metric.value <= metric.critical);

  if (poor.length === 0 && needsWork.length === 0) {
    return passResult(snapshot, {
      ...base,
      severity: "warning",
      weight: resolveWeight("warning"),
      evidenceMode: "OPTIONAL",
      summary: `Real visitors are getting a good experience on every measured vital (${metrics.map((metric) => `${metric.label} ${metric.display}`).join(", ")}), measured at the 75th percentile over the last 28 days.`,
      evidence,
    });
  }

  const severity: Severity = poor.length > 0 ? "critical" : "warning";
  const offenders = [...poor, ...needsWork];
  return failResult(snapshot, {
    ...base,
    severity,
    weight: resolveWeight(severity),
    evidenceMode: "OPTIONAL",
    summary: `Real visitors are seeing ${offenders.map((metric) => `${metric.label} at ${metric.display}`).join(" and ")}, ${poor.length > 0 ? "in the poor band" : "in the needs-improvement band"} at the 75th percentile. This is field data from your actual users, so it outranks the lab numbers elsewhere in this report.`,
    confirmation: "CONFIRMED",
    fix: poor.some((metric) => metric.label === "CLS") || needsWork.some((metric) => metric.label === "CLS") ? CLS_FIX : poor.some((metric) => metric.label === "INP") || needsWork.some((metric) => metric.label === "INP") ? TBT_FIX : LCP_FIX,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * LLM checks — info, weight 0, never score-bearing
 * ------------------------------------------------------------------ */

interface LlmConfig {
  readonly id: `${Pillar}.${string}`;
  readonly catalogId: string;
  readonly pillar: Pillar;
  readonly title: string;
  readonly whyItMatters: string;
  readonly topic: string;
  readonly keywords: readonly string[];
  readonly requiresLlmsTxt?: boolean;
}

function llmLabels(llm: LlmBlock, keywords: readonly string[]): readonly string[] {
  return llm.labels.filter((label) => {
    const slug = label.toLowerCase();
    return keywords.some((keyword) => slug.includes(keyword));
  });
}

function llmEvaluate(config: LlmConfig): (snapshot: Readonly<ScanSnapshot>) => CheckResult {
  return (snapshot) => {
    const base = {
      id: config.id,
      catalogId: config.catalogId,
      pillar: config.pillar,
      severity: "info",
      weight: 0,
      title: config.title,
      whyItMatters: config.whyItMatters,
    } as const;

    const status = snapshot.capabilities.llm;
    const llm = status.state === "AVAILABLE" ? snapshot.optional.llm : null;
    if (llm === null) {
      const gate = providerGate(snapshot, "llm");
      return unknownResult(snapshot, {
        ...base,
        evidenceMode: "OPTIONAL",
        summary: LLM_UNAVAILABLE_SUMMARY,
        gate,
        evidence: [
          evidenceItem(
            "provider",
            "AI review availability",
            gate.unmet.map((entry) => ({ capability: entry.capability, state: entry.state, reason: entry.reason })),
            "A completed optional AI review for this page",
            pointerAnchor(snapshot, "/optional/llm"),
          ),
        ],
      });
    }

    if (config.requiresLlmsTxt === true) {
      const llmsTxt = snapshot.resources.llms;
      if (llmsTxt === null || !llmsTxt.exists) {
        return notApplicableResult(snapshot, {
          ...base,
          evidenceMode: "OPTIONAL",
          summary:
            "This site has no /llms.txt file, so there is nothing for the model to critique. llms.txt is an emerging convention and its absence is not a defect.",
          notApplicableReason: "No /llms.txt was found on this site.",
          evidence: [
            evidenceItem(
              "provider",
              "llms.txt availability",
              { exists: false },
              "An /llms.txt file to review",
              pointerAnchor(snapshot, "/resources/llms"),
            ),
          ],
        });
      }
    }

    const labels = llmLabels(llm, config.keywords);
    const provenance: JsonValue = {
      provider: llm.provider,
      model: llm.model,
      promptHash: llm.promptHash,
      outputHash: llm.outputHash,
      topic: config.topic,
      labels: [...labels],
    };

    if (labels.length === 0) {
      return notApplicableResult(snapshot, {
        ...base,
        evidenceMode: "OPTIONAL",
        summary: `The AI review ran (${llm.model}) but returned no observations about ${config.topic}. Nothing to report, and nothing scored either way.`,
        notApplicableReason: `The optional AI review returned no ${config.topic} observations.`,
        evidence: [
          evidenceItem(
            "provider",
            "AI review provenance",
            provenance,
            `Observations about ${config.topic}, if the model had any`,
            pointerAnchor(snapshot, "/optional/llm"),
          ),
        ],
      });
    }

    return passResult(snapshot, {
      ...base,
      evidenceMode: "OPTIONAL",
      summary: `${llm.model} flagged ${labels.length} point${labels.length === 1 ? "" : "s"} about ${config.topic}: ${labels.slice(0, 5).join("; ")}. This is a model's opinion, recorded with the exact prompt and model that produced it, and it does not move your score.`,
      evidence: [
        evidenceItem(
          "provider",
          "AI review provenance and labels",
          provenance,
          "Model commentary, recorded with its provenance and never scored",
          pointerAnchor(snapshot, "/optional/llm"),
        ),
      ],
    });
  };
}

const LLM_CONFIGS: readonly LlmConfig[] = [
  {
    id: "aeo.llm-entity-clarity",
    catalogId: "LLM-001",
    pillar: "aeo",
    title: "Is it clear what you do, to a machine",
    whyItMatters:
      "AI answer engines have to work out what your company is and what it sells from the page alone. If a model reading your home page cannot say it in one sentence, an answer engine will not describe you well to someone searching.",
    topic: "who you are and what you offer",
    keywords: ["entity", "identity", "value", "proposition", "clarity", "what-you-do"],
  },
  {
    id: "aeo.llm-answerability",
    catalogId: "LLM-002",
    pillar: "aeo",
    title: "Questions your page can answer",
    whyItMatters:
      "People ask assistants questions, not keywords. This is a model's read on which customer questions your page currently answers and which it leaves open. It says nothing about how you will actually rank.",
    topic: "the customer questions this page answers",
    keywords: ["answer", "question", "faq", "query"],
  },
  {
    id: "cro.llm-offer-critique",
    catalogId: "LLM-003",
    pillar: "cro",
    title: "How your offer reads",
    whyItMatters:
      "A second opinion on whether the offer and the next step are obvious from the words on the page. It cannot see the layout, so it says nothing about where the button sits or whether anyone clicks it.",
    topic: "how clearly the offer and the call to action read",
    keywords: ["cta", "offer", "conversion", "call-to-action", "pricing"],
  },
  {
    id: "trust.llm-trust-wording",
    catalogId: "LLM-004",
    pillar: "trust",
    title: "Wording that could undermine trust",
    whyItMatters:
      "Vague claims, missing contact details and ambiguous legal wording make cautious buyers hesitate. This is editorial commentary on the wording, not legal advice and not a compliance review.",
    topic: "trust, contact and legal wording",
    keywords: ["trust", "legal", "contact", "claim", "ambiguous", "privacy"],
  },
  {
    id: "aeo.llm-llms-txt-critique",
    catalogId: "LLM-005",
    pillar: "aeo",
    title: "Is your llms.txt useful",
    whyItMatters:
      "llms.txt is a young convention with no official validator, so this is one model's view on whether the file would actually help an AI understand your site. Purely advisory.",
    topic: "the usefulness of your llms.txt",
    keywords: ["llms", "llmstxt", "llms.txt"],
    requiresLlmsTxt: true,
  },
];

/* ------------------------------------------------------------------ *
 * Definitions
 * ------------------------------------------------------------------ */

const thresholdDefinitions: readonly CheckDefinition[] = THRESHOLD_CHECKS.map((config) => ({
  id: config.id,
  version: 1,
  pillar: config.pillar,
  severity: config.critical === null ? "warning" : "critical",
  weight: resolveWeight(config.critical === null ? "warning" : "critical"),
  requirements: PSI_REQUIREMENTS,
  evaluate: thresholdEvaluate(config),
}));

const llmDefinitions: readonly CheckDefinition[] = LLM_CONFIGS.map((config) => ({
  id: config.id,
  version: 1,
  pillar: config.pillar,
  severity: "info",
  weight: 0,
  requirements: LLM_REQUIREMENTS,
  evaluate: llmEvaluate(config),
}));

export const optionalChecks: readonly CheckDefinition[] = [
  {
    id: "performance.psi-lighthouse-score",
    version: 1,
    pillar: "performance",
    severity: "info",
    weight: 0,
    requirements: PSI_REQUIREMENTS,
    evaluate: evaluatePsiScore,
  },
  ...thresholdDefinitions,
  {
    id: "a11y.psi-accessibility-score",
    version: 1,
    pillar: "a11y",
    severity: "info",
    weight: 0,
    requirements: PSI_REQUIREMENTS,
    evaluate: evaluatePsiAccessibility,
  },
  {
    id: "mobile.psi-mobile-audits",
    version: 1,
    pillar: "mobile",
    severity: "info",
    weight: 0,
    requirements: PSI_REQUIREMENTS,
    evaluate: evaluatePsiMobile,
  },
  {
    id: "performance.psi-field-cwv",
    version: 1,
    pillar: "performance",
    severity: "critical",
    weight: resolveWeight("critical"),
    requirements: PSI_REQUIREMENTS,
    evaluate: evaluatePsiFieldCwv,
  },
  ...llmDefinitions,
];
