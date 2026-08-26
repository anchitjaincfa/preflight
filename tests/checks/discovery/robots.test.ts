// tests/checks/discovery/robots.test.ts
// ROBOTS-002 is the second blocker in this group, and the one most likely to be
// got wrong: a naive parser that flattens every rule into one list will report
// half the web as blocked. The precedence tests below are the point of the file.

import { describe, expect, it } from "vitest";
import { discoveryChecks } from "@/lib/checks/discovery";
import type { CheckResult, ScanSnapshot } from "@/contracts/scanner";
import { makeCapabilities, makeSnapshot, robotsResource } from "./fixtures";

function run(id: string, snapshot: ScanSnapshot): CheckResult {
  const definition = discoveryChecks.find((candidate) => candidate.id === id);
  if (definition === undefined) throw new Error(`no check ${id}`);
  return definition.evaluate(snapshot);
}

function withRobots(text: string, status = 200): ScanSnapshot {
  return makeSnapshot({ robots: robotsResource(text, status) });
}

const DISALLOW = "seo.robots-disallow-all";
const INVENTORY = "seo.robots-txt";
const AI = "aeo.ai-crawler-rules";

describe("ROBOTS-002 seo.robots-disallow-all", () => {
  it("is a blocker", () => {
    const definition = discoveryChecks.find((candidate) => candidate.id === DISALLOW);
    expect(definition?.severity).toBe("blocker");
    expect(definition?.weight).toBe(8);
  });

  it("fails CONFIRMED on a blanket Disallow: / under User-agent: *", () => {
    const result = run(DISALLOW, withRobots("User-agent: *\nDisallow: /\n"));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.summary).toContain("Googlebot");
    expect(result.fix.rollback.length).toBeGreaterThan(0);
  });

  it("does NOT fail when the Disallow: / sits in a group that does not match", () => {
    // The whole point of user-agent precedence: this file says nothing to Google.
    const result = run(
      DISALLOW,
      withRobots("User-agent: SemrushBot\nDisallow: /\n\nUser-agent: AhrefsBot\nDisallow: /\n"),
    );
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("allows search engines to crawl");
  });

  it("lets a specific Googlebot group override a blanket wildcard block", () => {
    const result = run(
      DISALLOW,
      withRobots("User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nAllow: /\n"),
    );
    // Googlebot's own group wins; Bingbot is still blocked by the wildcard.
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("Bingbot");
    expect(result.summary).not.toContain("Googlebot is blocked");
  });

  it("passes when a wildcard block is lifted for both search crawlers", () => {
    const result = run(
      DISALLOW,
      withRobots(
        "User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nAllow: /\n\nUser-agent: bingbot\nAllow: /\n",
      ),
    );
    expect(result.state).toBe("PASS");
  });

  it("does not fail on a narrow disallow that does not cover the scanned path", () => {
    const result = run(DISALLOW, withRobots("User-agent: *\nDisallow: /admin/\nDisallow: /api/\n"));
    expect(result.state).toBe("PASS");
  });

  it("treats a missing robots.txt as default allow, never a failure", () => {
    const result = run(DISALLOW, withRobots("", 404));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("no robots.txt");
  });

  it("returns UNKNOWN with a populated gate when robots.txt was never fetched", () => {
    const result = run(
      DISALLOW,
      makeSnapshot({
        capabilities: makeCapabilities({
          robots: { state: "UNAVAILABLE", sourceStep: "fetch_policies", reason: "TIMEOUT", errorId: "err-3" },
        }),
      }),
    );
    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.unmet[0]?.capability).toBe("robots");
  });
});

describe("ROBOTS-001 seo.robots-txt", () => {
  it("is info with weight 0 and never fails", () => {
    const definition = discoveryChecks.find((candidate) => candidate.id === INVENTORY);
    expect(definition?.severity).toBe("info");
    expect(definition?.weight).toBe(0);

    for (const snapshot of [
      withRobots("", 404),
      withRobots("User-agent: *\nDisallow: /\n"),
      withRobots("User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n"),
    ]) {
      expect(run(INVENTORY, snapshot).state).not.toBe("FAIL");
    }
  });

  it("says a missing robots.txt means default allow", () => {
    const result = run(INVENTORY, withRobots("", 404));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("every crawler is allowed");
    expect(result.summary).toContain("not a problem");
  });
});

describe("ROBOTS-003 aeo.ai-crawler-rules", () => {
  it("passes and says so when no robots.txt exists", () => {
    const result = run(AI, withRobots("", 404));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("allowed by default");
  });

  it("passes when AI crawlers are allowed", () => {
    const result = run(AI, withRobots("User-agent: *\nAllow: /\n"));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("GPTBot");
  });

  it("reports a block as a description, with the deliberate-policy caveat", () => {
    const result = run(AI, withRobots("User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow: /\n"));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    // Blocking AI crawlers may be policy, so we never call it CONFIRMED-wrong.
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("blocked them on purpose");
    expect(result.summary).toContain("description, not a defect");
  });

  it("does not report Google-Extended as blocked when only Googlebot has rules", () => {
    const result = run(AI, withRobots("User-agent: Googlebot\nDisallow: /private/\n"));
    expect(result.state).toBe("PASS");
  });
});
