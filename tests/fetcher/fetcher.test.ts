/**
 * tests/fetcher/fetcher.test.ts
 *
 * End to end through the real decision engine, with a fake resolver and a fake
 * socket. Every assertion about a *block* also asserts that no dial happened -
 * a fetcher that connects and then discards the answer has already leaked the
 * request.
 */
import { describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { Buffer } from "node:buffer";
import { createFetcherCore } from "../../src/lib/fetcher/core";
import { BudgetLedgerImpl } from "../../src/lib/fetcher/budget";
import { parseRobots } from "../../src/lib/fetcher/robots";
import type { SafeFetchRequest, SafeFetchResult } from "@/contracts/fetcher";
import {
  TEST_LIMITS,
  fakeResolver,
  fakeTransport,
  gzipBomb,
  type ScriptedResponse,
} from "./helpers";
import {
  PinnedAddressMismatchError,
  type TransportRequest,
} from "../../src/lib/fetcher/transport";

const ZONES = {
  "site.example.org": { v4: ["203.0.114.10"] },
  "other.example.org": { v4: ["203.0.114.20"] },
  "internal.example.org": { v4: ["10.0.0.5"] },
  "metadata.example.org": { v4: ["169.254.169.254"] },
  "mixed.example.org": { v4: ["203.0.114.30", "127.0.0.1"] },
  "v6only.example.org": { v6: ["2606:4700::1111"] },
  "v6private.example.org": { v6: ["fd00::1"] },
  "empty.example.org": { v4: [], v6: [] },
  "nxdomain.example.org": { fail: true },
};

interface Harness {
  readonly fetch: (request: Partial<SafeFetchRequest>) => Promise<SafeFetchResult>;
  readonly dials: TransportRequest[];
  readonly budget: BudgetLedgerImpl;
  disposals(): number;
}

function harness(
  script: (request: TransportRequest, index: number) => ScriptedResponse | Error,
  options: {
    requests?: number;
    decodedBytes?: number;
    robots?: string | null;
    enforceRobots?: boolean;
    allowedHostnames?: readonly string[] | null;
  } = {},
): Harness {
  const budget = new BudgetLedgerImpl({
    requests: options.requests ?? 10,
    decodedBytes: options.decodedBytes ?? 4 * 1024 * 1024,
  });
  const transport = fakeTransport(script);
  const fetcher = createFetcherCore({
    limits: TEST_LIMITS,
    resolver: fakeResolver(ZONES),
    transport: transport.transport,
    budget,
    selfHostnames: ["preflight.dev"],
    allowedHostnames: options.allowedHostnames ?? null,
    ...(options.robots === undefined
      ? {}
      : {
          robots: {
            rules: options.robots === null ? null : parseRobots(options.robots),
            enforce: options.enforceRobots ?? true,
          },
        }),
  });

  return {
    fetch: (request) =>
      fetcher.fetch({
        url: "https://site.example.org/",
        method: "GET",
        purpose: "pages",
        ...request,
      } as SafeFetchRequest),
    dials: transport.dials,
    budget,
    disposals: transport.disposals,
  };
}

const OK_HTML: ScriptedResponse = {
  status: 200,
  headers: { "content-type": "text/html; charset=utf-8" },
  body: "<html><body>hi</body></html>",
};

describe("the happy path", () => {
  it("fetches, pins, reads and reports", async () => {
    const h = harness(() => OK_HTML);
    const result = await h.fetch({ url: "https://site.example.org/page" });
    expect(result.outcome).toBe("ok");
    if (result.outcome !== "ok") return;
    expect(result.status).toBe(200);
    expect(result.body).toBe("<html><body>hi</body></html>");
    expect(result.remoteAddress).toBe("203.0.114.10");
    expect(result.ipVersion).toBe(4);
    expect(result.finalUrl).toBe("https://site.example.org/page");
    expect(result.redirects).toEqual([]);
    expect(result.truncated).toBe(false);
    expect(h.dials).toHaveLength(1);
    expect(h.disposals()).toBe(1);
  });

  it("dials the resolved address while leaving the URL alone", async () => {
    const h = harness(() => OK_HTML);
    await h.fetch({ url: "https://site.example.org/page?q=1" });
    const dial = h.dials[0];
    expect(dial?.pinned.address).toBe("203.0.114.10");
    expect(dial?.hostname).toBe("site.example.org");
    expect(dial?.url).toBe("https://site.example.org/page?q=1");
  });

  it("sends our user agent and asks for compression", async () => {
    const h = harness(() => OK_HTML);
    await h.fetch({});
    expect(h.dials[0]?.headers["user-agent"]).toBe(TEST_LIMITS.userAgent);
    expect(h.dials[0]?.headers["accept-encoding"]).toContain("gzip");
  });

  it("does not read a body for HEAD", async () => {
    const h = harness(() => ({ status: 200, headers: { "content-type": "text/html" }, body: "x" }));
    const result = await h.fetch({ method: "HEAD" });
    expect(result.outcome).toBe("ok");
    if (result.outcome !== "ok") return;
    expect(result.body).toBeNull();
    expect(result.decodedBytes).toBe(0);
  });

  it("resolves and classifies without fetching", async () => {
    const fetcher = createFetcherCore({
      limits: TEST_LIMITS,
      resolver: fakeResolver(ZONES),
      transport: fakeTransport(() => OK_HTML).transport,
      budget: new BudgetLedgerImpl({ requests: 1, decodedBytes: 1000 }),
    });
    const resolution = await fetcher.resolveHost("mixed.example.org");
    expect(resolution.allowed).toBe(false);
    expect(resolution.addresses).toHaveLength(2);
    expect(resolution.addresses[1]?.classification).toBe("loopback");
  });
});

describe("SSRF: the target itself", () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ["http://169.254.169.254/latest/meta-data/", "PRIVATE_ADDRESS"],
    ["http://[::ffff:169.254.169.254]/", "PRIVATE_ADDRESS"],
    ["http://127.0.0.1/", "PRIVATE_ADDRESS"],
    ["http://[::1]/", "PRIVATE_ADDRESS"],
    ["http://0177.0.0.1/", "PRIVATE_ADDRESS"],
    ["http://2130706433/", "PRIVATE_ADDRESS"],
    ["http://[2002:a9fe:a9fe::]/", "PRIVATE_ADDRESS"],
    ["http://[64:ff9b::a9fe:a9fe]/", "PRIVATE_ADDRESS"],
    ["http://192.168.0.1/", "PRIVATE_ADDRESS"],
    ["http://100.64.0.1/", "PRIVATE_ADDRESS"],
    ["http://198.18.0.1/", "SPECIAL_PURPOSE_ADDRESS"],
    ["file:///etc/passwd", "SCHEME_NOT_ALLOWED"],
    ["gopher://site.example.org:6379/_INFO", "SCHEME_NOT_ALLOWED"],
    ["http://site.example.org:22/", "PORT_NOT_ALLOWED"],
    ["http://site.example.org:6379/", "PORT_NOT_ALLOWED"],
    ["http://site.example.org:25/", "PORT_NOT_ALLOWED"],
    ["http://user:pass@site.example.org/", "CREDENTIALS_IN_URL"],
    ["https://site.example.org@169.254.169.254/", "CREDENTIALS_IN_URL"],
    ["https://preflight.dev/console", "SELF_TARGET"],
    ["http://localhost:80/", "HOST_NOT_ALLOWED"],
  ];

  it.each(cases)("blocks %s as %s without dialling", async (url, reason) => {
    const h = harness(() => OK_HTML);
    const result = await h.fetch({ url });
    expect(result.outcome).toBe("blocked");
    if (result.outcome !== "blocked") return;
    expect(result.reason).toBe(reason);
    expect(h.dials).toHaveLength(0);
  });

  it("never leaks an address in a blocked message", async () => {
    const h = harness(() => OK_HTML);
    for (const [url] of cases) {
      const result = await h.fetch({ url });
      if (result.outcome !== "blocked") continue;
      expect(result.message).not.toMatch(/\d{1,3}(\.\d{1,3}){3}/);
      expect(result.message).not.toMatch(/169\.254|127\.0|10\.0|192\.168/);
    }
  });
});

