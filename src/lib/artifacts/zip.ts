// src/lib/artifacts/zip.ts — the manifest and the README that index the fix kit.
//
// The ZIP itself is assembled in the browser (jszip, in the report's FixKit
// component) from the artifacts already on the page. This module produces the
// two things that are not artifacts: a manifest describing the archive, and the
// README that goes inside it.
//
// Pure. No I/O, no clock, no archive library.

import type { ArtifactSummary } from "@/contracts/api";

export interface ManifestEntry {
  /** Path inside the archive. May contain "/" — jszip reads that as a folder. */
  readonly path: string;
  readonly kind: string;
  readonly language: string;
  readonly bytes: number;
  readonly additive: boolean;
  readonly precheck: string;
  readonly apply: string;
  readonly verify: string;
  readonly rollback: string;
  readonly notes: string | null;
}

export interface ArtifactManifest {
  readonly schemaVersion: "fix-kit/1";
  readonly host: string;
  readonly jobId: string;
  readonly demo: boolean;
  readonly archiveName: string;
  readonly readmePath: "README.md";
  readonly totalBytes: number;
  readonly entries: readonly ManifestEntry[];
  /** True when every entry is additive. False means read the flagged entry first. */
  readonly allAdditive: boolean;
}

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function archiveName(host: string): string {
  const safe = host.replace(/[^a-z0-9.-]+/giu, "-").replace(/^-+|-+$/gu, "");
  return `preflight-fix-kit-${safe.length === 0 ? "site" : safe}.zip`;
}

export function buildArtifactManifest(input: {
  readonly jobId: string;
  readonly host: string;
  readonly demo: boolean;
  readonly artifacts: readonly ArtifactSummary[];
}): ArtifactManifest {
  const entries: readonly ManifestEntry[] = input.artifacts.map((artifact) => ({
    path: artifact.filename,
    kind: artifact.kind,
    language: artifact.language,
    bytes: utf8Bytes(artifact.content),
    additive: artifact.additive,
    precheck: artifact.precheck,
    apply: artifact.apply,
    verify: artifact.verify,
    rollback: artifact.rollback,
    notes: artifact.notes,
  }));

  const readmeBytes = utf8Bytes(fixKitReadme(input.host, input.artifacts, input.demo));

  return {
    schemaVersion: "fix-kit/1",
    host: input.host,
    jobId: input.jobId,
    demo: input.demo,
    archiveName: archiveName(input.host),
    readmePath: "README.md",
    totalBytes: entries.reduce((total, entry) => total + entry.bytes, readmeBytes),
    entries,
    allAdditive: entries.every((entry) => entry.additive),
  };
}

/** The README written into the root of the archive. */
export function fixKitReadme(
  host: string,
  artifacts: readonly ArtifactSummary[],
  demo: boolean,
): string {
  const lines: string[] = [`# Preflight fix kit — ${host}`, ""];

  if (demo) {
    lines.push(
      "> **These files are seeded demo data.** Nothing in this kit was generated from a",
      "> real site. Do not deploy any of it.",
      "",
    );
  }

  lines.push(
    "Every file here was generated because a specific check on your report FAILED. If a",
    "check passed, or we could not tell, there is no file for it — this kit is a record of",
    "what we actually found, not a starter pack.",
    "",
    "**Nothing here has been applied to your site.** These are suggestions you download,",
    "read, and decide about. We have no access to your hosting, your repository or your",
    "DNS, and we never will.",
    "",
    "## How to use this kit",
    "",
    "Work one file at a time, in this order, and do not batch them:",
    "",
    "1. **PRECHECK** — confirm the problem is still there and capture what you are about",
    "   to change. This is your rollback.",
    "2. **APPLY** — make the change. Deploy to a preview URL first where your host offers",
    "   one.",
    "3. **VERIFY** — run the stated observation. If you cannot observe the change, treat",
    "   it as not done.",
    "4. **ROLLBACK** — the exact way back, if the verify goes badly.",
    "",
    "Re-run the Preflight scan when you are finished. The report will tell you which",
    "checks moved.",
    "",
    "## Two things that will bite you",
    "",
    "- **Additive only.** Where your site already had a file, this kit contains a merge",
    "  plan under `merge-plans/` instead of a replacement. Read the plan; do not paste it",
    "  into the file it describes.",
    "- **Every CSP here is `Content-Security-Policy-Report-Only`.** Report-only observes",
    "  and reports; it protects nothing on its own. That is deliberate — we sampled a few",
    "  of your pages over HTTP and cannot see what your site loads at runtime. Enforcing",
    "  an untested policy commonly breaks analytics, tag managers, Google Fonts, Supabase",
    "  and Stripe calls, embedded video, and inline hydration scripts. Run it report-only",
    "  for a week, read the console warnings, widen the directives, and only then think",
    "  about enforcing.",
    "",
  );

  if (artifacts.length === 0) {
    lines.push(
      "## Contents",
      "",
      "This kit is empty. No check produced a file-shaped fix, and we have not padded it",
      "with placeholder files to make it look fuller.",
      "",
    );
    return lines.join("\n");
  }

  lines.push("## Contents", "");
  for (const artifact of artifacts) {
    lines.push(
      `### \`${artifact.filename}\``,
      "",
      `- **Kind:** ${artifact.kind}${artifact.additive ? "" : " — **not purely additive: this one changes existing content, read it first**"}`,
      `- **PRECHECK:** ${artifact.precheck}`,
      `- **APPLY:** ${artifact.apply}`,
      `- **VERIFY:** ${artifact.verify}`,
      `- **ROLLBACK:** ${artifact.rollback}`,
    );
    if (artifact.notes !== null && artifact.notes.length > 0) {
      lines.push(`- **Notes:** ${artifact.notes}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}
