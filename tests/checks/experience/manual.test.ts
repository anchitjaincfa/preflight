import { describe, expect, it } from "vitest";
import { generateManualTasks } from "@/lib/checks/experience";
import { form, link, makeDom, makeSnapshot, makeTrust404, meta } from "./fixtures";

const SCRIPT_ANCHOR = { observationId: "obs-root", jsonPointer: "/root/dom/scripts/0", locator: "script", excerpt: null };

function script(src: string) {
  return { src, type: null, async: true, defer: false, inlineSha256: null, anchor: SCRIPT_ANCHOR };
}

function keys(tasks: readonly { key: string }[]): readonly string[] {
  return tasks.map((task) => task.key);
}

describe("manual review tasks", () => {
  it("always includes the checks a browser alone can answer", () => {
    const tasks = generateManualTasks(makeSnapshot());
    expect(keys(tasks)).toEqual(
      expect.arrayContaining([
        "a11y.colour-contrast",
        "a11y.focus-visible-and-keyboard-order",
        "mobile.tap-target-size",
        "mobile.horizontal-overflow",
      ]),
    );
  });

  it("does not generate a form task when the page has no form", () => {
    expect(keys(generateManualTasks(makeSnapshot()))).not.toContain("cro.form-actually-submits");
  });

  it("generates the form task when the page has a form", () => {
    const tasks = generateManualTasks(makeSnapshot({ dom: makeDom({ forms: [form()] }) }));
    expect(keys(tasks)).toContain("cro.form-actually-submits");
  });

  it("only asks about conversion events when a tracker is actually present", () => {
    expect(keys(generateManualTasks(makeSnapshot()))).not.toContain("analytics.conversion-event-fires");
    const tracked = generateManualTasks(
      makeSnapshot({ dom: makeDom({ scripts: [script("https://www.googletagmanager.com/gtag/js?id=G-1")] }) }),
    );
    expect(keys(tracked)).toContain("analytics.conversion-event-fires");
    expect(keys(tracked)).toContain("trust.cookie-banner-gates-trackers");
  });

  it("only asks about the share card when share tags exist", () => {
    expect(keys(generateManualTasks(makeSnapshot()))).not.toContain("metadata.social-share-card");
    const shared = generateManualTasks(
      makeSnapshot({
        dom: makeDom({
          metas: [meta("viewport", "width=device-width"), meta("og:image", "https://example.com/og.png", "property")],
        }),
      }),
    );
    expect(keys(shared)).toContain("metadata.social-share-card");
  });

  it("only asks about the 404 page when we actually probed one", () => {
    expect(keys(generateManualTasks(makeSnapshot()))).not.toContain("trust.404-page-is-helpful");
    expect(keys(generateManualTasks(makeSnapshot({ trust404: makeTrust404(404) })))).toContain(
      "trust.404-page-is-helpful",
    );
  });

  it("adds a rendered-page review only when the HTML was a JavaScript shell", () => {
    expect(keys(generateManualTasks(makeSnapshot()))).not.toContain("a11y.review-the-rendered-page");
    const spa = generateManualTasks(makeSnapshot({ dom: makeDom({ documentKind: "spa_shell", links: [] }) }));
    expect(keys(spa)).toContain("a11y.review-the-rendered-page");
  });

  it("asks about CTA placement when a CTA exists", () => {
    const tasks = generateManualTasks(
      makeSnapshot({ dom: makeDom({ links: [link({ text: "Book a demo", hrefRaw: "/demo" })] }) }),
    );
    expect(keys(tasks)).toContain("cro.primary-cta-above-the-fold");
  });

  it("gives every task instructions, an expected outcome and a todo status", () => {
    const tasks = generateManualTasks(
      makeSnapshot({
        dom: makeDom({
          forms: [form()],
          links: [link({ text: "Get started", hrefRaw: "/signup" })],
          scripts: [script("https://plausible.io/js/script.js")],
          metas: [meta("viewport", "width=device-width"), meta("twitter:card", "summary_large_image")],
        }),
        trust404: makeTrust404(404),
      }),
    );
    expect(tasks.length).toBeGreaterThanOrEqual(9);
    for (const task of tasks) {
      expect(task.status).toBe("todo");
      expect(task.note).toBeNull();
      expect(task.instructions.length).toBeGreaterThan(80);
      expect(task.expected.length).toBeGreaterThan(40);
      expect(task.title.length).toBeGreaterThan(10);
    }
    expect(new Set(keys(tasks)).size).toBe(tasks.length);
  });

  it("is deterministic", () => {
    const snapshot = makeSnapshot({ dom: makeDom({ forms: [form()] }), trust404: makeTrust404(404) });
    expect(generateManualTasks(snapshot)).toEqual(generateManualTasks(snapshot));
  });
});