describe("SSRF: what DNS answers", () => {
  it("blocks a hostname that resolves into a private network", async () => {
    const h = harness(() => OK_HTML);
    const result = await h.fetch({ url: "https://internal.example.org/" });
    expect(result.outcome).toBe("blocked");
    if (result.outcome !== "blocked") return;
    expect(result.reason).toBe("PRIVATE_ADDRESS");
    expect(result.message).not.toContain("10.0.0.5");
    expect(h.dials).toHaveLength(0);
  });

  it("blocks a hostname that resolves to the metadata address", async () => {
    const h = harness(() => OK_HTML);
    const result = await h.fetch({ url: "https://metadata.example.org/" });
    expect(result.outcome === "blocked" && result.reason).toBe("PRIVATE_ADDRESS");
    expect(h.dials).toHaveLength(0);
  });

  it("refuses a mixed answer rather than cherry-picking the public address", async () => {
    const h = harness(() => OK_HTML);
    const result = await h.fetch({ url: "https://mixed.example.org/" });
    expect(result.outcome).toBe("blocked");
    expect(h.dials).toHaveLength(0);
  });

  it("blocks a private AAAA answer", async () => {
    const h = harness(() => OK_HTML);
    const result = await h.fetch({ url: "https://v6private.example.org/" });
    expect(result.outcome).toBe("blocked");
    expect(h.dials).toHaveLength(0);
  });

  it("pins an IPv6 answer when that is all there is", async () => {
    const h = harness(() => OK_HTML);
    const result = await h.fetch({ url: "https://v6only.example.org/" });
    expect(result.outcome).toBe("ok");
    if (result.outcome !== "ok") return;
    expect(result.ipVersion).toBe(6);
    expect(h.dials[0]?.pinned.address).toBe("2606:4700::1111");
  });

  it("reports a resolution failure as a block, not a crash", async () => {
    const h = harness(() => OK_HTML);
    for (const host of ["nxdomain.example.org", "empty.example.org"]) {
      const result = await h.fetch({ url: `https://${host}/` });
      expect(result.outcome === "blocked" && result.reason).toBe("DNS_RESOLUTION_FAILED");
    }
    expect(h.dials).toHaveLength(0);
  });
});

