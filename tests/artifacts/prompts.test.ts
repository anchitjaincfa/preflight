// tests/artifacts/prompts.test.ts — the copy-paste fix prompts.

import { describe, expect, it } from "vitest";

import type { BuilderId, ReportFinding } from "@/contracts/api";
import { buildFixPrompt, buildFixPrompts, builderForStack, selectBuilder } from "@/lib/prompts";
import { buildDemoCheckResult } from "@/lib/demo/checks";
import { DEMO_CHECK_BY_ID } from "@/lib/demo/checks";
import { toReportFinding } from "@/lib/demo/findings";
import { DEMO_SCAN_BY_SEED_KEY } from "@/lib/demo/scans";

const ALL_BUILDERS: readonly BuilderId[] = [
  "lovable", "v0", "bolt", "replit", "framer", "webflow", "base44", "cursor", "generic",
];

function findingFor(checkId: string): ReportFinding {
  const template = DEMO_CHECK_BY_ID.get(checkId);
  if (template === undefined) throw new Error(`no demo check ${checkId}`);
  return toReportFinding(buildDemoCheckResult(template, "FAIL"));
}

describe("buildFixPrompt", () => {
  const ogImage = findingFor("metadata.open-graph-image");

  it("produces a prompt for every builder", () => {
    for (const builder of ALL_BUILDERS) {
      const prompt = buildFixPrompt(ogImage, builder);
      expect(prompt.length, builder).toBeGreaterThan(400);
      expect(prompt).toContain(ogImage.title);
    }
  });

  it("is deterministic", () => {
    expect(buildFixPrompt(ogImage, "lovable")).toBe(buildFixPrompt(ogImage, "lovable"));
  });

  it("carries the finding's concrete observed and expected values", () => {
    const prompt = buildFixPrompt(ogImage, "lovable");
    for (const item of ogImage.evidence) {
      expect(prompt).toContain(item.label);
      expect(prompt).toContain(String(item.observed));
      expect(prompt).toContain(String(item.expected));
      if (item.locator !== null) expect(prompt).toContain(item.locator);
    }
  });

  it("quotes the exact markup we saw, when we saw any", () => {
    const alt = findingFor("a11y.image-alt");
    const prompt = buildFixPrompt(alt, "cursor");
    const excerpt = alt.evidence.find((item) => item.excerpt !== null)?.excerpt ?? "";
    expect(excerpt.length).toBeGreaterThan(0);
    expect(prompt).toContain(excerpt);
  });

  it("states an acceptance criterion and a do-not list", () => {
    const prompt = buildFixPrompt(ogImage, "bolt");
    expect(prompt).toContain("## What tells you it worked");
    expect(prompt).toContain("## Do not change any of this");
  });

  it("repeats the sampling caveat when the finding was sampled", () => {
    const sampled = findingFor("seo.broken-links-sampled");
    expect(sampled.sampling).not.toBeNull();
    const prompt = buildFixPrompt(sampled, "generic");
    expect(prompt).toContain("not from the whole site");
  });

  it("flags an inferred finding as inferred", () => {
    expect(ogImage.confirmation).toBe("INFERRED");
    expect(buildFixPrompt(ogImage, "generic")).toContain("inferred this rather than confirming");
  });

  describe("visual builders get click-paths, not code", () => {
    for (const builder of ["framer", "webflow"] as const) {
      it(`${builder} names the settings panel and says there is no code`, () => {
        const prompt = buildFixPrompt(ogImage, builder);
        expect(prompt.toLowerCase()).toContain("no code");
        expect(prompt).toMatch(/Settings|Designer|panel/u);
        expect(prompt).not.toContain("<meta property=");
        expect(prompt).not.toContain("npm ");
        expect(prompt).toMatch(/Publish/u);
      });

      it(`${builder} admits it cannot set response headers instead of inventing a fix`, () => {
        const hsts = findingFor("security.hsts");
        const prompt = buildFixPrompt(hsts, builder);
        expect(prompt).toMatch(/does not (let you set|expose)/u);
        expect(prompt).toContain("Cloudflare");
      });
    }
  });

  it("tells Cursor to find the file before editing it", () => {
    const prompt = buildFixPrompt(findingFor("seo.meta-description"), "cursor");
    expect(prompt).toContain("grep -rn");
    expect(prompt).toContain("unified diff");
  });

  it("tells v0 to return the whole component", () => {
    const prompt = buildFixPrompt(ogImage, "v0");
    expect(prompt).toContain("complete updated file");
  });

  it("tells Lovable not to touch Supabase", () => {
    expect(buildFixPrompt(ogImage, "lovable")).toContain("Supabase");
  });

  it("never tells anyone to paste a secret", () => {
    for (const template of DEMO_CHECK_BY_ID.values()) {
      if (template.fail === undefined) continue;
      const finding = findingFor(template.id);
      for (const builder of ALL_BUILDERS) {
        const prompt = buildFixPrompt(finding, builder);
        expect(prompt, `${template.id}/${builder}`).not.toMatch(
          /paste (?:your |the )?(?:api key|secret|token|password)/iu,
        );
      }
    }
  });

  it("redacts credential-shaped values out of evidence before they reach a prompt", () => {
    const poisoned: ReportFinding = {
      ...ogImage,
      checkId: "metadata.open-graph-image",
      summary: "The build leaked sk-abcdefghijklmnopqrstuvwxyz012345 into the page.",
      evidence: [
        {
          kind: "text",
          label: "Inline script",
          observed: "STRIPE_SECRET_KEY=sk_live_51NabcdEFGHijklMNOP",
          expected: "no credential in client-visible code",
          locator: "script:nth-of-type(2)",
          excerpt: "const key = 'AIzaSyA1234567890123456789012345678901234'",
        },
      ],
    };
    const prompt = buildFixPrompt(poisoned, "cursor");
    expect(prompt).not.toContain("sk-abcdefghijklmnopqrstuvwxyz012345");
    expect(prompt).not.toContain("sk_live_51NabcdEFGHijklMNOP");
    expect(prompt).not.toContain("AIzaSyA1234567890123456789012345678901234");
    expect(prompt).toContain("[redacted by Preflight");
  });

  it("turns a credential finding into a rotation prompt that never shows the value", () => {
    const secret: ReportFinding = {
      ...ogImage,
      checkId: "security.inline-credential-signatures",
      title: "A private API key is visible in the page source",
      evidence: [
        {
          kind: "text",
          label: "Inline script",
          observed: "sk_live_51NabcdEFGHijklMNOP",
          expected: "no credential in client-visible code",
          locator: "script:nth-of-type(2)",
          excerpt: null,
        },
      ],
    };
    const prompt = buildFixPrompt(secret, "lovable");
    expect(prompt).not.toContain("sk_live_51NabcdEFGHijklMNOP");
    expect(prompt).toContain("Rotate the credential at the provider first");
    expect(prompt).toContain("script:nth-of-type(2)");
    expect(prompt).toContain("NEXT_PUBLIC_");
  });
});

