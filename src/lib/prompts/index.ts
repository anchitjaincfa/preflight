// src/lib/prompts/index.ts
//
// The copy-paste fix prompt.
//
// A founder who built their site in Lovable does not want a paragraph about
// Open Graph. They want a block of text they can paste back into Lovable that
// makes the problem go away. That is what this file produces: one self-contained
// prompt per finding, in the dialect of the tool that built the site.
//
// Pure and deterministic. No I/O, no clock, no randomness.
//
// Two hard rules:
//   * Tailor only when the stack fingerprint is `high` confidence. A confident
//     instruction aimed at the wrong tool is worse than a generic one.
//   * Never tell anyone to paste a secret anywhere. Evidence is redacted on the
//     way in, and findings that ARE about a credential get a prompt that talks
//     about rotation and never reproduces the value.

import type { BuilderId, FixPromptSummary, ReportFinding, StackFingerprint } from "@/contracts/api";
import type { Severity } from "@/contracts/scanner";

import { BUILDER_PROFILES, selectBuilder, type BuilderProfile } from "./builders";
import { FAMILY_LABEL, fixFamily, type FixFamily } from "./families";
import { isSecretFinding, redactSecrets } from "./redact";

export { selectBuilder } from "./builders";
export { redactSecrets, isSecretFinding } from "./redact";
export { fixFamily, type FixFamily } from "./families";
export type { BuilderProfile } from "./builders";

const MAX_EVIDENCE_ITEMS = 5;
const MAX_VALUE_CHARS = 240;

const SHARED_GUARDRAILS: readonly string[] = [
  "Do not change anything this prompt does not mention. If you spot another problem, tell me about it instead of fixing it.",
  "Do not paste any API key, password, token or secret into this conversation, and do not ask me to.",
];

function formatValue(value: unknown): string {
  if (value === null) return "nothing";
  if (value === undefined) return "nothing";
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  if (raw === undefined) return "nothing";
  const redacted = redactSecrets(raw);
  const collapsed = redacted.replace(/\s+/gu, " ").trim();
  if (collapsed.length === 0) return "an empty value";
  return collapsed.length <= MAX_VALUE_CHARS
    ? collapsed
    : `${collapsed.slice(0, MAX_VALUE_CHARS - 1)}…`;
}

function evidenceLines(finding: ReportFinding): readonly string[] {
  const items = finding.evidence.slice(0, MAX_EVIDENCE_ITEMS);
  if (items.length === 0) {
    return ["- (This finding carries no machine-readable evidence — read the summary above.)"];
  }
  const lines: string[] = [];
  for (const item of items) {
    const where = item.locator === null ? "" : ` at \`${redactSecrets(item.locator)}\``;
    lines.push(`- ${item.label}${where}: we found ${formatValue(item.observed)}. It should be ${formatValue(item.expected)}.`);
    if (item.excerpt !== null && item.excerpt.length > 0) {
      lines.push(`  The exact markup we saw: ${formatValue(item.excerpt)}`);
    }
  }
  if (finding.evidence.length > items.length) {
    lines.push(`- (${String(finding.evidence.length - items.length)} further example(s) of the same problem are in the report.)`);
  }
  return lines;
}

function samplingCaveat(finding: ReportFinding): string | null {
  if (finding.sampling === null) return null;
  return `This came from ${String(finding.sampling.completed)} of the ${String(finding.sampling.selected)} ${finding.sampling.unit}(s) we sampled${finding.sampling.populationTotal === null ? "" : ` out of ${String(finding.sampling.populationTotal)} known`}, not from the whole site. Fix the pattern, not only the examples listed below.`;
}

function confidenceCaveat(finding: ReportFinding): string | null {
  if (finding.confirmation === "INFERRED") {
    return "We inferred this rather than confirming it directly, so check the evidence is really describing your site before you change anything.";
  }
  return null;
}

function severityLine(severity: Severity): string {
  switch (severity) {
    case "blocker":
      return "This is a launch blocker: nothing else on the report matters until it is fixed.";
    case "critical":
      return "This is critical — fix it before you send traffic to the site.";
    case "warning":
      return "This is a warning: worth fixing, but it will not stop your launch.";
    case "info":
      return "This is informational. Fix it if it is easy; it does not affect your score.";
  }
}

function bulletList(items: readonly string[], prefix = "- "): string {
  return items.map((item) => `${prefix}${item}`).join("\n");
}

function numbered(items: readonly string[]): string {
  return items.map((item, index) => `${String(index + 1)}. ${item}`).join("\n");
}

/* -------------------------------------------------------------------------- */
/* Secret findings get their own shape                                         */
/* -------------------------------------------------------------------------- */

