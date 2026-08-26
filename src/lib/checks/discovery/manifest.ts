// src/lib/checks/discovery/manifest.ts
// Catalog MANIFEST-001 and MANIFEST-002.
//
// A web app manifest is not required for an ordinary website. Both checks are
// NOT_APPLICABLE when the page does not link one — we only hold a site to a
// manifest's rules once it has claimed to have one. And we validate the
// declared fields only: we do not fetch the icon files and we cannot install
// the app, so nothing here claims the site is installable.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CapabilityRequirement,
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
  asArray,
  asObject,
  evidenceItem,
  failResult,
  gatedResult,
  htmlContext,
  linksWithRel,
  listOf,
  notApplicableResult,
  parseUrl,
  passResult,
  plural,
  pointerAnchor,
  requirementOutcome,
  resourceAnchor,
  resourceExists,
} from "./shared";
import type { JsonObject } from "./shared";

const MANIFEST_REQUIREMENTS: readonly CapabilityRequirement[] = [
  ...HEAD_REQUIREMENTS,
  { capability: "manifest", whenUnavailable: "UNKNOWN" },
];

const NOT_INSTALLED_CAVEAT =
  "We read the manifest file itself. We did not fetch the icons and we cannot install the app, so this does not prove the install prompt works.";

interface ManifestFacts {
  readonly declaredHref: string | null;
  readonly served: boolean;
  readonly status: number | null;
  readonly contentType: string | null;
  readonly manifest: JsonObject | null;
  readonly parseErrors: readonly string[];
}

function readManifest(snapshot: Readonly<ScanSnapshot>, declaredHref: string | null): ManifestFacts {
  const resource = snapshot.resources.manifest;
  if (resource === null) {
    return { declaredHref, served: false, status: null, contentType: null, manifest: null, parseErrors: [] };
  }
  const parsed = resource.parsed;
  const inner = asObject(parsed)?.["manifest"] ?? null;
  return {
    declaredHref,
    served: resourceExists(resource),
    status: resource.http.status,
    contentType: resource.http.contentType,
    manifest: asObject(inner) ?? (asObject(parsed)?.["exists"] === undefined ? asObject(parsed) : null),
    parseErrors: resource.parseErrors,
  };
}

