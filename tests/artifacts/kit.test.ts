// tests/artifacts/kit.test.ts — the ZIP manifest and its README.

import { describe, expect, it } from "vitest";

import { archiveName, buildArtifactManifest, fixKitReadme } from "@/lib/artifacts";
import { DEMO_SCAN_BY_SEED_KEY } from "@/lib/demo/scans";

const scan = DEMO_SCAN_BY_SEED_KEY.get("scan:sample-report");
const artifacts = scan?.artifacts ?? [];

describe("buildArtifactManifest", () => {
  const manifest = buildArtifactManifest({
    jobId: scan?.jobId ?? "",
    host: scan?.host ?? "",
    demo: true,
    artifacts,
  });

  it("indexes every artifact exactly once", () => {
    expect(manifest.entries.length).toBe(artifacts.length);
    expect(new Set(manifest.entries.map((entry) => entry.path)).size).toBe(artifacts.length);
  });

  it("carries the four steps on every entry", () => {
    for (const entry of manifest.entries) {
      expect(entry.precheck.length).toBeGreaterThan(0);
      expect(entry.apply.length).toBeGreaterThan(0);
      expect(entry.verify.length).toBeGreaterThan(0);
      expect(entry.rollback.length).toBeGreaterThan(0);
    }
  });

  it("counts real UTF-8 bytes, not code units", () => {
    const emoji = buildArtifactManifest({
      jobId: "j",
      host: "h.example",
      demo: false,
      artifacts: [
        {
          kind: "k", filename: "f.txt", language: "text", content: "\u{1F680}",
          additive: true, precheck: "p", apply: "a", verify: "v", rollback: "r", notes: null,
        },
      ],
    });
    expect(emoji.entries[0]?.bytes).toBe(4);
  });

  it("reports whether the whole kit is additive", () => {
    expect(manifest.allAdditive).toBe(true);
    const blocked = DEMO_SCAN_BY_SEED_KEY.get("scan:blocked-noindex");
    const withPlan = buildArtifactManifest({
      jobId: blocked?.jobId ?? "",
      host: blocked?.host ?? "",
      demo: true,
      artifacts: blocked?.artifacts ?? [],
    });
    expect(withPlan.allAdditive).toBe(false);
  });

  it("names the archive safely", () => {
    expect(archiveName("getluma.example")).toBe("preflight-fix-kit-getluma.example.zip");
    expect(archiveName("../../etc/passwd")).toBe("preflight-fix-kit-..-..-etc-passwd.zip");
    expect(archiveName("../../etc/passwd")).not.toContain("/");
    expect(archiveName("")).toBe("preflight-fix-kit-site.zip");
  });

  it("includes the README's own bytes in the total", () => {
    const sum = manifest.entries.reduce((total, entry) => total + entry.bytes, 0);
    expect(manifest.totalBytes).toBeGreaterThan(sum);
  });
});

describe("fixKitReadme", () => {
  const readme = fixKitReadme("getluma.example", artifacts, true);

  it("indexes every file with its four steps", () => {
    for (const artifact of artifacts) {
      expect(readme).toContain(artifact.filename);
    }
    expect(readme).toContain("**PRECHECK:**");
    expect(readme).toContain("**ROLLBACK:**");
  });

  it("says nothing has been applied", () => {
    expect(readme).toContain("Nothing here has been applied to your site");
  });

  it("repeats the report-only warning", () => {
    expect(readme).toContain("Content-Security-Policy-Report-Only");
    expect(readme.toLowerCase()).toContain("protects nothing on its own");
  });

  it("labels a demo kit as demo", () => {
    expect(readme).toContain("seeded demo data");
    expect(fixKitReadme("x.example", artifacts, false)).not.toContain("seeded demo data");
  });

  it("says the kit is empty rather than padding it", () => {
    const empty = fixKitReadme("x.example", [], false);
    expect(empty).toContain("This kit is empty");
    expect(empty).not.toContain("###");
  });
});
