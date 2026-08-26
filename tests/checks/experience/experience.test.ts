import { describe, expect, it } from "vitest";
import { experienceChecks, fingerprintStack } from "@/lib/checks/experience";
import type { CheckDefinition, CheckResult, ScanSnapshot } from "@/contracts/scanner";
import { form, control, link, makeDom, makeSnapshot, makeTrust404, meta } from "./fixtures";

function run(id: string, snapshot: ScanSnapshot): CheckResult {
  const definition: CheckDefinition | undefined = experienceChecks.find((candidate) => candidate.id === id);
  if (definition === undefined) throw new Error(`no check ${id}`);
  return definition.evaluate(snapshot);
}

describe("MOB-001 viewport", () => {
  it("passes a sane viewport", () => {
    expect(run("mobile.viewport-meta", makeSnapshot()).state).toBe("PASS");
  });

  it("fails when the tag is missing", () => {
    const result = run("mobile.viewport-meta", makeSnapshot({ dom: makeDom({ metas: [] }) }));
    expect(result.state).toBe("FAIL");
    expect(result.confirmation).toBe("CONFIRMED");
  });

  it("fails when zooming is blocked", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({ metas: [meta("viewport", "width=device-width, initial-scale=1, user-scalable=no")] }),
    });
    const result = run("mobile.viewport-meta", snapshot);
    expect(result.state).toBe("FAIL");
    expect(result.summary).toContain("pinching to zoom");
  });

  it("never claims the layout is responsive", () => {
    const result = run("mobile.viewport-meta", makeSnapshot());
    expect(result.summary).toContain("does not prove the layout");
  });
});

describe("CRO-001 primary CTA", () => {
  it("finds a CTA and says it cannot judge placement", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({ links: [link({ text: "Start free trial", hrefRaw: "/signup" })] }),
    });
    const result = run("cro.primary-cta", snapshot);
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("cannot tell you whether it is visible without scrolling");
  });

  it("fails, confirmed, when every CTA points at #", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({ links: [link({ text: "Get started", hrefRaw: "#", hrefResolved: null })] }),
    });
    const result = run("cro.primary-cta", snapshot);
    expect(result.state).toBe("FAIL");
    expect(result.confirmation).toBe("CONFIRMED");
  });

  it("fails, inferred, when there is no CTA at all", () => {
    const snapshot = makeSnapshot({ dom: makeDom({ links: [link({ text: "Blog", hrefRaw: "/blog" })] }) });
    const result = run("cro.primary-cta", snapshot);
    expect(result.state).toBe("FAIL");
    expect(result.confirmation).toBe("INFERRED");
  });
});

describe("CRO-002 contact path", () => {
  it("passes on a mailto link and refuses to claim the inbox works", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({
        links: [link({ text: "hello@acme.com", hrefRaw: "mailto:hello@acme.com", kind: "mailto" })],
      }),
    });
    const result = run("cro.contact-path", snapshot);
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("cannot prove the inbox is monitored");
  });

  it("fails when there is no route at all", () => {
    expect(run("cro.contact-path", makeSnapshot({ dom: makeDom({ links: [] }) })).state).toBe("FAIL");
  });
});

describe("TRUST-001 privacy link", () => {
  it("is NOT_APPLICABLE when nothing on the page collects anything", () => {
    const snapshot = makeSnapshot({ dom: makeDom({ forms: [], scripts: [] }) });
    expect(run("trust.privacy-policy-link", snapshot).state).toBe("NOT_APPLICABLE");
  });

  it("fails as launch hygiene when a form exists and no privacy link does", () => {
    const snapshot = makeSnapshot({ dom: makeDom({ forms: [form()] }) });
    const result = run("trust.privacy-policy-link", snapshot);
    expect(result.state).toBe("FAIL");
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("not a legal opinion");
  });

  it("never renders a compliance verdict in any state", () => {
    const withForm = makeSnapshot({ dom: makeDom({ forms: [form()] }) });
    const withLink = makeSnapshot({
      dom: makeDom({ forms: [form()], links: [link({ text: "Privacy", hrefRaw: "/privacy" })] }),
    });
    for (const snapshot of [withForm, withLink, makeSnapshot()]) {
      const result = run("trust.privacy-policy-link", snapshot);
      const prose = `${result.title} ${result.summary} ${result.whyItMatters}`.toLowerCase();
      expect(prose).not.toContain("gdpr");
      expect(prose).not.toContain("compliant");
      expect(prose).not.toContain("compliance");
    }
  });
});