function secretPrompt(finding: ReportFinding, profile: BuilderProfile): string {
  const locators = finding.evidence
    .map((item) => item.locator)
    .filter((locator): locator is string => locator !== null && locator.length > 0);

  return [
    `# ${finding.title}`,
    "",
    "**Do not paste the key itself anywhere — not into this prompt, not into a chat, not into an issue. It is deliberately not reproduced below.**",
    "",
    finding.summary,
    "",
    severityLine(finding.severity),
    "",
    "## Do these in this order. Order matters.",
    "",
    numbered([
      "Rotate the credential at the provider first, before you touch any code. Until you do, the old value is compromised no matter what you delete — it is already in someone's crawler, in your CDN cache and in the Wayback Machine.",
      "Store the new value where only your server can read it: your host's environment variables. On Vercel that is Project Settings → Environment Variables; on Netlify, Site configuration → Environment variables. Never in a file the browser downloads, and never in a variable whose name begins with `NEXT_PUBLIC_` or `VITE_`.",
      "Move the call that uses the key to the server — an API route, a server action, or an edge function — so the browser only ever sees your own endpoint.",
      locators.length > 0
        ? `Remove the old value from ${locators.map((locator) => `\`${locator}\``).join(", ")}, and from your git history if it was ever committed.`
        : "Remove the old value from the source it was found in, and from your git history if it was ever committed.",
      "Check the provider's audit or usage log for calls you did not make, in the window between when the key was published and when you rotated it.",
    ]),
    "",
    "## What tells you it worked",
    "",
    "Load the page, open DevTools → Network, and search the response bodies for the key's prefix. Zero matches. Then confirm the feature still works using the new server-side path.",
    "",
    "## Do not",
    "",
    bulletList([
      "Do not simply delete the line and redeploy without rotating. That fixes the symptom and leaves the key live.",
      "Do not paste the key into this or any other AI tool while fixing it.",
      ...profile.guardrails,
    ]),
    "",
  ].join("\n");
}

/* -------------------------------------------------------------------------- */
/* The main prompt                                                             */
/* -------------------------------------------------------------------------- */

function acceptance(finding: ReportFinding): readonly string[] {
  const verify = finding.fix?.verify ?? [];
  if (verify.length > 0) return verify;
  return [
    `Re-run the Preflight scan and confirm "${finding.title}" is no longer listed as a failure.`,
  ];
}

function whatToChange(finding: ReportFinding, family: FixFamily, profile: BuilderProfile): readonly string[] {
  const apply = finding.fix?.apply ?? [];
  const located = `Where this lives in ${profile.label}: ${profile.locate[family]}`;
  if (apply.length === 0) {
    return [located, `Make the change described above so that ${finding.title.toLowerCase()} is no longer true.`];
  }
  return [located, ...apply.map((step) => redactSecrets(step))];
}

/**
 * Build the copy-paste prompt for one finding.
 *
 * @param finding a FAIL finding from the report (a PASS has nothing to fix)
 * @param builder the dialect to write in — pass "generic" unless the stack
 *                fingerprint is high confidence (see `selectBuilder`)
 */
export function buildFixPrompt(finding: ReportFinding, builder: BuilderId): string {
  const profile = BUILDER_PROFILES[builder];
  if (isSecretFinding(finding.checkId)) return secretPrompt(finding, profile);

  const family = fixFamily(finding.checkId, finding.pillar);
  const caveats = [samplingCaveat(finding), confidenceCaveat(finding)].filter(
    (caveat): caveat is string => caveat !== null,
  );

  const sections: string[] = [
    `# ${finding.title}`,
    "",
    profile.opening,
    "",
    "## What is wrong",
    "",
    redactSecrets(finding.summary),
    "",
    `Why it matters: ${redactSecrets(finding.whyItMatters)}`,
    "",
    severityLine(finding.severity),
  ];

  if (caveats.length > 0) {
    sections.push("", ...caveats.map((caveat) => `_${caveat}_`));
  }

  sections.push(
    "",
    "## What we actually observed on your site",
    "",
    bulletList(evidenceLines(finding), ""),
    "",
    `## What to change (${FAMILY_LABEL[family]})`,
    "",
    numbered(whatToChange(finding, family, profile)),
    "",
    "## What tells you it worked",
    "",
    bulletList(acceptance(finding)),
    "",
    "## Do not change any of this",
    "",
    bulletList([...profile.guardrails, ...SHARED_GUARDRAILS]),
    "",
    profile.visual ? "## Finally" : "## When you are done",
    "",
    profile.closing,
    "",
  );

  return sections.join("\n");
}

/**
 * Build one prompt per fixable finding, in report order (worst first).
 * Only FAIL findings produce a prompt: there is nothing to fix in a PASS, an
 * UNKNOWN is a gap in our evidence rather than a fault on the site, and a
 * NOT_APPLICABLE does not apply.
 */
export function buildFixPrompts(
  findings: readonly ReportFinding[],
  builder: BuilderId,
): readonly FixPromptSummary[] {
  const rank: Readonly<Record<Severity, number>> = { blocker: 0, critical: 1, warning: 2, info: 3 };
  return findings
    .filter((finding) => finding.state === "FAIL")
    .slice()
    .sort((a, b) =>
      rank[a.severity] === rank[b.severity]
        ? a.checkId.localeCompare(b.checkId)
        : rank[a.severity] - rank[b.severity],
    )
    .map((finding) => ({
      checkId: finding.checkId,
      builder,
      prompt: buildFixPrompt(finding, builder),
    }));
}

/** Convenience: pick the dialect from a report's stack fingerprint. */
export function builderForStack(stack: StackFingerprint): BuilderId {
  return selectBuilder(stack.builder, stack.confidence);
}
