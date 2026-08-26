/**
 * tests/fetcher/robots.test.ts
 *
 * Group precedence is the part naive parsers get wrong: `Disallow: /` under
 * somebody else's user-agent must not stop us, and our own group must stop us
 * even when a `*` group says otherwise.
 */
import { describe, expect, it } from "vitest";
import {
  crawlDelayFor,
  isAllowed,
  matchGroup,
  parseRobots,
  productToken,
} from "../../src/lib/fetcher/robots";

const UA = "PreflightBot/1.0 (+https://preflight.dev/bot; launch readiness scanner)";

describe("parsing", () => {
  it("reads groups, rules, sitemaps and crawl-delay", () => {
    const rules = parseRobots(
      [
        "# a comment",
        "Sitemap: https://example.com/sitemap.xml",
        "",
        "User-agent: *",
        "Disallow: /admin",
        "Allow: /admin/public",
        "Crawl-delay: 2",
        "",
        "User-agent: PreflightBot",
        "Disallow: /secret",
      ].join("\n"),
    );
    expect(rules.sitemaps).toEqual(["https://example.com/sitemap.xml"]);
    expect(rules.groups).toHaveLength(2);
    expect(rules.hasGroups).toBe(true);
    expect(rules.groups[0]?.agents).toEqual(["*"]);
    expect(rules.groups[0]?.crawlDelay).toBe(2);
    expect(rules.groups[1]?.agents).toEqual(["preflightbot"]);
  });

  it("merges consecutive user-agent lines into one group", () => {
    const rules = parseRobots(
      ["User-agent: alpha", "User-agent: beta", "Disallow: /x"].join("\n"),
    );
    expect(rules.groups).toHaveLength(1);
    expect(rules.groups[0]?.agents).toEqual(["alpha", "beta"]);
  });

  it("starts a new group when user-agent follows a rule", () => {
    const rules = parseRobots(
      ["User-agent: alpha", "Disallow: /x", "User-agent: beta", "Disallow: /y"].join("\n"),
    );
    expect(rules.groups).toHaveLength(2);
  });

  it("handles CRLF, a BOM and inline comments", () => {
    const rules = parseRobots("﻿User-agent: *\r\nDisallow: /a # nope\r\n");
    expect(rules.groups[0]?.rules).toEqual([{ type: "disallow", path: "/a" }]);
  });

  it("treats an empty Disallow as no restriction at all", () => {
    const rules = parseRobots(["User-agent: *", "Disallow:"].join("\n"));
    expect(rules.groups[0]?.rules).toEqual([]);
    expect(isAllowed(rules, "/anything", UA)).toBe(true);
  });

  it("drops rules that precede any user-agent line", () => {
    const rules = parseRobots(["Disallow: /", "User-agent: *", "Allow: /"].join("\n"));
    expect(rules.groups).toHaveLength(1);
    expect(rules.groups[0]?.rules).toEqual([{ type: "allow", path: "/" }]);
    expect(isAllowed(rules, "/anything", UA)).toBe(true);
  });

  it("never throws on garbage", () => {
    for (const input of ["", "\n\n\n", "????", "Disallow", ":::", "User-agent:"]) {
      expect(() => parseRobots(input)).not.toThrow();
    }
  });
});