describe("SSRF: redirects", () => {
  it("blocks a hop-2 redirect into a private network", async () => {
    const h = harness((_request, index) =>
      index === 0
        ? { status: 302, headers: { location: "http://internal.example.org/admin" } }
        : OK_HTML,
    );
    const result = await h.fetch({ url: "https://site.example.org/" });
    expect(result.outcome).toBe("blocked");
    if (result.outcome !== "blocked") return;
    expect(result.reason).toBe("PRIVATE_ADDRESS");
    // Hop 1 was public and was dialled. Hop 2 never was.
    expect(h.dials).toHaveLength(1);
    expect(h.disposals()).toBe(1);
  });

  it("blocks a redirect straight to the metadata address", async () => {
    const h = harness((_request, index) =>
      index === 0
        ? { status: 307, headers: { location: "http://169.254.169.254/latest/meta-data/" } }
        : OK_HTML,
    );
    const result = await h.fetch({});
    expect(result.outcome === "blocked" && result.reason).toBe("PRIVATE_ADDRESS");
    expect(h.dials).toHaveLength(1);
  });

  it("blocks a redirect to a disallowed scheme or port", async () => {
    for (const location of ["file:///etc/passwd", "http://site.example.org:6379/"]) {
      const h = harness((_request, index) =>
        index === 0 ? { status: 302, headers: { location } } : OK_HTML,
      );
      const result = await h.fetch({});
      expect(result.outcome, location).toBe("blocked");
      expect(h.dials).toHaveLength(1);
    }
  });

  it("follows a legitimate redirect and records the chain", async () => {
    const h = harness((_request, index) =>
      index === 0
        ? { status: 301, headers: { location: "https://other.example.org/final" } }
        : OK_HTML,
    );
    const result = await h.fetch({ url: "https://site.example.org/start" });
    expect(result.outcome).toBe("ok");
    if (result.outcome !== "ok") return;
    expect(result.finalUrl).toBe("https://other.example.org/final");
    expect(result.requestedUrl).toBe("https://site.example.org/start");
    expect(result.redirects).toHaveLength(1);
    expect(result.redirects[0]?.status).toBe(301);
    expect(result.redirects[0]?.remoteAddress).toBe("203.0.114.10");
    expect(result.remoteAddress).toBe("203.0.114.20");
    // Each hop was resolved and pinned independently.
    expect(h.dials[0]?.pinned.address).toBe("203.0.114.10");
    expect(h.dials[1]?.pinned.address).toBe("203.0.114.20");
    expect(h.disposals()).toBe(2);
  });

  it("rejects a redirect loop", async () => {
    const h = harness((request) => ({
      status: 302,
      headers: {
        location: request.url.endsWith("/a")
          ? "https://site.example.org/b"
          : "https://site.example.org/a",
      },
    }));
    const result = await h.fetch({ url: "https://site.example.org/a" });
    expect(result.outcome).toBe("blocked");
    if (result.outcome !== "blocked") return;
    expect(result.reason).toBe("REDIRECT_LOOP");
  });

  it("rejects a self-referencing redirect immediately", async () => {
    const h = harness(() => ({
      status: 302,
      headers: { location: "https://site.example.org/loop" },
    }));
    const result = await h.fetch({ url: "https://site.example.org/loop" });
    expect(result.outcome === "blocked" && result.reason).toBe("REDIRECT_LOOP");
    expect(h.dials).toHaveLength(1);
  });

  it("rejects more than five hops", async () => {
    const h = harness((_request, index) => ({
      status: 302,
      headers: { location: `https://site.example.org/hop-${index + 1}` },
    }));
    const result = await h.fetch({ url: "https://site.example.org/hop-0" });
    expect(result.outcome).toBe("blocked");
    if (result.outcome !== "blocked") return;
    expect(result.reason).toBe("TOO_MANY_REDIRECTS");
    // Six dials: the original plus five permitted hops.
    expect(h.dials).toHaveLength(6);
    expect(h.disposals()).toBe(6);
  });

  it("strips credentials when a redirect crosses origins", async () => {
    const h = harness((_request, index) =>
      index === 0
        ? { status: 302, headers: { location: "https://other.example.org/x" } }
        : OK_HTML,
    );
    await h.fetch({});
    expect(h.dials[1]?.headers["authorization"]).toBeUndefined();
    expect(h.dials[1]?.headers["cookie"]).toBeUndefined();
  });

  it("does not follow a redirect out of the allowed host set", async () => {
    const h = harness(
      (_request, index) =>
        index === 0
          ? { status: 302, headers: { location: "https://other.example.org/x" } }
          : OK_HTML,
      { allowedHostnames: ["site.example.org"] },
    );
    const result = await h.fetch({ url: "https://site.example.org/" });
    expect(result.outcome === "blocked" && result.reason).toBe("HOST_NOT_ALLOWED");
    expect(h.dials).toHaveLength(1);
  });

  it("treats a 3xx with no Location as an ordinary response", async () => {
    const h = harness(() => ({ status: 302, headers: {} }));
    const result = await h.fetch({});
    expect(result.outcome).toBe("ok");
    if (result.outcome !== "ok") return;
    expect(result.status).toBe(302);
  });
});

