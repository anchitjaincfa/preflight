// tests/checks/transport/network.test.ts — DNS-001..004 and TLS-001..003.

import { describe, expect, it } from "vitest";
import type { CheckResult, ScanSnapshot } from "@/contracts/scanner";
import { transportChecks } from "@/lib/checks/transport";
import {
  DEFAULT_HEADERS,
  makeDns,
  makeSnapshot,
  makeTls,
  runCheck,
  withUnavailable,
} from "./fixtures";

function run(id: string, snapshot: ScanSnapshot): CheckResult {
  return runCheck(transportChecks, id, snapshot) as CheckResult;
}

describe("DNS-001 infrastructure.dns-resolution", () => {
  const id = "infrastructure.dns-resolution";

  it("is info with weight zero and describes the answers", () => {
    const result = run(id, makeSnapshot());
    expect(result.severity).toBe("info");
    expect(result.weight).toBe(0);
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("IPv4");
  });

  it("records a private-address answer without scoring it", () => {
    const result = run(
      id,
      makeSnapshot({
        dns: [
          makeDns("example.com", {
            answers: [{ address: "10.0.0.5", family: 4, allowed: false, classification: "private" }],
            allAnswersAllowed: false,
          }),
        ],
      }),
    );
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("not publicly routable");
  });

  it("is UNKNOWN when DNS was not collected", () => {
    const result = run(id, makeSnapshot({ capabilities: withUnavailable("dns.public"), dns: [] }));
    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.unmet.map((entry) => entry.capability)).toContain("dns.public");
  });
});

describe("DNS-002 infrastructure.custom-domain", () => {
  const id = "infrastructure.custom-domain";

  it("passes on a domain we do not recognise as a builder subdomain", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("fails CONFIRMED on a Lovable subdomain and allows for a deliberate preview", () => {
    const result = run(
      id,
      makeSnapshot({ hostname: "my-app.lovable.app", finalUrl: "https://my-app.lovable.app/" }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.summary).toContain("Lovable");
    expect(result.summary).toContain("staging");
  });

  it("fails on a Vercel preview hostname too", () => {
    expect(
      run(id, makeSnapshot({ hostname: "acme-git-main.vercel.app", finalUrl: "https://acme-git-main.vercel.app/" }))
        .state,
    ).toBe("FAIL");
  });

  it("is UNKNOWN when the target was never normalized", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("target.normalized") })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("DNS-003 infrastructure.apex-www-convergence", () => {
  const id = "infrastructure.apex-www-convergence";

  it("passes when both variants resolve", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("fails CONFIRMED when one variant returns no addresses", () => {
    const result = run(
      id,
      makeSnapshot({ dns: [makeDns("example.com"), makeDns("www.example.com", { answers: [] })] }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.summary).toContain("www.example.com");
  });

  it("is UNKNOWN, not FAIL, when we only looked up one variant", () => {
    const result = run(id, makeSnapshot({ dns: [makeDns("example.com")] }));
    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.reason).toBe("AMBIGUOUS_EVIDENCE");
  });

  it("is UNKNOWN when DNS was not collected", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("dns.public"), dns: [] })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("DNS-004 infrastructure.hosting-provider-hints", () => {
  const id = "infrastructure.hosting-provider-hints";

  it("is info with weight zero and admits when it cannot tell", () => {
    const result = run(id, makeSnapshot());
    expect(result.severity).toBe("info");
    expect(result.weight).toBe(0);
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("could not identify");
  });

  it("names a probable host and calls the fingerprint probabilistic", () => {
    const result = run(
      id,
      makeSnapshot({ headers: { ...DEFAULT_HEADERS, "x-vercel-id": ["iad1::abc"], "x-vercel-cache": ["HIT"] } }),
    );
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("Vercel");
    expect(result.summary).toContain("probabilistic");
  });

  it("is UNKNOWN with no response headers", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("TLS-001 infrastructure.tls-certificate", () => {
  const id = "infrastructure.tls-certificate";

  it("passes on a trusted certificate that covers the hostname", () => {
    const result = run(id, makeSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.severity).toBe("blocker");
  });

  it("fails CONFIRMED when the handshake was not trusted", () => {
    const result = run(
      id,
      makeSnapshot({ tls: [makeTls({ authorized: false, authorizationError: "CERT_HAS_EXPIRED" })] }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
  });

  it("fails CONFIRMED when the certificate names do not cover the host", () => {
    const result = run(id, makeSnapshot({ tls: [makeTls({ sanNames: ["other.example.net"] })] }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
  });

  it("accepts a wildcard certificate for a matching subdomain", () => {
    const result = run(
      id,
      makeSnapshot({
        hostname: "app.example.com",
        tls: [makeTls({ hostname: "app.example.com", sanNames: ["*.example.com"] })],
      }),
    );
    expect(result.state).toBe("PASS");
  });

  it("is UNKNOWN when we captured no certificate names", () => {
    const result = run(id, makeSnapshot({ tls: [makeTls({ sanNames: [] })] }));
    expect(result.state).toBe("UNKNOWN");
  });

  it("is NOT_APPLICABLE for a plain http site", () => {
    const result = run(
      id,
      makeSnapshot({ http: { finalUrl: "http://example.com/" }, finalUrl: "http://example.com/" }),
    );
    expect(result.state).toBe("NOT_APPLICABLE");
  });

  it("is UNKNOWN when no handshake was recorded", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("tls.observed"), tls: [] })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("TLS-002 infrastructure.tls-expiry", () => {
  const id = "infrastructure.tls-expiry";

  it("passes with plenty of time left and says it measured against the scan time", () => {
    const result = run(id, makeSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("Measured against the moment this scan started");
  });

  it("fails inside the fourteen-day window but allows for automatic renewal", () => {
    const result = run(id, makeSnapshot({ tls: [makeTls({ validTo: "2026-09-01T00:00:00.000Z" })] }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("renews automatically");
  });

  it("fails when the certificate had already expired at scan time", () => {
    const result = run(id, makeSnapshot({ tls: [makeTls({ validTo: "2026-08-01T00:00:00.000Z" })] }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("expired");
  });

  it("is UNKNOWN with no expiry date", () => {
    expect(run(id, makeSnapshot({ tls: [makeTls({ validTo: null })] })).state).toBe("UNKNOWN");
  });

  it("is UNKNOWN when no handshake was recorded", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("tls.observed"), tls: [] })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("TLS-003 infrastructure.tls-protocol", () => {
  const id = "infrastructure.tls-protocol";

  it("passes on TLS 1.3", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("passes on TLS 1.2", () => {
    expect(run(id, makeSnapshot({ tls: [makeTls({ protocol: "TLSv1.2" })] })).state).toBe("PASS");
  });

  it("fails on TLS 1.0", () => {
    const result = run(id, makeSnapshot({ tls: [makeTls({ protocol: "TLSv1" })] }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.summary).toContain("one connection");
  });

  it("is UNKNOWN on an unrecognised protocol string", () => {
    expect(run(id, makeSnapshot({ tls: [makeTls({ protocol: "something-else" })] })).state).toBe("UNKNOWN");
  });

  it("is UNKNOWN when no handshake was recorded", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("tls.observed"), tls: [] })).state).toBe(
      "UNKNOWN",
    );
  });
});
