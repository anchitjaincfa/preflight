/**
 * tests/fetcher/normalize.test.ts
 *
 * Everything here is rejected before a DNS query, let alone a socket.
 */
import { describe, expect, it } from "vitest";
import { computeSelfHostnames, normalizeTarget } from "../../src/lib/fetcher/normalize";

const OPTIONS = { allowedPorts: [80, 443] as const };

function reasonFor(url: string, extra: Record<string, unknown> = {}): string | null {
  const result = normalizeTarget(url, { ...OPTIONS, ...extra });
  return result.ok ? null : result.reason;
}

describe("scheme allowlist", () => {
  it.each([
    "file:///etc/passwd",
    "gopher://127.0.0.1:6379/_INFO",
    "ftp://example.com/x",
    "dict://127.0.0.1:11211/stat",
    "ldap://127.0.0.1/",
    "jar:http://example.com/a.jar!/",
    "data:text/html,hello",
    "javascript:alert(1)",
    "blob:https://example.com/abc",
    "ws://example.com/socket",
  ])("rejects %s", (url) => {
    expect(reasonFor(url)).toBe("SCHEME_NOT_ALLOWED");
  });

  it("accepts http and https", () => {
    expect(normalizeTarget("http://example.com/", OPTIONS).ok).toBe(true);
    expect(normalizeTarget("https://example.com/", OPTIONS).ok).toBe(true);
  });

  it("never echoes an attacker-controlled scheme back verbatim", () => {
    const result = normalizeTarget("gopher://127.0.0.1:6379/_INFO", OPTIONS);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).not.toContain("127.0.0.1");
      expect(result.message.length).toBeLessThan(200);
    }
  });
});

describe("port allowlist", () => {
  it.each([22, 23, 25, 445, 3306, 5432, 6379, 8080, 8443, 9200, 11211, 27017])(
    "rejects port %i",
    (port) => {
      expect(reasonFor(`http://example.com:${port}/`)).toBe("PORT_NOT_ALLOWED");
    },
  );

  it("accepts the explicit default ports and drops them from the canonical URL", () => {
    const http = normalizeTarget("http://example.com:80/a", OPTIONS);
    expect(http.ok && http.target.url).toBe("http://example.com/a");
    const https = normalizeTarget("https://example.com:443/a", OPTIONS);
    expect(https.ok && https.target.url).toBe("https://example.com/a");
  });
});

describe("credentials in the URL", () => {
  it.each([
    "http://user:pass@example.com/",
    "http://user@example.com/",
    "https://expected.com@169.254.169.254/latest/meta-data/",
    "http://:pass@example.com/",
  ])("rejects %s", (url) => {
    expect(reasonFor(url)).toBe("CREDENTIALS_IN_URL");
  });
});

describe("address literals", () => {
  it.each([
    "http://127.0.0.1/",
    "http://127.1/",
    "http://0177.0.0.1/",
    "http://2130706433/",
    "http://0x7f000001/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[0:0:0:0:0:0:0:1]/",
    "http://10.0.0.5/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::ffff:169.254.169.254]/",
    "http://[2002:a9fe:a9fe::]/",
    "http://[64:ff9b::a9fe:a9fe]/",
    "http://192.168.1.1/",
    "http://[fd00::1]/",
    "http://[fe80::1]/",
    "http://100.64.0.1/",
    "http://198.18.0.1/",
    "http://0.0.0.0/",
    "http://255.255.255.255/",
  ])("rejects %s", (url) => {
    const reason = reasonFor(url);
    expect(reason === "PRIVATE_ADDRESS" || reason === "SPECIAL_PURPOSE_ADDRESS").toBe(true);
  });

  it("never leaks the decoded address in the message", () => {
    const result = normalizeTarget("http://0177.0.0.1/", OPTIONS);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).not.toContain("127.0.0.1");
      expect(result.message).not.toContain("0177");
    }
  });

  it("allows a public literal and canonicalises it", () => {
    const result = normalizeTarget("http://0x08080808/", OPTIONS);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target.hostname).toBe("8.8.8.8");
      expect(result.target.literal?.isPublic).toBe(true);
    }
  });

  it("brackets a public IPv6 literal in the Host header form", () => {
    const result = normalizeTarget("http://[2606:4700:4700::1111]/", OPTIONS);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target.hostname).toBe("2606:4700:4700::1111");
      expect(result.target.hostHeaderHost).toBe("[2606:4700:4700::1111]");
    }
  });

  it("rejects a scoped IPv6 literal", () => {
    expect(normalizeTarget("http://[fe80::1%25eth0]/", OPTIONS).ok).toBe(false);
  });
});