describe("the pinned address must be the one that answers", () => {
  it("blocks and tears down when the peer is somebody else", async () => {
    const h = harness(() => ({ ...OK_HTML, remoteAddress: "169.254.169.254" }));
    const result = await h.fetch({});
    expect(result.outcome).toBe("blocked");
    if (result.outcome !== "blocked") return;
    expect(result.reason).toBe("PINNED_ADDRESS_MISMATCH");
    expect(result.message).not.toContain("169.254");
    expect(h.disposals()).toBe(1);
  });

  it("treats a connector-level mismatch as a block, not a retryable error", async () => {
    // This is what `agent.ts` throws from inside the undici connector when the
    // socket lands somewhere other than the pinned address.
    const h = harness(() => new PinnedAddressMismatchError());
    const result = await h.fetch({});
    expect(result.outcome).toBe("blocked");
    if (result.outcome !== "blocked") return;
    expect(result.reason).toBe("PINNED_ADDRESS_MISMATCH");
  });

  it("sees through a wrapped connector error", async () => {
    const h = harness(() => new Error("connect failed", { cause: new PinnedAddressMismatchError() }));
    const result = await h.fetch({});
    expect(result.outcome === "blocked" && result.reason).toBe("PINNED_ADDRESS_MISMATCH");
  });

  it("accepts an IPv4-mapped spelling of the same address", async () => {
    const h = harness(() => ({ ...OK_HTML, remoteAddress: "::ffff:203.0.114.10" }));
    const result = await h.fetch({});
    expect(result.outcome).toBe("ok");
  });
});

