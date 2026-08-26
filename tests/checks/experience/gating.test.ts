import { describe, expect, it } from "vitest";
import { experienceChecks, optionalChecks } from "@/lib/checks/experience";
import { allCapabilitiesUnavailable, makeDom, makeSnapshot } from "./fixtures";

const ALL_CHECKS = [...experienceChecks, ...optionalChecks];

describe("capability gating", () => {
  it("never FAILs a check when a required capability is UNAVAILABLE", () => {
    const snapshot = makeSnapshot({ capabilities: allCapabilitiesUnavailable(), root: null });
    for (const definition of ALL_CHECKS) {
      const result = definition.evaluate(snapshot);
      expect(result.state, `${definition.id} must not FAIL without evidence`).not.toBe("FAIL");
      if (result.state === "UNKNOWN") {
        expect(result.gate.unmet.length, `${definition.id} must name what was missing`).toBeGreaterThan(0);
      }
    }
  });

  it("gates body-reading checks to UNKNOWN on a JavaScript-only SPA shell", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({
        documentKind: "spa_shell",
        classificationReasons: ["text_content_chars=12", "root_div_only"],
        images: [],
        links: [],
        forms: [],
        landmarks: {},
        text: { textContentChars: 12, wordCount: 2, excerpt: null },
      }),
      capabilities: {
        ...makeSnapshot().capabilities,
        "html.meaningful": { state: "UNAVAILABLE", sourceStep: "parse_root", reason: "SPA_SHELL", errorId: null },
      },
    });

    const gated = [
      "a11y.image-alt",
      "a11y.form-labels",
      "a11y.accessible-names",
      "a11y.landmarks",
      "a11y.aria-references",
      "cro.primary-cta",
      "cro.contact-path",
      "cro.offer-clarity",
      "trust.privacy-policy-link",
      "trust.terms-link",
      "trust.business-identity",
      "trust.copyright-freshness",
    ];
    for (const id of gated) {
      const definition = experienceChecks.find((candidate) => candidate.id === id);
      expect(definition, id).toBeDefined();
      const result = definition?.evaluate(snapshot);
      expect(result?.state, `${id} on an SPA shell`).toBe("UNKNOWN");
      expect(result?.fix, `${id} must not ship a fix plan it cannot justify`).toBeNull();
    }
  });

  it("still answers head-level facts on an SPA shell, because they are really there", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({ documentKind: "spa_shell", images: [], links: [], forms: [] }),
    });
    const lang = experienceChecks.find((candidate) => candidate.id === "a11y.document-lang");
    const viewport = experienceChecks.find((candidate) => candidate.id === "mobile.viewport-meta");
    expect(lang?.evaluate(snapshot).state).toBe("PASS");
    expect(viewport?.evaluate(snapshot).state).toBe("PASS");
  });

  it("gates every check to UNKNOWN when the HTML could not be parsed", () => {
    const snapshot = makeSnapshot({ dom: null });
    for (const id of ["a11y.document-lang", "mobile.viewport-meta", "stack.builder-fingerprint"]) {
      const definition = experienceChecks.find((candidate) => candidate.id === id);
      expect(definition?.evaluate(snapshot).state, id).toBe("UNKNOWN");
    }
  });
});