describe("group selection", () => {
  it("ignores a total block aimed at somebody else", () => {
    const rules = parseRobots(["User-agent: SomeOtherBot", "Disallow: /"].join("\n"));
    expect(matchGroup(rules, UA)).toBeNull();
    expect(isAllowed(rules, "/", UA)).toBe(true);
    expect(isAllowed(rules, "/anything", UA)).toBe(true);
  });

  it("obeys a total block aimed at us", () => {
    const rules = parseRobots(["User-agent: PreflightBot", "Disallow: /"].join("\n"));
    expect(isAllowed(rules, "/", UA)).toBe(false);
    expect(isAllowed(rules, "/anything", UA)).toBe(false);
  });

  it("obeys a total block aimed at everyone", () => {
    const rules = parseRobots(["User-agent: *", "Disallow: /"].join("\n"));
    expect(isAllowed(rules, "/anything", UA)).toBe(false);
  });

  it("prefers our specific group over the wildcard group", () => {
    const rules = parseRobots(
      [
        "User-agent: *",
        "Disallow: /",
        "",
        "User-agent: PreflightBot",
        "Allow: /",
        "Disallow: /private",
      ].join("\n"),
    );
    expect(isAllowed(rules, "/anything", UA)).toBe(true);
    expect(isAllowed(rules, "/private/x", UA)).toBe(false);
  });

  it("prefers the longest matching agent token", () => {
    const rules = parseRobots(
      [
        "User-agent: pre",
        "Disallow: /",
        "",
        "User-agent: preflightbot",
        "Allow: /",
      ].join("\n"),
    );
    expect(isAllowed(rules, "/x", UA)).toBe(true);
  });

  it("merges two groups that name the same token", () => {
    const rules = parseRobots(
      [
        "User-agent: preflightbot",
        "Disallow: /a",
        "",
        "User-agent: preflightbot",
        "Disallow: /b",
      ].join("\n"),
    );
    const group = matchGroup(rules, UA);
    expect(group?.rules).toHaveLength(2);
    expect(isAllowed(rules, "/a", UA)).toBe(false);
    expect(isAllowed(rules, "/b", UA)).toBe(false);
  });

  it("is case insensitive", () => {
    const rules = parseRobots(["USER-AGENT: PREFLIGHTBOT", "DISALLOW: /x"].join("\n"));
    expect(isAllowed(rules, "/x", UA)).toBe(false);
  });

  it("extracts a product token from a full user-agent string", () => {
    expect(productToken(UA)).toBe("preflightbot");
    expect(productToken("Googlebot/2.1")).toBe("googlebot");
  });

  it("reports crawl-delay from the applicable group only", () => {
    const rules = parseRobots(
      ["User-agent: other", "Crawl-delay: 30", "", "User-agent: *", "Crawl-delay: 1"].join("\n"),
    );
    expect(crawlDelayFor(rules, UA)).toBe(1);
  });
});

describe("path matching", () => {
  const rules = parseRobots(
    [
      "User-agent: *",
      "Disallow: /private",
      "Allow: /private/public",
      "Disallow: /*.pdf$",
      "Disallow: /search?",
      "Allow: /a%2Fb",
    ].join("\n"),
  );

  it("matches by prefix", () => {
    expect(isAllowed(rules, "/private", UA)).toBe(false);
    expect(isAllowed(rules, "/private/x", UA)).toBe(false);
    expect(isAllowed(rules, "/privatestuff", UA)).toBe(false);
    expect(isAllowed(rules, "/public", UA)).toBe(true);
  });

  it("lets the longest match win, with ties going to Allow", () => {
    expect(isAllowed(rules, "/private/public/x", UA)).toBe(true);
  });

  it("honours the $ end anchor", () => {
    expect(isAllowed(rules, "/docs/report.pdf", UA)).toBe(false);
    expect(isAllowed(rules, "/docs/report.pdf.html", UA)).toBe(true);
  });

  it("matches the query string too", () => {
    expect(isAllowed(rules, "/search?q=1", UA)).toBe(false);
    expect(isAllowed(rules, "/searching", UA)).toBe(true);
  });

  it("accepts a full URL and matches only its path", () => {
    expect(isAllowed(rules, "https://example.com/private/x", UA)).toBe(false);
  });

  it("allows everything when there are no rules at all", () => {
    expect(isAllowed(null, "/anything", UA)).toBe(true);
    expect(isAllowed(parseRobots(""), "/anything", UA)).toBe(true);
  });

  it("does not let a percent-encoded slash become a path separator", () => {
    const strict = parseRobots(["User-agent: *", "Disallow: /a/b"].join("\n"));
    expect(isAllowed(strict, "/a%2Fb", UA)).toBe(true);
    expect(isAllowed(strict, "/a/b", UA)).toBe(false);
  });

  it("normalises percent-encoded unreserved characters on both sides", () => {
    const encoded = parseRobots(["User-agent: *", "Disallow: /caf%65"].join("\n"));
    expect(isAllowed(encoded, "/cafe", UA)).toBe(false);
  });
});
