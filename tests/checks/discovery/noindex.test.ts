// tests/checks/discovery/noindex.test.ts
// SEO-001 is the flagship finding: it is the reason a launched site can be
// completely invisible while looking perfect. These tests pin down both places
// the directive can hide, the CONFIRMED confirmation, and — just as important —
// the cases where we must NOT fail.

import { describe, expect, it } from "vitest";
import { discoveryChecks } from "@/lib/checks/discovery";
import type { CheckResult, ScanSnapshot } from "@/contracts/scanner";
import { makeCapabilities, makeDom, makeSnapshot, meta } from "./fixtures";

function run(id: string, snapshot: ScanSnapshot): CheckResult {
  const definition = discoveryChecks.find((candidate) => candidate.id === id);
  if (definition === undefined) throw new Error(`no check ${id}`);
  return definition.evaluate(snapshot);
}

const NOINDEX = "seo.noindex";

describe("SEO-001 seo.noindex", () => {
  it("is a blocker whose weight comes from the severity table", () => {
    const definition = discoveryChecks.find((candidate) => candidate.id === NOINDEX);
    expect(definition?.severity).toBe("blocker");
    expect(definition?.weight).toBe(8);
  });

  it("fails CONFIRMED on a robots meta tag in <head>", () => {
    const dom = makeDom({ metas: [...makeDom().metas, meta("robots", "noindex, nofollow")] });
    const result = run(NOINDEX, makeSnapshot({ dom }));

    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.severity).toBe("blocker");
    expect(result.fix.apply.length).toBeGreaterThan(0);
    expect(result.summary).toContain("not to index");
  });

  it("fails CONFIRMED on an X-Robots-Tag response header, with no HTML tag at all", () => {
    const result = run(
      NOINDEX,
      makeSnapshot({ headers: { "content-type": ["text/html"], "x-robots-tag": ["noindex"] } }),
    );

    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.summary).toContain("X-Robots-Tag");
    const header = result.evidence.find((item) => item.kind === "header");
    expect(header).toBeDefined();
  });

  it("treats `none` as noindex", () => {
    const dom = makeDom({ metas: [meta("robots", "none")] });
    const result = run(NOINDEX, makeSnapshot({ dom }));
    expect(result.state).toBe("FAIL");
  });

  it("honours a googlebot-specific X-Robots-Tag qualifier", () => {
    const result = run(
      NOINDEX,
      makeSnapshot({ headers: { "content-type": ["text/html"], "x-robots-tag": ["googlebot: noindex, nofollow"] } }),
    );
    expect(result.state).toBe("FAIL");
  });

  it("ignores an X-Robots-Tag aimed at a bot that is not a search engine", () => {
    const result = run(
      NOINDEX,
      makeSnapshot({ headers: { "content-type": ["text/html"], "x-robots-tag": ["ahrefsbot: noindex"] } }),
    );
    expect(result.state).toBe("PASS");
  });

  it("does not confuse a colon inside a directive with a user-agent qualifier", () => {
    const result = run(
      NOINDEX,
      makeSnapshot({
        headers: { "content-type": ["text/html"], "x-robots-tag": ["max-snippet:-1, max-image-preview:large"] },
      }),
    );
    expect(result.state).toBe("PASS");
  });

  it("reports the tag's position rather than treating <body> as absent", () => {
    // Next.js streams metadata into <body>. A noindex there is still a noindex.
    const dom = makeDom({ metas: [meta("robots", "noindex", "name", "body")] });
    const result = run(NOINDEX, makeSnapshot({ dom }));

    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("outside <head>");
  });

  it("passes when the directives explicitly allow indexing", () => {
    const dom = makeDom({ metas: [meta("robots", "index, follow")] });
    const result = run(NOINDEX, makeSnapshot({ dom }));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("Nothing on this page stops Google indexing it");
  });

  it("states the JavaScript limitation in every answer it gives", () => {
    for (const snapshot of [makeSnapshot(), makeSnapshot({ dom: makeDom({ metas: [meta("robots", "noindex")] }) })]) {
      const result = run(NOINDEX, snapshot);
      expect(result.summary).toContain("JavaScript");
    }
  });

  it("returns UNKNOWN, not PASS, when the headers are clean but the HTML is unreadable", () => {
    const result = run(
      NOINDEX,
      makeSnapshot({
        dom: null,
        capabilities: makeCapabilities({
          "dom.raw": { state: "UNAVAILABLE", sourceStep: "parse_root", reason: "PARSE_FAILED", errorId: "err-2" },
        }),
      }),
    );

    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.unmet.length).toBeGreaterThan(0);
    expect(result.gate.reason).toBe("AMBIGUOUS_EVIDENCE");
  });

  it("returns UNKNOWN with a populated gate when the root was never fetched", () => {
    const result = run(NOINDEX, makeSnapshot({ root: null, capabilities: makeCapabilities({
      "http.root": { state: "UNAVAILABLE", sourceStep: "capture_root", reason: "FETCH_FAILED", errorId: "err-1" },
    }) }));

    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.unmet[0]?.capability).toBe("http.root");
  });
});
