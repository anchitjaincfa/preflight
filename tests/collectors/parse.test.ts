// tests/collectors/parse.test.ts
import { describe, expect, it } from "vitest";

import { parseHtml } from "@/lib/collectors/parse";

const BASE = {
  baseUrl: "https://example.test/",
  origin: "https://example.test",
  contentType: "text/html; charset=utf-8",
  observationId: "http_test",
  bodyTruncated: false,
} as const;

const CONTENTFUL = `<!doctype html><html lang="en"><head>
<meta charset="utf-8">
<title>Acme widgets for busy teams</title>
<meta name="description" content="Acme sells widgets.">
<meta property="og:title" content="Acme">
<link rel="canonical" href="https://example.test/">
<link rel="manifest" href="/site.webmanifest">
<link rel="stylesheet" href="/a.css" integrity="sha384-x">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme"}</script>
</head><body>
<header><nav><a href="/pricing">Pricing</a><a href="https://other.test/">Partner</a></nav></header>
<main id="main"><h1>Widgets that ship on Friday</h1>
<p>${"Acme builds widgets for teams who ship weekly and need dependable tooling. ".repeat(12)}</p>
<img src="/hero.png" alt="A widget" width="800" height="600" loading="lazy">
<img src="/deco.png" alt="">
<form action="/subscribe" method="post">
<label for="email">Work email</label><input id="email" name="email" type="email" required>
<button type="submit">Subscribe</button>
</form>
</main>
<footer><a href="#main">Back to top</a></footer>
<script src="/app.js" defer></script>
</body></html>`;

const SPA_SHELL = `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><title>App</title>
<script type="module" crossorigin src="/assets/index-abc123.js"></script>
</head><body><div id="root"></div></body></html>`;

describe("parseHtml", () => {
  it("classifies a real document as contentful and extracts its facts", () => {
    const dom = parseHtml({ ...BASE, html: CONTENTFUL });

    expect(dom.parser).toBe("parse5");
    expect(dom.documentKind).toBe("contentful_html");
    expect(dom.htmlLang.value).toBe("en");
    expect(dom.titles).toHaveLength(1);
    expect(dom.titles[0]?.value).toBe("Acme widgets for busy teams");
    expect(dom.headings[0]).toMatchObject({ level: 1 });
    expect(dom.text.wordCount).toBeGreaterThan(40);

    const description = dom.metas.find((m) => m.key === "description");
    expect(description?.content).toBe("Acme sells widgets.");
    // Position is recorded in the locator, not asserted by absence.
    expect(description?.anchor.locator?.startsWith("head > ")).toBe(true);

    const canonical = dom.links.find((l) => l.rel.includes("canonical"));
    expect(canonical?.hrefResolved).toBe("https://example.test/");
    const manifest = dom.links.find((l) => l.rel.includes("manifest"));
    expect(manifest?.hrefResolved).toBe("https://example.test/site.webmanifest");

    expect(dom.links.some((l) => l.kind === "external")).toBe(true);
    expect(dom.links.some((l) => l.kind === "fragment")).toBe(true);

    // alt="" is decorative and must stay distinct from a missing alt.
    expect(dom.images.map((i) => i.alt)).toEqual(["A widget", ""]);

    expect(dom.stylesheets[0]?.integrity).toBe("sha384-x");
    expect(dom.jsonLd[0]?.types).toEqual(["Organization"]);
    expect(dom.jsonLd[0]?.parseError).toBeNull();

    const control = dom.forms[0]?.controls[0];
    expect(control?.labelText).toBe("Work email");
    expect(control?.accessibleName).toBe("Work email");
    expect(control?.required).toBe(true);
    expect(dom.landmarks["main"]).toBe(1);
  });

  it("classifies an empty-mount shell as spa_shell", () => {
    const dom = parseHtml({ ...BASE, html: SPA_SHELL });
    expect(dom.documentKind).toBe("spa_shell");
    expect(dom.classificationReasons).toContain("doc:empty-mount:root");
  });

  it("records metadata streamed into the body without calling it absent", () => {
    const html = `<!doctype html><html><head><title>t</title></head><body>
    <div>${"Real copy for the page that a reader can actually read. ".repeat(10)}</div>
    <meta name="description" content="streamed later">
    </body></html>`;
    const dom = parseHtml({ ...BASE, html });
    const description = dom.metas.find((m) => m.key === "description");
    expect(description).toBeDefined();
    expect(description?.content).toBe("streamed later");
    expect(description?.anchor.locator?.startsWith("body > ")).toBe(true);
  });

  it("flags malformed structure and invalid json-ld", () => {
    const html =
      `<html><head><title>a</title></head><body><p>x</p></body></html>` +
      `<html><body><p>y</p></body></html>`;
    const dom = parseHtml({ ...BASE, html });
    expect(dom.documentKind).toBe("malformed_html");

    const bad = parseHtml({
      ...BASE,
      html: `<html><body><p>${"content ".repeat(60)}</p><script type="application/ld+json">{not json}</script></body></html>`,
    });
    expect(bad.jsonLd[0]?.parseError).not.toBeNull();
    expect(bad.jsonLd[0]?.parsed).toBeNull();
  });

  it("marks a non-html content type without inventing facts", () => {
    const dom = parseHtml({
      ...BASE,
      contentType: "application/pdf",
      html: "%PDF-1.7",
    });
    expect(dom.documentKind).toBe("non_html");
    expect(dom.links).toEqual([]);
    expect(dom.text.textContentChars).toBe(0);
  });

  it("records builder fingerprints and dangling aria references", () => {
    const html = `<html><head><meta name="generator" content="Framer"></head>
    <body data-framer-name="Desktop"><div id="app">
    <p>${"Some genuinely readable marketing copy lives here on the page. ".repeat(10)}</p>
    <input aria-labelledby="nope">
    <script src="https://framerusercontent.com/x.js"></script>
    </div></body></html>`;
    const dom = parseHtml({ ...BASE, html });
    expect(dom.classificationReasons).toContain("fingerprint:framer:generator");
    expect(dom.classificationReasons).toContain("fingerprint:framer:cdn");
    expect(dom.classificationReasons).toContain("aria:missing-ref:aria-labelledby:nope");
  });

  it("reports duplicate ids", () => {
    const html = `<html><body><div id="a"></div><div id="a"></div>
    <p>${"Enough words to keep this document contentful for the classifier. ".repeat(10)}</p>
    </body></html>`;
    const dom = parseHtml({ ...BASE, html });
    expect(dom.duplicateIds).toEqual(["a"]);
  });

  it("is deterministic: the same html parses to the same facts", () => {
    const a = JSON.stringify(parseHtml({ ...BASE, html: CONTENTFUL }));
    const b = JSON.stringify(parseHtml({ ...BASE, html: CONTENTFUL }));
    expect(a).toBe(b);
  });
});