describe("TRUST-002 terms link", () => {
  it("is NOT_APPLICABLE on a page with no commercial signal", () => {
    const snapshot = makeSnapshot({ dom: makeDom({ links: [link({ text: "Blog", hrefRaw: "/blog" })] }) });
    expect(run("trust.terms-link", snapshot).state).toBe("NOT_APPLICABLE");
  });

  it("fails on a pricing page with no terms link", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({ links: [link({ text: "Pricing", hrefRaw: "/pricing" })] }),
    });
    expect(run("trust.terms-link", snapshot).state).toBe("FAIL");
  });
});

describe("TRUST-004 copyright", () => {
  it("uses the snapshot timestamp, not the wall clock, and passes a current year", () => {
    expect(run("trust.copyright-freshness", makeSnapshot()).state).toBe("PASS");
  });

  it("is UNKNOWN, not FAIL, when no copyright line was captured", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({ text: { textContentChars: 100, wordCount: 20, excerpt: null }, links: [], headings: [] }),
    });
    const result = run("trust.copyright-freshness", snapshot);
    expect(result.state).toBe("UNKNOWN");
    expect(result.gate?.reason).toBe("AMBIGUOUS_EVIDENCE");
  });

  it("has weight 0 so it can never move the score", () => {
    expect(run("trust.copyright-freshness", makeSnapshot()).weight).toBe(0);
  });
});

describe("TRUST-404", () => {
  it("passes on a real 404", () => {
    const result = run("trust.not-found-status", makeSnapshot({ trust404: makeTrust404(404) }));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("manual checklist");
  });

  it("fails, confirmed, on a soft 404 that answers 200", () => {
    const result = run("trust.not-found-status", makeSnapshot({ trust404: makeTrust404(200) }));
    expect(result.state).toBe("FAIL");
    expect(result.confirmation).toBe("CONFIRMED");
  });

  it("is UNKNOWN on an inconclusive status", () => {
    expect(run("trust.not-found-status", makeSnapshot({ trust404: makeTrust404(403) })).state).toBe("UNKNOWN");
  });

  it("is UNKNOWN when we never probed", () => {
    expect(run("trust.not-found-status", makeSnapshot()).state).toBe("UNKNOWN");
  });
});

describe("STACK-001 fingerprint", () => {
  it("identifies Lovable with high confidence from two strong signals", () => {
    const snapshot = makeSnapshot({
      hostname: "acme.lovable.app",
      dom: makeDom({
        scripts: [
          { src: "https://cdn.gpteng.co/gptengineer.js", type: null, async: false, defer: false, inlineSha256: null, anchor: { observationId: "obs-root", jsonPointer: "/root/dom/scripts/0", locator: "script", excerpt: null } },
        ],
      }),
    });
    const fingerprint = fingerprintStack(snapshot);
    expect(fingerprint.builder).toBe("lovable");
    expect(fingerprint.confidence).toBe("high");
    expect(run("stack.builder-fingerprint", snapshot).weight).toBe(0);
  });

  it("reports no builder rather than guessing", () => {
    const fingerprint = fingerprintStack(makeSnapshot());
    expect(fingerprint.builder).toBeNull();
    expect(fingerprint.confidence).toBe("none");
  });

  it("keeps fix wording generic below high confidence", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({ links: [link({ text: "Built with Framer", hrefRaw: "https://framer.com" , hrefResolved: "https://framer.com"})] }),
    });
    const fingerprint = fingerprintStack(snapshot);
    expect(fingerprint.confidence).toBe("low");
    expect(run("stack.builder-fingerprint", snapshot).summary).toContain("stay generic");
  });

  it("detects the host from response headers", () => {
    const snapshot = makeSnapshot({
      headers: { "content-type": ["text/html"], "x-vercel-id": ["iad1::abc"] },
    });
    expect(fingerprintStack(snapshot).host).toBe("vercel");
  });

  it("always scores zero, whatever it finds", () => {
    for (const snapshot of [makeSnapshot(), makeSnapshot({ hostname: "acme.webflow.io" })]) {
      const result = run("stack.builder-fingerprint", snapshot);
      expect(result.weight).toBe(0);
      expect(result.pillar).toBe("stack");
      expect(result.severity).toBe("info");
    }
  });
});

describe("determinism", () => {
  it("returns identical results for identical input", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({ forms: [form({ controls: [control({ labelText: null, accessibleName: null })] })] }),
      trust404: makeTrust404(200),
    });
    for (const definition of experienceChecks) {
      expect(definition.evaluate(snapshot)).toEqual(definition.evaluate(snapshot));
    }
  });
});
