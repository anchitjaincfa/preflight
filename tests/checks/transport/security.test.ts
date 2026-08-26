// tests/checks/transport/security.test.ts — SEC-001..009.
//
// The most important assertions in this file are the negative ones: a Supabase
// anon key and a Firebase browser key must NEVER produce a security failure.

import { describe, expect, it } from "vitest";
import type { CheckResult, HeaderBag, ScanSnapshot } from "@/contracts/scanner";
import { transportChecks } from "@/lib/checks/transport";
import {
  anchor,
  DEFAULT_HEADERS,
  form,
  image,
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

const JWT_HEADER = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9";
const JWT_SIGNATURE = "c2lnbmF0dXJlLXBsYWNlaG9sZGVy";
const SERVICE_ROLE_JWT = `${JWT_HEADER}.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFiY2RlZmdoaWprbG1ub3AiLCJyb2xlIjoic2VydmljZV9yb2xlIiwiaWF0IjoxNzAwMDAwMDAwLCJleHAiOjIwMDAwMDAwMDB9.${JWT_SIGNATURE}`;
const ANON_JWT = `${JWT_HEADER}.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFiY2RlZmdoaWprbG1ub3AiLCJyb2xlIjoiYW5vbiIsImlhdCI6MTcwMDAwMDAwMCwiZXhwIjoyMDAwMDAwMDAwfQ.${JWT_SIGNATURE}`;

function headersWithout(...names: readonly string[]): HeaderBag {
  const out: Record<string, readonly string[]> = {};
  for (const [key, value] of Object.entries(DEFAULT_HEADERS)) {
    if (!names.includes(key)) out[key] = value;
  }
  return out;
}

function inlineScript(source: string) {
  return script({
    src: null,
    defer: false,
    inlineSha256: "a".repeat(64),
    anchor: anchor("/root/dom/scripts/0", "script", `<script>${source}</script>`),
  });
}

describe("SEC-001 security.hsts", () => {
  const id = "security.hsts";

  it("passes with a six-month max-age", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("fails when the header is absent, and says it is a missing layer", () => {
    const result = run(id, makeSnapshot({ headers: headersWithout("strict-transport-security") }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("missing layer");
  });

  it("fails when max-age is too short", () => {
    expect(
      run(id, makeSnapshot({ headers: { ...DEFAULT_HEADERS, "strict-transport-security": ["max-age=600"] } }))
        .state,
    ).toBe("FAIL");
  });

  it("is NOT_APPLICABLE on a plain http site", () => {
    const result = run(
      id,
      makeSnapshot({ http: { finalUrl: "http://example.com/" }, finalUrl: "http://example.com/" }),
    );
    expect(result.state).toBe("NOT_APPLICABLE");
  });

  it("is UNKNOWN with no response headers", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("SEC-002 security.csp", () => {
  const id = "security.csp";

  it("passes when a policy exists", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("passes on a report-only policy but says it does not block", () => {
    const result = run(
      id,
      makeSnapshot({
        headers: {
          ...headersWithout("content-security-policy"),
          "content-security-policy-report-only": ["default-src 'self'"],
        },
      }),
    );
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("does not block");
  });

  it("fails when absent, without calling it an exploitable weakness", () => {
    const result = run(id, makeSnapshot({ headers: headersWithout("content-security-policy") }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("not an exploitable weakness");
    const fixText = [result.fix.summary, ...result.fix.apply, ...result.fix.precheck].join(" ");
    expect(fixText).toContain("Content-Security-Policy-Report-Only");
    expect(fixText).toContain("does not block");
    expect(fixText.toLowerCase()).toContain("analytics");
    expect(fixText.toLowerCase()).toContain("supabase");
    expect(fixText.toLowerCase()).toContain("stripe");
    expect(fixText.toLowerCase()).toContain("hydrate");
  });

  it("is UNKNOWN with no response headers", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("SEC-003 security.framing", () => {
  const id = "security.framing";

  it("passes on CSP frame-ancestors", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("passes on X-Frame-Options alone", () => {
    expect(
      run(
        id,
        makeSnapshot({
          headers: { ...headersWithout("content-security-policy"), "x-frame-options": ["SAMEORIGIN"] },
        }),
      ).state,
    ).toBe("PASS");
  });

  it("fails when neither is present, and allows that embedding may be deliberate", () => {
    const result = run(id, makeSnapshot({ headers: headersWithout("content-security-policy") }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("deliberate");
  });

  it("is UNKNOWN with no response headers", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("SEC-004 security.nosniff", () => {
  const id = "security.nosniff";

  it("passes with nosniff", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("fails when absent", () => {
    expect(run(id, makeSnapshot({ headers: headersWithout("x-content-type-options") })).state).toBe("FAIL");
  });

  it("fails when the value is not nosniff", () => {
    expect(
      run(id, makeSnapshot({ headers: { ...DEFAULT_HEADERS, "x-content-type-options": ["yes"] } })).state,
    ).toBe("FAIL");
  });

  it("is UNKNOWN with no response headers", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("SEC-005 security.referrer-policy", () => {
  const id = "security.referrer-policy";

  it("passes on a strict value", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("passes when absent, because the browser default is already strict", () => {
    const result = run(id, makeSnapshot({ headers: headersWithout("referrer-policy") }));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("browsers apply their own default");
  });

  it("fails only when an explicitly leaky value is set", () => {
    const result = run(
      id,
      makeSnapshot({ headers: { ...DEFAULT_HEADERS, "referrer-policy": ["unsafe-url"] } }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
  });

  it("is UNKNOWN with no response headers", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("SEC-006 security.permissions-policy", () => {
  const id = "security.permissions-policy";

  it("is info with weight zero and never fails when absent", () => {
    const result = run(id, makeSnapshot());
    expect(result.severity).toBe("info");
    expect(result.weight).toBe(0);
    expect(result.state).toBe("PASS");
  });

  it("inventories the features when a policy is present", () => {
    const result = run(
      id,
      makeSnapshot({
        headers: { ...DEFAULT_HEADERS, "permissions-policy": ["camera=(), microphone=(), geolocation=()"] },
      }),
    );
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("camera");
  });

  it("is UNKNOWN with no response headers", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("SEC-007 security.mixed-content", () => {
  const id = "security.mixed-content";

  it("passes when everything is https", () => {
    expect(run(id, makeSnapshot()).state).toBe("PASS");
  });

  it("fails CONFIRMED on an http script or stylesheet", () => {
    const result = run(
      id,
      makeSnapshot({
        dom: makeDom({
          scripts: [script({ src: "http://cdn.example.net/a.js" })],
          stylesheets: [stylesheet({ href: "http://cdn.example.net/a.css" })],
          images: [image({ src: "http://cdn.example.net/a.png" })],
          forms: [form({ action: "http://example.com/subscribe" })],
        }),
      }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.summary).toContain("browsers block outright");
  });

  it("is NOT_APPLICABLE on an http page", () => {
    const result = run(
      id,
      makeSnapshot({ http: { finalUrl: "http://example.com/" }, finalUrl: "http://example.com/" }),
    );
    expect(result.state).toBe("NOT_APPLICABLE");
  });

  it("is UNKNOWN on a javascript shell", () => {
    expect(run(id, makeSnapshot({ dom: makeDom({ documentKind: "spa_shell" }) })).state).toBe("UNKNOWN");
  });
});

describe("SEC-008 security.cookie-flags", () => {
  const id = "security.cookie-flags";

  it("is NOT_APPLICABLE when the response sets no cookies", () => {
    expect(run(id, makeSnapshot()).state).toBe("NOT_APPLICABLE");
  });

  it("passes on a Secure cookie", () => {
    const result = run(
      id,
      makeSnapshot({
        headers: { ...DEFAULT_HEADERS, "set-cookie": ["sid=abc; Path=/; Secure; HttpOnly; SameSite=Lax"] },
      }),
    );
    expect(result.state).toBe("PASS");
  });

  it("fails on SameSite=None without Secure", () => {
    const result = run(
      id,
      makeSnapshot({ headers: { ...DEFAULT_HEADERS, "set-cookie": ["sid=abc; Path=/; SameSite=None"] } }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("browsers reject");
  });

  it("is UNKNOWN with no response headers", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("http.root"), root: null })).state).toBe(
      "UNKNOWN",
    );
  });
});

describe("SEC-009 security.inline-credential-signatures", () => {
  const id = "security.inline-credential-signatures";

  it("passes on ordinary markup and bounds its own claim", () => {
    const result = run(id, makeSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("not that your site holds no secrets");
  });

  it("does NOT fail on a Supabase anon key — it is a public identifier", () => {
    const result = run(
      id,
      makeSnapshot({
        dom: makeDom({
          scripts: [inlineScript(`const supabase = createClient("https://abcdefghij.supabase.co", "${ANON_JWT}");`)],
        }),
      }),
    );
    expect(result.state).toBe("PASS");
  });

  it("does NOT fail on a Firebase browser API key or a Stripe publishable key", () => {
    const result = run(
      id,
      makeSnapshot({
        dom: makeDom({
          scripts: [
            inlineScript(
              'const cfg = { apiKey: "AIzaSyA1234567890abcdefghijklmnopqrstuvw", authDomain: "demo.firebaseapp.com" }; const stripe = Stripe("pk_live_51Habcdefghijklmnop");',
            ),
          ],
        }),
      }),
    );
    expect(result.state).toBe("PASS");
  });

  it("fails CONFIRMED on a Stripe live secret key, with the value redacted", () => {
    const result = run(
      id,
      makeSnapshot({
        dom: makeDom({
          scripts: [inlineScript('const key = "sk_live_51HabcdefghijklmnopQRSTUV";')],
        }),
      }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    const serialised = JSON.stringify(result);
    expect(serialised).not.toContain("sk_live_51HabcdefghijklmnopQRSTUV");
    expect(serialised).toContain("fnv1a:");
    expect(result.summary).toContain("redacted");
    expect(result.summary).toContain("placeholder");
  });

  it("fails on a service_role JWT specifically, not on any JWT", () => {
    const result = run(
      id,
      makeSnapshot({
        dom: makeDom({ scripts: [inlineScript(`const admin = "${SERVICE_ROLE_JWT}";`)] }),
      }),
    );
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("service_role");
    expect(JSON.stringify(result)).not.toContain(SERVICE_ROLE_JWT);
  });

  it("is UNKNOWN when the markup could not be parsed", () => {
    expect(run(id, makeSnapshot({ capabilities: withUnavailable("dom.raw"), dom: null })).state).toBe(
      "UNKNOWN",
    );
  });
});
