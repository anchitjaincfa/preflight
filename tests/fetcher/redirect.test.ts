/**
 * tests/fetcher/redirect.test.ts
 */
import { describe, expect, it } from "vitest";
import {
  RedirectChain,
  headersForNextHop,
  isCrossOrigin,
  isRedirectStatus,
  methodForRedirect,
  originOf,
  resolveLocation,
} from "../../src/lib/fetcher/redirect";

describe("status handling", () => {
  it.each([301, 302, 303, 307, 308])("treats %i as a redirect", (status) => {
    expect(isRedirectStatus(status)).toBe(true);
  });

  it.each([200, 204, 300, 304, 400, 404, 500])("does not treat %i as a redirect", (status) => {
    expect(isRedirectStatus(status)).toBe(false);
  });

  it("turns a 303 into a GET and leaves the rest alone", () => {
    expect(methodForRedirect(303, "HEAD")).toBe("GET");
    expect(methodForRedirect(307, "HEAD")).toBe("HEAD");
    expect(methodForRedirect(301, "GET")).toBe("GET");
  });
});

describe("Location resolution", () => {
  it("resolves relative, absolute and protocol-relative targets", () => {
    const base = "https://example.com/a/b";
    expect(resolveLocation(base, "/c")).toBe("https://example.com/c");
    expect(resolveLocation(base, "c")).toBe("https://example.com/a/c");
    expect(resolveLocation(base, "//other.com/x")).toBe("https://other.com/x");
    expect(resolveLocation(base, "https://other.com/x")).toBe("https://other.com/x");
  });

  it("drops the fragment", () => {
    expect(resolveLocation("https://example.com/", "/x#y")).toBe("https://example.com/x");
  });

  it("returns null for an empty or unusable Location", () => {
    expect(resolveLocation("https://example.com/", "")).toBeNull();
    expect(resolveLocation("https://example.com/", "   ")).toBeNull();
  });

  it("does not sanitise the scheme itself - that is normalisation's job", () => {
    // It resolves; the next hop's normalisation is what refuses it.
    expect(resolveLocation("https://example.com/", "file:///etc/passwd")).toBe(
      "file:///etc/passwd",
    );
  });
});

describe("origins", () => {
  it("reads an origin", () => {
    expect(originOf("https://example.com:443/x")).toBe("https://example.com");
    expect(originOf("http://example.com:8080/x")).toBe("http://example.com:8080");
    expect(originOf("nonsense")).toBeNull();
  });

  it("treats a scheme change as cross-origin", () => {
    expect(isCrossOrigin("https://example.com/", "http://example.com/")).toBe(true);
    expect(isCrossOrigin("https://example.com/a", "https://example.com/b")).toBe(false);
    expect(isCrossOrigin("https://example.com/", "https://sub.example.com/")).toBe(true);
  });

  it("assumes the worst when it cannot parse", () => {
    expect(isCrossOrigin("https://example.com/", "!!!")).toBe(true);
  });
});

describe("header hygiene across hops", () => {
  const headers = {
    "user-agent": "PreflightBot/1.0",
    authorization: "Bearer secret",
    Cookie: "session=abc",
    accept: "text/html",
  };

  it("strips credentials on a cross-origin hop", () => {
    const next = headersForNextHop(headers, "https://example.com/", "https://evil.com/");
    expect(next["authorization"]).toBeUndefined();
    expect(next["Cookie"]).toBeUndefined();
    expect(next["accept"]).toBe("text/html");
    expect(next["user-agent"]).toBe("PreflightBot/1.0");
  });

  it("keeps them on a same-origin hop", () => {
    const next = headersForNextHop(headers, "https://example.com/a", "https://example.com/b");
    expect(next["authorization"]).toBe("Bearer secret");
    expect(next["Cookie"]).toBe("session=abc");
  });

  it("strips them on an https to http downgrade of the same host", () => {
    const next = headersForNextHop(headers, "https://example.com/", "http://example.com/");
    expect(next["authorization"]).toBeUndefined();
  });
});

describe("the chain", () => {
  it("admits up to the hop limit and then refuses", () => {
    const chain = new RedirectChain(3, "https://example.com/0");
    for (let i = 1; i <= 3; i += 1) {
      const url = `https://example.com/${i}`;
      expect(chain.admit(url).ok).toBe(true);
      chain.record({ url, status: 302, location: url, remoteAddress: "203.0.113.1" }, url);
    }
    const denied = chain.admit("https://example.com/4");
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.reason).toBe("TOO_MANY_REDIRECTS");
  });

  it("detects a return to the starting URL", () => {
    const chain = new RedirectChain(5, "https://example.com/a");
    const denied = chain.admit("https://example.com/a");
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.reason).toBe("REDIRECT_LOOP");
  });

  it("detects an A to B to A loop", () => {
    const chain = new RedirectChain(5, "https://example.com/a");
    chain.record(
      { url: "https://example.com/a", status: 302, location: "/b", remoteAddress: "203.0.113.1" },
      "https://example.com/b",
    );
    const denied = chain.admit("https://example.com/a");
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.reason).toBe("REDIRECT_LOOP");
  });

  it("ignores a fragment and a default port when comparing", () => {
    const chain = new RedirectChain(5, "https://example.com/a");
    expect(chain.admit("https://example.com:443/a").ok).toBe(false);
    expect(chain.admit("https://example.com/a#x").ok).toBe(false);
  });

  it("keeps the recorded chain in order", () => {
    const chain = new RedirectChain(5, "https://example.com/0");
    chain.record(
      { url: "https://example.com/0", status: 301, location: "/1", remoteAddress: "203.0.113.1" },
      "https://example.com/1",
    );
    chain.record(
      { url: "https://example.com/1", status: 302, location: "/2", remoteAddress: "203.0.113.2" },
      "https://example.com/2",
    );
    expect(chain.hops.map((hop) => hop.status)).toEqual([301, 302]);
    expect(chain.length).toBe(2);
  });
});