describe("special-use hostnames", () => {
  it.each([
    "http://localhost/",
    "http://LOCALHOST/",
    "http://foo.localhost/",
    "http://printer.local/",
    "http://db.internal/",
    "http://router.home.arpa/",
    "http://something.onion/",
    "http://x.test/",
    "http://x.invalid/",
    "http://1.0.0.127.in-addr.arpa/",
  ])("rejects %s before any DNS query", (url) => {
    const reason = reasonFor(url);
    expect(reason === "HOST_NOT_ALLOWED" || reason === "SELF_TARGET").toBe(true);
  });
});

describe("normalisation", () => {
  it("strips a trailing dot", () => {
    const result = normalizeTarget("https://example.com./path", OPTIONS);
    expect(result.ok && result.target.hostname).toBe("example.com");
  });

  it("rejects a double trailing dot", () => {
    expect(normalizeTarget("https://example.com../", OPTIONS).ok).toBe(false);
  });

  it("lowercases the host but not the path", () => {
    const result = normalizeTarget("https://EXAMPLE.com/PaTh", OPTIONS);
    expect(result.ok && result.target.url).toBe("https://example.com/PaTh");
  });

  it("punycodes an IDN", () => {
    const result = normalizeTarget("https://bücher.de/", OPTIONS);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target.hostname).toBe("xn--bcher-kva.de");
    }
  });

  it("blocks the reserved .example / .test / .invalid TLDs", () => {
    expect(normalizeTarget("https://bücher.example/", OPTIONS).ok).toBe(false);
  });

  it("drops the fragment and keeps the query", () => {
    const result = normalizeTarget("https://example.com/a?b=1#frag", OPTIONS);
    expect(result.ok && result.target.url).toBe("https://example.com/a?b=1");
  });

  it("supplies a root path when there is none", () => {
    const result = normalizeTarget("https://example.com", OPTIONS);
    expect(result.ok && result.target.pathWithQuery).toBe("/");
  });

  it("rejects embedded whitespace and control characters", () => {
    expect(normalizeTarget("https://example.com/a\nb", OPTIONS).ok).toBe(false);
    expect(normalizeTarget("https://exa mple.com/", OPTIONS).ok).toBe(false);
    expect(normalizeTarget("https://example.com/\tx", OPTIONS).ok).toBe(false);
  });
});

describe("self-target", () => {
  const selfHostnames = ["preflight.dev", "preflight.vercel.app", "localhost"];

  it.each(["https://preflight.dev/", "https://preflight.vercel.app/pricing"])(
    "refuses to scan %s",
    (url) => {
      expect(reasonFor(url, { selfHostnames })).toBe("SELF_TARGET");
    },
  );

  it("still allows an unrelated site", () => {
    expect(normalizeTarget("https://example.com/", { ...OPTIONS, selfHostnames }).ok).toBe(true);
  });

  it("reads the app origin from the environment", () => {
    const hostnames = computeSelfHostnames({
      NEXT_PUBLIC_APP_URL: "https://preflight.dev",
      VERCEL_URL: "preflight-abc123.vercel.app",
      VERCEL_PROJECT_PRODUCTION_URL: "preflight.vercel.app",
    });
    expect(hostnames).toContain("preflight.dev");
    expect(hostnames).toContain("preflight-abc123.vercel.app");
    expect(hostnames).toContain("preflight.vercel.app");
    expect(hostnames).toContain("localhost");
  });

  it("survives an unset or malformed environment", () => {
    expect(computeSelfHostnames({})).toContain("localhost");
    expect(computeSelfHostnames({ VERCEL_URL: "   " })).toContain("localhost");
  });
});

describe("host allowlist", () => {
  const allowedHostnames = ["example.com"];

  it("accepts the site and its subdomains", () => {
    expect(normalizeTarget("https://example.com/a", { ...OPTIONS, allowedHostnames }).ok).toBe(true);
    expect(
      normalizeTarget("https://www.example.com/a", { ...OPTIONS, allowedHostnames }).ok,
    ).toBe(true);
  });

  it("rejects anything else", () => {
    expect(reasonFor("https://evil.com/a", { allowedHostnames })).toBe("HOST_NOT_ALLOWED");
    // Suffix confusion: notexample.com must not pass as example.com.
    expect(reasonFor("https://notexample.com/a", { allowedHostnames })).toBe("HOST_NOT_ALLOWED");
  });
});