describe("the budget", () => {
  it("stops dialling once the request budget is gone", async () => {
    const h = harness(() => OK_HTML, { requests: 2 });
    expect((await h.fetch({})).outcome).toBe("ok");
    expect((await h.fetch({})).outcome).toBe("ok");
    const third = await h.fetch({});
    expect(third.outcome).toBe("blocked");
    if (third.outcome !== "blocked") return;
    expect(third.reason).toBe("BUDGET_EXHAUSTED");
    expect(h.dials).toHaveLength(2);
  });

  it("counts a redirect chain against the same budget", async () => {
    const h = harness(
      (_request, index) => ({
        status: 302,
        headers: { location: `https://site.example.org/hop-${index + 1}` },
      }),
      { requests: 3 },
    );
    const result = await h.fetch({ url: "https://site.example.org/hop-0" });
    expect(result.outcome === "blocked" && result.reason).toBe("BUDGET_EXHAUSTED");
    expect(h.dials).toHaveLength(3);
  });

  it("refunds the token when a later gate refuses before any packet leaves", async () => {
    const h = harness(() => OK_HTML, { requests: 1 });
    const blockedResult = await h.fetch({ url: "https://internal.example.org/" });
    expect(blockedResult.outcome).toBe("blocked");
    expect(h.budget.requestsUsed).toBe(0);
    // The refused DNS lookup did not cost the caller their only request.
    expect((await h.fetch({})).outcome).toBe("ok");
  });

  it("refuses to dial at all when there is no byte allowance left", async () => {
    const h = harness(() => OK_HTML, { decodedBytes: 0 });
    const result = await h.fetch({});
    expect(result.outcome === "blocked" && result.reason).toBe("BUDGET_EXHAUSTED");
    expect(h.dials).toHaveLength(0);
  });

  it("returns unused byte allowance to the ledger", async () => {
    const h = harness(() => OK_HTML, { decodedBytes: 100_000 });
    await h.fetch({});
    expect(h.budget.decodedBytesUsed).toBe(OK_HTML.body?.length);
  });
});

describe("robots.txt", () => {
  const disallowAll = "User-agent: *\nDisallow: /\n";

  it("respects a disallow for a discovered page", async () => {
    const h = harness(() => OK_HTML, { robots: disallowAll });
    const result = await h.fetch({ url: "https://site.example.org/anything", purpose: "pages" });
    expect(result.outcome).toBe("blocked");
    if (result.outcome !== "blocked") return;
    expect(result.reason).toBe("ROBOTS_DISALLOWED");
    expect(h.dials).toHaveLength(0);
  });

  it("still fetches the root URL the user asked us to scan", async () => {
    const h = harness(() => OK_HTML, { robots: disallowAll });
    const result = await h.fetch({ url: "https://site.example.org/", purpose: "root" });
    expect(result.outcome).toBe("ok");
    expect(h.dials).toHaveLength(1);
  });

  it("ignores a block aimed at a different crawler", async () => {
    const h = harness(() => OK_HTML, { robots: "User-agent: SomeOtherBot\nDisallow: /\n" });
    const result = await h.fetch({ url: "https://site.example.org/x", purpose: "pages" });
    expect(result.outcome).toBe("ok");
  });

  it("does not enforce when enforcement is off", async () => {
    const h = harness(() => OK_HTML, { robots: disallowAll, enforceRobots: false });
    const result = await h.fetch({ url: "https://site.example.org/x", purpose: "pages" });
    expect(result.outcome).toBe("ok");
  });
});