describe("selectBuilder", () => {
  it("only speaks a tool's language at high confidence", () => {
    expect(selectBuilder("lovable", "high")).toBe("lovable");
    expect(selectBuilder("lovable", "medium")).toBe("generic");
    expect(selectBuilder("lovable", "low")).toBe("generic");
    expect(selectBuilder("lovable", "none")).toBe("generic");
    expect(selectBuilder(null, "high")).toBe("generic");
  });

  it("picks the dialect from a real seeded fingerprint", () => {
    const lovable = DEMO_SCAN_BY_SEED_KEY.get("scan:sample-report");
    expect(lovable?.stack.confidence).toBe("high");
    expect(builderForStack(lovable?.stack ?? ({} as never))).toBe("lovable");

    const anonymous = DEMO_SCAN_BY_SEED_KEY.get("scan:history-after");
    expect(anonymous?.stack.confidence).toBe("none");
    expect(builderForStack(anonymous?.stack ?? ({} as never))).toBe("generic");
  });
});

describe("buildFixPrompts", () => {
  const scan = DEMO_SCAN_BY_SEED_KEY.get("scan:sample-report");
  const prompts = buildFixPrompts((scan?.results ?? []).map(toReportFinding), "lovable");

  it("produces one prompt per failing check and none for the rest", () => {
    const failures = (scan?.results ?? []).filter((result) => result.state === "FAIL");
    expect(prompts.length).toBe(failures.length);
    expect(new Set(prompts.map((prompt) => prompt.checkId)).size).toBe(prompts.length);
  });

  it("puts blockers and criticals first", () => {
    const severities = prompts.map((prompt) => {
      const result = (scan?.results ?? []).find((entry) => entry.checkId === prompt.checkId);
      return result?.severity ?? "info";
    });
    const rank = { blocker: 0, critical: 1, warning: 2, info: 3 } as const;
    for (let index = 1; index < severities.length; index += 1) {
      const previous = severities[index - 1] ?? "info";
      const current = severities[index] ?? "info";
      expect(rank[previous]).toBeLessThanOrEqual(rank[current]);
    }
  });
});
