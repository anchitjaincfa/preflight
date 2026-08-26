// tests/collectors/capture-root.test.ts
import { describe, expect, it } from "vitest";

import { collectRoot } from "@/lib/collectors/capture-root";
import { deriveCapabilities } from "@/lib/collectors/capabilities";
import { makeCtx, makeFakeFetcher } from "./fake-fetcher";

const ROOT_BUDGET = { requests: 6, decodedBytes: 2 * 1024 * 1024 };

const CONTENTFUL = `<!doctype html><html lang="en"><head><title>Acme</title>
<meta name="description" content="d"></head><body><main><h1>Acme</h1>
<p>${"Acme builds dependable widgets for teams that ship every week. ".repeat(12)}</p>
</main></body></html>`;

const SHELL = `<!doctype html><html lang="en"><head><title>App</title>
<script type="module" src="/assets/index-abc.js"></script></head>
<body><div id="root"></div></body></html>`;

function capability(part: Awaited<ReturnType<typeof collectRoot>>, name: string) {
  return part.capabilities.find((entry) => entry.capability === name)?.status;
}

describe("collectRoot", () => {
  it("captures dns, tls, http and a contentful dom", async () => {
    const fetcher = makeFakeFetcher({ "https://example.test/": { body: CONTENTFUL } });
    const part = await collectRoot(
      makeCtx({ stepKey: "capture_root", fetcher, budget: ROOT_BUDGET }),
    );

    expect(part.status).toBe("succeeded");
    expect(part.target?.asciiHostname).toBe("example.test");
    expect(part.target?.finalUrl).toBe("https://example.test/");
    expect(part.dns).toHaveLength(1);
    expect(part.dns[0]?.allAnswersAllowed).toBe(true);
    expect(part.tls[0]?.protocol).toBe("TLSv1.3");
    expect(part.root?.dom?.documentKind).toBe("contentful_html");

    expect(capability(part, "dns.public")?.state).toBe("AVAILABLE");
    expect(capability(part, "tls.observed")?.state).toBe("AVAILABLE");
    expect(capability(part, "http.root")?.state).toBe("AVAILABLE");
    expect(capability(part, "dom.raw")?.state).toBe("AVAILABLE");
    expect(capability(part, "html.meaningful")?.state).toBe("AVAILABLE");
    // We never run a headless browser, and we say so.
    expect(capability(part, "dom.rendered")).toEqual({
      state: "UNAVAILABLE",
      sourceStep: "capture_root",
      reason: "MANUAL_ONLY",
      errorId: null,
    });
    expect(part.budgetUsed.requests).toBe(1);
  });

  it("gates html.meaningful to UNAVAILABLE/SPA_SHELL for a js-only shell", async () => {
    const fetcher = makeFakeFetcher({ "https://example.test/": { body: SHELL } });
    const part = await collectRoot(
      makeCtx({ stepKey: "capture_root", fetcher, budget: ROOT_BUDGET }),
    );

    expect(part.root?.dom?.documentKind).toBe("spa_shell");
    // Transport evidence still stands...
    expect(capability(part, "http.root")?.state).toBe("AVAILABLE");
    expect(capability(part, "tls.observed")?.state).toBe("AVAILABLE");
    expect(capability(part, "dom.raw")?.state).toBe("AVAILABLE");
    // ...but content evidence does not.
    expect(capability(part, "html.meaningful")).toMatchObject({
      state: "UNAVAILABLE",
      reason: "SPA_SHELL",
    });
  });

  it("turns a fetch failure into UNAVAILABLE capabilities, not an exception", async () => {
    const fetcher = makeFakeFetcher({
      "https://example.test/": { outcome: "error" },
    });
    const part = await collectRoot(
      makeCtx({ stepKey: "capture_root", fetcher, budget: ROOT_BUDGET }),
    );

    expect(part.status).toBe("failed");
    expect(capability(part, "http.root")).toMatchObject({ state: "UNAVAILABLE", reason: "TIMEOUT" });
    expect(capability(part, "html.meaningful")?.state).toBe("UNAVAILABLE");
    expect(part.errors).toHaveLength(1);
    expect(part.errors[0]?.class).toBe("TOTAL_TIMEOUT");
    // Nothing was fabricated.
    expect(part.root).toBeNull();
  });

  it("rejects an unusable target url before any request", async () => {
    const fetcher = makeFakeFetcher({});
    const part = await collectRoot(
      makeCtx({
        stepKey: "capture_root",
        fetcher,
        budget: ROOT_BUDGET,
        job: {
          id: "job_x",
          source: "public",
          profile: "core",
          requestedUrl: "javascript:alert(1)",
          createdAt: "2026-06-01T00:00:00.000Z",
          startedAt: "2026-06-01T00:00:00.000Z",
        },
      }),
    );
    expect(part.status).toBe("failed");
    expect(fetcher.calls).toHaveLength(0);
    expect(capability(part, "target.normalized")).toMatchObject({
      state: "UNAVAILABLE",
      reason: "PARSE_FAILED",
    });
  });

  it("classifies a non-html root as NOT_APPLICABLE rather than a failure", async () => {
    const fetcher = makeFakeFetcher({
      "https://example.test/": { body: "%PDF-1.7", contentType: "application/pdf" },
    });
    const part = await collectRoot(
      makeCtx({ stepKey: "capture_root", fetcher, budget: ROOT_BUDGET }),
    );
    expect(capability(part, "dom.raw")?.state).toBe("NOT_APPLICABLE");
    expect(capability(part, "html.meaningful")?.state).toBe("NOT_APPLICABLE");
    expect(capability(part, "http.root")?.state).toBe("AVAILABLE");
  });

  it("never dials when the request budget is already spent", async () => {
    const fetcher = makeFakeFetcher({ "https://example.test/": { body: CONTENTFUL } });
    const part = await collectRoot(
      makeCtx({
        stepKey: "capture_root",
        fetcher,
        budget: { requests: 0, decodedBytes: 0 },
      }),
    );
    expect(fetcher.calls).toHaveLength(0);
    expect(capability(part, "http.root")).toMatchObject({
      state: "UNAVAILABLE",
      reason: "BUDGET_EXHAUSTED",
    });
  });

  it("leaves every undeclared capability NOT_COLLECTED after derivation", async () => {
    const fetcher = makeFakeFetcher({ "https://example.test/": { body: CONTENTFUL } });
    const part = await collectRoot(
      makeCtx({ stepKey: "capture_root", fetcher, budget: ROOT_BUDGET }),
    );
    const capabilities = deriveCapabilities([part]);
    expect(capabilities["robots"]).toEqual({
      state: "UNAVAILABLE",
      sourceStep: null,
      reason: "NOT_COLLECTED",
      errorId: null,
    });
    expect(capabilities["psi"].state).toBe("UNAVAILABLE");
    expect(Object.keys(capabilities)).toHaveLength(18);
  });
});
