// tests/checks/transport/http.test.ts — HTTP-001..004 and HTML-001.

import { describe, expect, it } from "vitest";
import type { CheckResult, ScanSnapshot } from "@/contracts/scanner";
import { transportChecks } from "@/lib/checks/transport";
import { makeDom, makeSnapshot, runCheck, withUnavailable } from "./fixtures";

function run(id: string, snapshot: ScanSnapshot): CheckResult {
  return runCheck(transportChecks, id, snapshot) as CheckResult;
}

describe("HTTP-001 infrastructure.http-reachable", () => {
  const id = "infrastructure.http-reachable";

  it("passes on a 200 and says a single request is not uptime", () => {
    const result = run(id, makeSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("uptime");
  });

  it("fails CONFIRMED on a confirmed 5xx, with a full fix plan", () => {
    const result = run(id, makeSnapshot({ http: { status: 503 }, dom: null }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.severity).toBe("blocker");
    expect(result.fix.rollback.length).toBeGreaterThan(0);
  });

  it("is UNKNOWN, not FAIL, when the request never completed", () => {
    const result = run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null }));
    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.unmet.map((entry) => entry.capability)).toContain("http.root");
  });

  it("is UNKNOWN when the chain ends on a redirect rather than a page", () => {
    const result = run(id, makeSnapshot({ http: { status: 302 } }));
    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.reason).toBe("AMBIGUOUS_EVIDENCE");
  });
});

describe("HTTP-002 security.https-final-url", () => {
  const id = "security.https-final-url";

  it("passes on an https final URL", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("fails CONFIRMED when we land on plain http", () => {
    const result = run(
      id,
      makeSnapshot({ http: { finalUrl: "http://example.com/" }, finalUrl: "http://example.com/" }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
  });

  it("fails when a hop downgrades from https to http on the way", () => {
    const result = run(
      id,
      makeSnapshot({
        http: {
          redirects: [
            { from: "https://example.com/", status: 302, location: "http://example.com/go", to: "http://example.com/go" },
            { from: "http://example.com/go", status: 302, location: "https://example.com/", to: "https://example.com/" },
          ],
        },
      }),
    );
    expect(result.state).toBe("FAIL");
  });

  it("is UNKNOWN when there is no response at all", () => {
    const result = run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null }));
    expect(result.state).toBe("UNKNOWN");
  });
});

describe("HTTP-003 infrastructure.redirect-chain", () => {
  const id = "infrastructure.redirect-chain";

  it("passes with no redirects", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("fails above two hops", () => {
    const hop = (n: number) => ({
      from: `https://example.com/${n}`,
      status: 301,
      location: `https://example.com/${n + 1}`,
      to: `https://example.com/${n + 1}`,
    });
    const result = run(id, makeSnapshot({ http: { redirects: [hop(1), hop(2), hop(3)] } }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
  });

  it("fails on a loop even within the hop limit", () => {
    const result = run(
      id,
      makeSnapshot({
        http: {
          redirects: [
            { from: "https://example.com/a", status: 302, location: "https://example.com/b", to: "https://example.com/b" },
            { from: "https://example.com/b", status: 302, location: "https://example.com/b", to: "https://example.com/b" },
          ],
        },
      }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("twice");
  });

  it("is UNKNOWN when the navigation never completed", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("HTTP-004 infrastructure.html-content-type", () => {
  const id = "infrastructure.html-content-type";

  it("passes on text/html with a charset", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("fails CONFIRMED when HTML is served as plain text", () => {
    const result = run(id, makeSnapshot({ http: { contentType: "text/plain" } }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("text/plain");
  });

  it("is UNKNOWN, not FAIL, when the header is absent entirely", () => {
    const result = run(id, makeSnapshot({ http: { contentType: null } }));
    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.reason).toBe("AMBIGUOUS_EVIDENCE");
  });

  it("is UNKNOWN when there is no response", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("HTML-001 infrastructure.html-substance", () => {
  const id = "infrastructure.html-substance";

  it("is info with weight zero and never fails", () => {
    const result = run(id, makeSnapshot());
    expect(result.severity).toBe("info");
    expect(result.weight).toBe(0);
    expect(result.state).toBe("PASS");
  });

  it("explains a javascript shell rather than failing it", () => {
    const result = run(
      id,
      makeSnapshot({ dom: makeDom({ documentKind: "spa_shell", text: { textContentChars: 8, wordCount: 1, excerpt: null } }) }),
    );
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("JavaScript shell");
  });

  it("is NOT_APPLICABLE for a non-HTML document", () => {
    const result = run(id, makeSnapshot({ dom: makeDom({ documentKind: "non_html" }) }));
    expect(result.state).toBe("NOT_APPLICABLE");
  });

  it("is UNKNOWN when the body could not be parsed", () => {
    const result = run(id, makeSnapshot({ capabilities: withUnavailable("dom.raw"), dom: null }));
    expect(result.state).toBe("UNKNOWN");
  });
});