function stringOf(object: JsonObject | null, key: string): string | null {
  if (object === null) return null;
  const value = object[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/* ================================================================== *
 * MANIFEST-001 — the linked manifest is reachable and valid JSON (warning)
 * ================================================================== */

const MANIFEST_FIX: FixPlan = {
  summary: "Serve the manifest you link to, as valid JSON.",
  effort: "S",
  precheck: [
    "Open the manifest URL your page links to. If you get a 404, or your app's HTML, the file is not where the tag says it is.",
    "Check where it should live: public/manifest.webmanifest in a Next.js or Vite project, or app/manifest.ts in Next.js, which generates it for you.",
  ],
  apply: [
    "Put the file at the URL you link to, or change the <link rel=\"manifest\"> href to where the file really is.",
    "Make sure the response is valid JSON — a trailing comma is the usual culprit — and served as application/manifest+json.",
    "If you do not actually want a manifest, remove the <link rel=\"manifest\"> tag instead. A link to nothing is worse than no link.",
    "Deploy.",
  ],
  verify: [
    "`curl -s https://your-domain.com/manifest.webmanifest | head` should print JSON, not HTML.",
    "Chrome devtools → Application → Manifest should load it with no errors.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Restore the previous manifest file, or put the link tag back."],
  artifactKinds: ["manifest_json", "fix_prompt"],
};

const MANIFEST_SHARED = {
  id: "metadata.manifest",
  catalogId: "MANIFEST-001",
  pillar: "metadata",
  severity: "warning",
  title: "The linked web app manifest loads",
  whyItMatters:
    "Your page tells browsers a manifest exists. If that file 404s or is not valid JSON, the browser logs an error, the install option never appears, and the promise the tag makes is quietly broken.",
} as const;

function declaredManifestHref(snapshot: Readonly<ScanSnapshot>): string | null {
  const dom = snapshot.root?.dom ?? null;
  if (dom === null) return null;
  const link = linksWithRel(dom, "manifest")[0];
  if (link === undefined) return null;
  return link.hrefResolved ?? link.hrefRaw;
}

function evaluateManifest(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  const gatedInit = {
    ...MANIFEST_SHARED,
    evidence: [],
    gatedSummary: "We could not check your web app manifest.",
  };
  if (!context.ok) return gatedResult(snapshot, gatedInit, context.outcome);

  const declared = declaredManifestHref(snapshot);
  if (declared === null) {
    return notApplicableResult(snapshot, {
      ...MANIFEST_SHARED,
      summary:
        "This page does not link a web app manifest. An ordinary website does not need one, so there is nothing to check.",
      notApplicableReason: 'The page declares no <link rel="manifest">, and a manifest is optional.',
      evidence: [
        evidenceItem(
          "element",
          "Manifest link",
          null,
          "A manifest link, if the site wants to be installable",
          pointerAnchor(snapshot, "/root/dom/links", 'link[rel="manifest"]'),
        ),
      ],
    });
  }

  const outcome = requirementOutcome(snapshot, [{ capability: "manifest", whenUnavailable: "UNKNOWN" }]);
  if (outcome.kind !== "OK") return gatedResult(snapshot, gatedInit, outcome);

  const resource = snapshot.resources.manifest;
  if (resource === null) {
    return gatedResult(snapshot, gatedInit, {
      kind: "UNKNOWN",
      gate: ambiguous(snapshot, "manifest", "no manifest observation was recorded for this scan"),
    });
  }
  const facts = readManifest(snapshot, declared);

  const observed: JsonValue = {
    declaredHref: declared,
    status: facts.status,
    contentType: facts.contentType,
    parsedAsJson: facts.manifest !== null,
    parseErrors: [...facts.parseErrors],
  };
  const evidence: EvidenceItem[] = [
    evidenceItem(
      "url",
      "Web app manifest",
      observed,
      "HTTP 200 with a valid JSON body",
      resource === null
        ? pointerAnchor(snapshot, "/resources/manifest", declared)
        : resourceAnchor(resource, "/resources/manifest", resource.http.finalUrl),
    ),
  ];

  if (!facts.served) {
    return failResult(snapshot, {
      ...MANIFEST_SHARED,
      summary: `Your page links a manifest at ${declared}, but fetching it returned ${facts.status === null ? "nothing we could use" : `HTTP ${facts.status}`}. Browsers will log an error and no install prompt will ever appear. ${NOT_INSTALLED_CAVEAT}`,
      confirmation: "CONFIRMED",
      fix: MANIFEST_FIX,
      evidence,
    });
  }

  if (facts.manifest === null) {
    return failResult(snapshot, {
      ...MANIFEST_SHARED,
      summary: `Your manifest was served (HTTP ${facts.status ?? 200}) but it is not valid JSON${facts.parseErrors.length > 0 ? `: ${listOf([...facts.parseErrors], 2)}` : ""}. A manifest that does not parse is discarded entirely. ${NOT_INSTALLED_CAVEAT}`,
      confirmation: "CONFIRMED",
      fix: MANIFEST_FIX,
      evidence,
    });
  }

  const typeNote =
    facts.contentType !== null && !facts.contentType.toLowerCase().includes("json")
      ? ` It is served as ${facts.contentType}; application/manifest+json is the expected type.`
      : "";

  return passResult(snapshot, {
    ...MANIFEST_SHARED,
    summary: `Your manifest loads from ${declared} (HTTP ${facts.status ?? 200}) and parses as JSON.${typeNote} ${NOT_INSTALLED_CAVEAT}`,
    evidence,
  });
}

/* ================================================================== *
 * MANIFEST-002 — required manifest fields (warning)
 * ================================================================== */

const MANIFEST_FIELDS_FIX: FixPlan = {
  summary: "Fill in the manifest fields a browser needs before it will offer to install your site.",
  effort: "S",
  precheck: [
    "Open Chrome devtools → Application → Manifest on your deployed site. It lists exactly which fields it considers missing.",
    "Export your logo at 192×192 and 512×512 PNG if you do not already have them.",
  ],
  apply: [
    'Set "name" and "short_name" (short_name is what fits under a home-screen icon — roughly 12 characters).',
    'Set "start_url" to "/" and "display" to "standalone".',
    'Add an "icons" array with at least a 192×192 and a 512×512 PNG entry, each with "src", "sizes" and "type".',
    "Deploy.",
  ],
  verify: [
    "Chrome devtools → Application → Manifest should show no errors and render your icon.",
    "On Android Chrome, the Install option should appear in the browser menu.",
    "Re-run the Preflight scan.",
  ],
  rollback: ["Restore the previous manifest contents."],
  artifactKinds: ["manifest_json", "fix_prompt"],
};

const MANIFEST_FIELDS_SHARED = {
  id: "metadata.manifest-fields",
  catalogId: "MANIFEST-002",
  pillar: "metadata",
  severity: "warning",
  title: "The manifest carries the fields it needs",
  whyItMatters:
    "A manifest missing a name, a start URL or a large icon is present but inert: the browser reads it, finds it incomplete, and never offers the install. If you went to the trouble of adding one, these four fields are what make it do anything.",
} as const;

function evaluateManifestFields(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const context = htmlContext(snapshot, { needsBody: false });
  const gatedInit = {
    ...MANIFEST_FIELDS_SHARED,
    evidence: [],
    gatedSummary: "We could not read your web app manifest.",
  };
  if (!context.ok) return gatedResult(snapshot, gatedInit, context.outcome);

  const declared = declaredManifestHref(snapshot);
  if (declared === null) {
    return notApplicableResult(snapshot, {
      ...MANIFEST_FIELDS_SHARED,
      summary: "This page does not link a web app manifest, so there are no manifest fields to check.",
      notApplicableReason: 'The page declares no <link rel="manifest">, and a manifest is optional.',
      evidence: [
        evidenceItem(
          "element",
          "Manifest link",
          null,
          "A manifest link, if the site wants to be installable",
          pointerAnchor(snapshot, "/root/dom/links", 'link[rel="manifest"]'),
        ),
      ],
    });
  }

  const outcome = requirementOutcome(snapshot, [{ capability: "manifest", whenUnavailable: "UNKNOWN" }]);
  if (outcome.kind !== "OK") return gatedResult(snapshot, gatedInit, outcome);

  const resource = snapshot.resources.manifest;
  if (resource === null) {
    return gatedResult(snapshot, gatedInit, {
      kind: "UNKNOWN",
      gate: ambiguous(snapshot, "manifest", "no manifest observation was recorded for this scan"),
    });
  }
  const facts = readManifest(snapshot, declared);
  const manifest = facts.manifest;

  if (!facts.served || manifest === null) {
    return notApplicableResult(snapshot, {
      ...MANIFEST_FIELDS_SHARED,
      summary:
        "We could not read a usable manifest, so there are no fields to check here. Whether it loads at all is reported separately.",
      notApplicableReason: "No parseable manifest was available, so its fields cannot be checked.",
      evidence: [
        evidenceItem(
          "url",
          "Web app manifest",
          { declaredHref: declared, status: facts.status, parsedAsJson: false },
          "A parseable manifest",
          resource === null
            ? pointerAnchor(snapshot, "/resources/manifest", declared)
            : resourceAnchor(resource, "/resources/manifest", resource.http.finalUrl),
        ),
      ],
    });
  }

  const name = stringOf(manifest, "name");
  const shortName = stringOf(manifest, "short_name");
  const startUrl = stringOf(manifest, "start_url");
  const display = stringOf(manifest, "display");
  const icons = asArray(manifest["icons"]) ?? [];

  const iconSummaries = icons.map((entry) => {
    const object = asObject(entry);
    return {
      src: object === null ? null : stringOf(object, "src"),
      sizes: object === null ? null : stringOf(object, "sizes"),
      type: object === null ? null : stringOf(object, "type"),
    };
  });

  function hasIconAtLeast(minimum: number): boolean {
    return iconSummaries.some((icon) => {
      if (icon.sizes === null) return false;
      return icon.sizes
        .split(/\s+/u)
        .some((token) => {
          const side = Number.parseInt(token.split("x")[0] ?? "", 10);
          return Number.isFinite(side) && side >= minimum;
        });
    });
  }

  const observed: JsonValue = {
    name,
    short_name: shortName,
    start_url: startUrl,
    display,
    iconCount: icons.length,
    icons: iconSummaries.slice(0, 8) as unknown as JsonValue,
  };
  const evidence = [
    evidenceItem(
      "text",
      "Manifest fields",
      observed,
      "name, short_name, start_url, display and icons at 192px and 512px",
      resource === null
        ? pointerAnchor(snapshot, "/resources/manifest/parsed", declared)
        : resourceAnchor(resource, "/resources/manifest/parsed", resource.http.finalUrl),
    ),
  ];

  const missing: string[] = [];
  if (name === null && shortName === null) missing.push("name (and short_name)");
  if (startUrl === null) missing.push("start_url");
  if (icons.length === 0) {
    missing.push("icons");
  } else {
    if (!hasIconAtLeast(192)) missing.push("an icon of at least 192×192");
    if (!hasIconAtLeast(512)) missing.push("an icon of at least 512×512");
  }

  const startUrlParsed = startUrl === null ? null : parseUrl(startUrl);
  const notes: string[] = [];
  if (display === null) notes.push('"display" is not set, so the site opens in an ordinary browser tab when installed');
  if (shortName === null && name !== null) notes.push('"short_name" is not set, so a long name will be truncated under the home-screen icon');
  if (startUrlParsed !== null && startUrlParsed.origin.toLowerCase() !== snapshot.target.origin.toLowerCase()) {
    notes.push(`"start_url" points at ${startUrlParsed.origin}, which is a different origin from the site we scanned`);
  }

  if (missing.length > 0) {
    return failResult(snapshot, {
      ...MANIFEST_FIELDS_SHARED,
      summary: `Your manifest is missing ${listOf(missing, 4)}. Browsers treat an incomplete manifest as no manifest, so the install option will not appear.${notes.length > 0 ? ` Also: ${notes.join("; ")}.` : ""} ${NOT_INSTALLED_CAVEAT}`,
      confirmation: "CONFIRMED",
      fix: MANIFEST_FIELDS_FIX,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...MANIFEST_FIELDS_SHARED,
    summary: `Your manifest declares ${name ?? shortName ?? "a name"}, a start_url of ${startUrl ?? "/"} and ${icons.length} ${plural(icons.length, "icon", "icons")} including the 192px and 512px sizes browsers ask for.${notes.length > 0 ? ` Smaller gaps: ${notes.join("; ")}.` : ""} ${NOT_INSTALLED_CAVEAT}`,
    evidence,
  });
}

/* ================================================================== *
 * Definitions
 * ================================================================== */

export const manifestChecks: readonly CheckDefinition[] = [
  {
    id: "metadata.manifest",
    version: 1,
    pillar: "metadata",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: MANIFEST_REQUIREMENTS,
    evaluate: evaluateManifest,
  },
  {
    id: "metadata.manifest-fields",
    version: 1,
    pillar: "metadata",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: MANIFEST_REQUIREMENTS,
    evaluate: evaluateManifestFields,
  },
];