describe("bodies, through the whole stack", () => {
  it("aborts a decompression bomb and reports it honestly", async () => {
    const h = harness(() => ({
      status: 200,
      headers: { "content-type": "text/html", "content-encoding": "gzip" },
      body: gzipBomb(16 * 1024 * 1024),
    }));
    const result = await h.fetch({ maxDecodedBytes: 4 * 1024 * 1024 });
    expect(result.outcome).toBe("error");
    if (result.outcome !== "error") return;
    expect(result.errorClass).toBe("DECOMPRESSION_BOMB");
    expect(h.disposals()).toBe(1);
  });

  it("truncates at the per-request cap rather than running out of memory", async () => {
    const h = harness(() => ({
      status: 200,
      headers: { "content-type": "text/html" },
      body: Buffer.alloc(4 * 1024 * 1024, 0x41),
    }));
    const result = await h.fetch({ maxDecodedBytes: 8192 });
    expect(result.outcome).toBe("ok");
    if (result.outcome !== "ok") return;
    expect(result.truncated).toBe(true);
    expect(result.decodedBytes).toBe(8192);
  });

  it("keeps the wire and decoded counts separate", async () => {
    const html = "<html>" + "content ".repeat(2000) + "</html>";
    const wire = gzipSync(Buffer.from(html));
    const h = harness(() => ({
      status: 200,
      headers: { "content-type": "text/html", "content-encoding": "gzip" },
      body: wire,
    }));
    const result = await h.fetch({});
    expect(result.outcome).toBe("ok");
    if (result.outcome !== "ok") return;
    expect(result.wireBytes).toBe(wire.length);
    expect(result.decodedBytes).toBe(html.length);
  });

  it("counts a binary asset without turning it into a string", async () => {
    const h = harness(() => ({
      status: 200,
      headers: { "content-type": "image/png" },
      body: Buffer.alloc(50_000, 0x89),
    }));
    const result = await h.fetch({ purpose: "assets" });
    expect(result.outcome).toBe("ok");
    if (result.outcome !== "ok") return;
    expect(result.body).toBeNull();
    expect(result.decodedBytes).toBe(50_000);
  });

  it("sends a Range header when asked", async () => {
    const h = harness(() => OK_HTML);
    await h.fetch({ rangeBytes: 2048 });
    expect(h.dials[0]?.headers["range"]).toBe("bytes=0-2047");
  });
});

describe("transport failures", () => {
  it.each([
    ["ECONNREFUSED", "CONNECTION_REFUSED"],
    ["ETIMEDOUT", "TIMEOUT"],
    ["ECONNRESET", "RESET"],
    ["ERR_TLS_CERT_ALTNAME_INVALID", "TLS_ERROR"],
    ["UND_ERR_HEADERS_TIMEOUT", "TIMEOUT"],
  ])("maps %s to %s", async (code, errorClass) => {
    const h = harness(() => {
      const error = new Error("boom") as Error & { code: string };
      error.code = code;
      return error;
    });
    const result = await h.fetch({});
    expect(result.outcome).toBe("error");
    if (result.outcome !== "error") return;
    expect(result.errorClass).toBe(errorClass);
    expect(result.message).not.toContain("boom");
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it("falls back to UNKNOWN rather than throwing", async () => {
    const h = harness(() => new Error("something nobody anticipated"));
    const result = await h.fetch({});
    expect(result.outcome === "error" && result.errorClass).toBe("UNKNOWN");
  });
});
