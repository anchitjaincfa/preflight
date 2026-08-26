import { describe, expect, it } from "vitest";
import { experienceChecks } from "@/lib/checks/experience";
import type { CheckDefinition, CheckResult } from "@/contracts/scanner";
import { anchor, control, form, image, link, makeDom, makeSnapshot } from "./fixtures";

function run(id: string, snapshot: Parameters<CheckDefinition["evaluate"]>[0]): CheckResult {
  const definition = experienceChecks.find((candidate) => candidate.id === id);
  if (definition === undefined) throw new Error(`no check ${id}`);
  return definition.evaluate(snapshot);
}

describe("A11Y-002 image alt", () => {
  it("does NOT treat alt=\"\" on a decorative image as a defect", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({
        images: [
          image({ src: "/divider.svg", alt: "" }),
          image({ src: "/swoosh.svg", alt: "   " }),
          image({ src: "/hero.png", alt: "The dashboard showing this month's invoices" }),
        ],
      }),
    });
    const result = run("a11y.image-alt", snapshot);
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("deliberately empty");
    expect(result.fix).toBeNull();
  });

  it("fails only for images with no alt attribute at all, and says so", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({
        images: [image({ src: "/logo.png", alt: null }), image({ src: "/divider.svg", alt: "" })],
      }),
    });
    const result = run("a11y.image-alt", snapshot);
    expect(result.state).toBe("FAIL");
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.fix).not.toBeNull();
    expect(result.summary).toContain("1 of 2");
    expect(result.summary).toContain("correct for decoration");
  });

  it("is NOT_APPLICABLE when the page has no images", () => {
    const result = run("a11y.image-alt", makeSnapshot({ dom: makeDom({ images: [] }) }));
    expect(result.state).toBe("NOT_APPLICABLE");
  });
});

describe("A11Y-001 document lang", () => {
  it("passes on a valid tag", () => {
    expect(run("a11y.document-lang", makeSnapshot()).state).toBe("PASS");
  });

  it("fails when the attribute is missing", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({ htmlLang: { value: null, anchor: anchor("/root/dom/htmlLang", "html") } }),
    });
    const result = run("a11y.document-lang", snapshot);
    expect(result.state).toBe("FAIL");
    expect(result.fix?.apply.length).toBeGreaterThan(0);
  });

  it("fails a malformed tag such as en_US", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({ htmlLang: { value: "en_US", anchor: anchor("/root/dom/htmlLang", "html") } }),
    });
    expect(run("a11y.document-lang", snapshot).state).toBe("FAIL");
  });
});

describe("A11Y-003 form labels", () => {
  it("ignores hidden and submit controls", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({
        forms: [
          form({
            controls: [
              control({ tag: "input", type: "hidden", name: "csrf", labelText: null, accessibleName: null }),
              control({ tag: "input", type: "submit", name: null, labelText: null, accessibleName: null }),
              control({ tag: "input", type: "email", labelText: "Your email", accessibleName: "Your email" }),
            ],
          }),
        ],
      }),
    });
    expect(run("a11y.form-labels", snapshot).state).toBe("PASS");
  });

  it("fails an unlabelled text field", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({
        forms: [
          form({ controls: [control({ labelText: null, accessibleName: null, name: "email" })] }),
        ],
      }),
    });
    const result = run("a11y.form-labels", snapshot);
    expect(result.state).toBe("FAIL");
    expect(result.evidence.length).toBeGreaterThan(1);
  });
});

describe("A11Y-004 accessible names", () => {
  it("accepts an icon link named by aria-label", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({
        links: [
          link({
            text: "",
            hrefRaw: "https://x.com/acme",
            kind: "external",
            anchor: anchor("/root/dom/links/0", "a", '<a href="https://x.com/acme" aria-label="Acme on X"><svg/></a>'),
          }),
        ],
      }),
    });
    expect(run("a11y.accessible-names", snapshot).state).toBe("PASS");
  });

  it("fails an icon link with no name at all", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({
        links: [
          link({
            text: "",
            hrefRaw: "https://x.com/acme",
            anchor: anchor("/root/dom/links/0", "a", '<a href="https://x.com/acme"><svg/></a>'),
          }),
        ],
      }),
    });
    const result = run("a11y.accessible-names", snapshot);
    expect(result.state).toBe("FAIL");
    expect(result.confirmation).toBe("INFERRED");
  });

  it("returns UNKNOWN rather than FAIL when we cannot see the element markup", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({ links: [link({ text: "", anchor: anchor("/root/dom/links/0", "a") })] }),
    });
    const result = run("a11y.accessible-names", snapshot);
    expect(result.state).toBe("UNKNOWN");
    expect(result.gate?.reason).toBe("AMBIGUOUS_EVIDENCE");
  });
});

describe("A11Y-005 landmarks", () => {
  it("fails when there is no main region", () => {
    const snapshot = makeSnapshot({ dom: makeDom({ landmarks: { nav: 1, footer: 1 } }) });
    const result = run("a11y.landmarks", snapshot);
    expect(result.state).toBe("FAIL");
    expect(result.confirmation).toBe("INFERRED");
  });
});

describe("A11Y-006 aria references", () => {
  it("fails when aria-labelledby points at an id that is not on the page", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({
        ids: ["real-heading"],
        links: [
          link({
            text: "Open",
            anchor: anchor("/root/dom/links/0", "a", '<a href="/x" aria-labelledby="missing-heading">Open</a>'),
          }),
        ],
      }),
    });
    const result = run("a11y.aria-references", snapshot);
    expect(result.state).toBe("FAIL");
    expect(result.confirmation).toBe("INFERRED");
  });

  it("passes when every reference resolves", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({
        ids: ["real-heading"],
        links: [
          link({
            text: "Open",
            anchor: anchor("/root/dom/links/0", "a", '<a href="/x" aria-labelledby="real-heading">Open</a>'),
          }),
        ],
      }),
    });
    expect(run("a11y.aria-references", snapshot).state).toBe("PASS");
  });

  it("is UNKNOWN when no element markup was captured", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({
        htmlLang: { value: "en", anchor: anchor("/root/dom/htmlLang", "html") },
        titles: [],
        metas: [],
        headings: [],
        links: [],
        images: [],
      }),
    });
    expect(run("a11y.aria-references", snapshot).state).toBe("UNKNOWN");
  });
});
