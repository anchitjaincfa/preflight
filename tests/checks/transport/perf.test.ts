// tests/checks/transport/perf.test.ts — PERF-001..005.

import { describe, expect, it } from "vitest";
import type { CheckResult, ScanSnapshot } from "@/contracts/scanner";
import { transportChecks } from "@/lib/checks/transport";
import {
  anchor,
  image,
  link,
  makeDom,
  makeSnapshot,
  runCheck,
  script,
  stylesheet,
  withUnavailable,
} from "./fixtures";

function run(id: string, snapshot: ScanSnapshot): CheckResult {
  return runCheck(transportChecks, id, snapshot) as CheckResult;
}

describe("PERF-001 performance.scanner-ttfb", () => {
  const id = "performance.scanner-ttfb";

  it("passes under the threshold and names the region caveat", () => {
    const result = run(id, makeSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("from our scanner's region");
  });

  it("fails INFERRED above the threshold, never CONFIRMED", () => {
    const result = run(
      id,
      makeSnapshot({ http: { timingMs: { dns: 5, connect: 10, tls: 15, ttfb: 1900, total: 2100 } } }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("cold start");
  });

  it("is UNKNOWN when no timing was captured", () => {
    const result = run(
      id,
      makeSnapshot({ http: { timingMs: { dns: null, connect: null, tls: null, ttfb: null, total: 900 } } }),
    );
    expect(result.state).toBe("UNKNOWN");
  });

  it("is UNKNOWN when the request never happened", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("PERF-002 performance.root-html-bytes", () => {
  const id = "performance.root-html-bytes";

  it("passes on a small document and says it is not total page weight", () => {
    const result = run(id, makeSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("not your total page weight");
  });

  it("fails CONFIRMED above the decoded-byte limit", () => {
    const result = run(id, makeSnapshot({ http: { decodedBytes: 900_000, wireBytes: 890_000 } }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.summary).toContain("not your total page weight");
  });

  it("is UNKNOWN when we truncated the body below the limit", () => {
    const result = run(id, makeSnapshot({ http: { truncated: true, decodedBytes: 100_000 } }));
    expect(result.state).toBe("UNKNOWN");
  });

  it("is UNKNOWN with no response", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("PERF-003 performance.blocking-markup", () => {
  const id = "performance.blocking-markup";

  it("passes on deferred scripts", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("fails INFERRED on several plain script tags and admits it cannot see the head", () => {
    const result = run(
      id,
      makeSnapshot({
        dom: makeDom({
          scripts: [
            script({ src: "https://example.com/a.js", defer: false }),
            script({ src: "https://example.com/b.js", defer: false }),
            script({ src: "https://example.com/c.js", defer: false }),
          ],
        }),
      }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("head or the body");
  });

  it("is UNKNOWN on a javascript shell rather than failing it", () => {
    const result = run(id, makeSnapshot({ dom: makeDom({ documentKind: "spa_shell" }) }));
    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.unmet.map((entry) => entry.capability)).toContain("html.meaningful");
  });

  it("is NOT_APPLICABLE for a non-HTML document", () => {
    expect(run(id, makeSnapshot({ dom: makeDom({ documentKind: "non_html" }) })).state).toBe(
      "NOT_APPLICABLE",
    );
  });
});

describe("PERF-004 performance.image-markup", () => {
  const id = "performance.image-markup";

  it("passes when images declare dimensions", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("passes with a clear note when there are no images at all", () => {
    const result = run(id, makeSnapshot({ dom: makeDom({ images: [] }) }));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("no image tags");
  });

  it("fails INFERRED when images have no width or height", () => {
    const result = run(
      id,
      makeSnapshot({
        dom: makeDom({
          images: [
            image({ src: "/a.png", width: null, height: null }),
            image({ src: "/b.png", width: null, height: null }),
          ],
        }),
      }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
  });

  it("is UNKNOWN on a javascript shell", () => {
    expect(run(id, makeSnapshot({ dom: makeDom({ documentKind: "spa_shell" }) })).state).toBe("UNKNOWN");
  });
});

describe("PERF-005 performance.font-loading", () => {
  const id = "performance.font-loading";

  it("passes when there are no font preloads to get wrong", () => {
    const result = run(id, makeSnapshot());
    expect(result.state).toBe("PASS");
  });

  it("fails INFERRED on a font preload without crossorigin", () => {
    const preload = link({
      hrefRaw: "/fonts/inter.woff2",
      hrefResolved: "https://example.com/fonts/inter.woff2",
      rel: ["preload"],
      anchor: anchor(
        "/root/dom/links/0",
        "link[rel=preload]",
        '<link rel="preload" as="font" type="font/woff2" href="/fonts/inter.woff2">',
      ),
    });
    const result = run(id, makeSnapshot({ dom: makeDom({ links: [preload] }) }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("crossorigin");
  });

  it("passes when the same preload carries crossorigin", () => {
    const preload = link({
      hrefRaw: "/fonts/inter.woff2",
      hrefResolved: "https://example.com/fonts/inter.woff2",
      rel: ["preload"],
      anchor: anchor(
        "/root/dom/links/0",
        "link[rel=preload]",
        '<link rel="preload" as="font" type="font/woff2" href="/fonts/inter.woff2" crossorigin>',
      ),
    });
    expect(run(id, makeSnapshot({ dom: makeDom({ links: [preload] }) })).state).toBe("PASS");
  });

  it("mentions an unconnected third-party font host without failing for it", () => {
    const result = run(
      id,
      makeSnapshot({
        dom: makeDom({
          links: [],
          stylesheets: [stylesheet({ href: "https://fonts.googleapis.com/css2?family=Inter" })],
        }),
      }),
    );
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("fonts.googleapis.com");
  });

  it("is UNKNOWN when the markup could not be parsed", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("dom.raw"), dom: null })).state).toBe(
      "UNKNOWN",
    );
  });
});
