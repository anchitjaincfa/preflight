// src/lib/artifacts/jsonld.ts — structured data, generated only for the entities
// this site actually shows evidence of being.
//
// We will not emit a Product block for a site with no prices on it, or an FAQPage
// for a site with no questions. Schema that describes a page inaccurately is worse
// than no schema: Google treats it as spam and answer engines quote it back at you.

import {
  escapeHtml,
  fired,
  firedAny,
  firedIds,
  jsonLdScript,
  leadHeading,
  metaContent,
  organizationName,
  pageTitle,
  type ArtifactContext,
} from "./context";
import type { GeneratedArtifact } from "./types";

const TRIGGER_SET = ["jsonLdMissing", "jsonLdInvalid", "identityInconsistent"] as const;

const PRICE_SIGNALS = [
  "$", "£", "€", "per month", "/month", "/mo", "pricing", "price", "buy now",
  "add to cart", "subscribe", "free trial", "per seat", "per user",
];

/** Pull every JSON-LD payload out of a generated block. Used by the tests. */
export function parseJsonLdBlocks(content: string): unknown[] {
  const pattern = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/gu;
  const found: unknown[] = [];
  for (const match of content.matchAll(pattern)) {
    const raw = (match[1] ?? "").replace(/\\u003c/gu, "<");
    found.push(JSON.parse(raw) as unknown);
  }
  return found;
}

function pageText(context: ArtifactContext): string {
  const parts = [
    context.dom?.text.excerpt?.text ?? "",
    ...(context.dom?.headings ?? []).map((heading) => heading.text),
    ...(context.dom?.links ?? []).map((link) => `${link.text} ${link.hrefResolved ?? link.hrefRaw}`),
  ];
  return parts.join(" ").toLowerCase();
}

function hasCommerceSignal(context: ArtifactContext): boolean {
  const text = pageText(context);
  return PRICE_SIGNALS.some((signal) => text.includes(signal));
}

function questionHeadings(context: ArtifactContext): readonly string[] {
  return (context.dom?.headings ?? [])
    .filter((heading) => heading.level >= 2 && heading.text.trim().endsWith("?"))
    .map((heading) => heading.text.trim());
}

function breadcrumbTrail(context: ArtifactContext): readonly string[] | null {
  const marked = (context.dom?.links ?? []).some((link) => {
    const locator = link.anchor.locator ?? "";
    const excerpt = link.anchor.excerpt?.text ?? "";
    return /breadcrumb/iu.test(locator) || /breadcrumb/iu.test(excerpt);
  });
  if (!marked) return null;
  const deepest = context.observedUrls.find(
    (url) => url.slice(context.origin.length).split("/").filter((part) => part.length > 0).length >= 2,
  );
  if (deepest === undefined) return null;
  return deepest
    .slice(context.origin.length)
    .split("/")
    .filter((part) => part.length > 0);
}

function socialProfiles(context: ArtifactContext): readonly string[] {
  const hosts = ["linkedin.com", "x.com", "twitter.com", "github.com", "youtube.com", "instagram.com"];
  const found = new Set<string>();
  for (const link of context.dom?.links ?? []) {
    const href = link.hrefResolved ?? link.hrefRaw;
    if (hosts.some((host) => href.includes(host))) found.add(href);
  }
  return [...found].sort();
}

interface Block {
  readonly type: string;
  readonly filename: string;
  readonly payload: Record<string, unknown>;
  readonly verify: string;
  readonly reason: string;
}

function organizationBlock(context: ArtifactContext): Block {
  const profiles = socialProfiles(context);
  const payload: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": `${context.origin}/#organization`,
    name: organizationName(context),
    url: context.siteUrl,
  };
  const description = metaContent(context, "description") ?? leadHeading(context);
  if (description !== null) payload["description"] = description;
  const logo = metaContent(context, "og:image");
  if (logo !== null) payload["logo"] = logo;
  if (profiles.length > 0) payload["sameAs"] = profiles;
  return {
    type: "Organization",
    filename: "structured-data/organization.jsonld.html",
    payload,
    verify: `Paste ${context.siteUrl} into the Schema Markup Validator (validator.schema.org) and confirm an Organization item appears with the name "${organizationName(context)}" and zero errors.`,
    reason:
      profiles.length > 0
        ? `sameAs was built from the ${String(profiles.length)} social profile link(s) in your footer.`
        : "We found no social profile links to put in sameAs — add them yourself if you have them; an empty sameAs is omitted rather than faked.",
  };
}

function webSiteBlock(context: ArtifactContext): Block {
  return {
    type: "WebSite",
    filename: "structured-data/website.jsonld.html",
    payload: {
      "@context": "https://schema.org",
      "@type": "WebSite",
      "@id": `${context.origin}/#website`,
      name: pageTitle(context) ?? organizationName(context),
      url: context.siteUrl,
      publisher: { "@id": `${context.origin}/#organization` },
    },
    verify: `In the Schema Markup Validator for ${context.siteUrl}, confirm a WebSite item appears and that its publisher resolves to the Organization item rather than showing as an unresolved reference.`,
    reason:
      "WebSite carries the site-level name and links back to the Organization by @id, which is how answer engines tie a page to a company.",
  };
}

function productBlock(context: ArtifactContext): Block {
  return {
    type: "Product",
    filename: "structured-data/product.jsonld.html",
    payload: {
      "@context": "https://schema.org",
      "@type": "Product",
      name: "REPLACE — the exact product name as it appears on the page",
      description: "REPLACE — one sentence, matching the visible copy",
      brand: { "@id": `${context.origin}/#organization` },
      offers: {
        "@type": "Offer",
        price: "REPLACE — the number only, e.g. 49.00, with no currency symbol",
        priceCurrency: "REPLACE — ISO 4217 code, e.g. USD",
        availability: "https://schema.org/InStock",
        url: context.siteUrl,
      },
    },
    verify: `After filling in every REPLACE value, run the page through the Rich Results Test (search.google.com/test/rich-results) and confirm it reports a valid "Product snippets" result with the same price the page displays.`,
    reason:
      "We saw pricing language on the page, so a Product/Offer block is plausible — but we cannot read your price reliably from HTML, and a price in schema that disagrees with the visible price is a manual action risk. Every value is marked REPLACE on purpose: do not ship this file as-is.",
  };
}

function faqBlock(context: ArtifactContext, questions: readonly string[]): Block {
  return {
    type: "FAQPage",
    filename: "structured-data/faq.jsonld.html",
    payload: {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: questions.map((question) => ({
        "@type": "Question",
        name: question,
        acceptedAnswer: {
          "@type": "Answer",
          text: "REPLACE — paste the answer that is already visible on the page, word for word.",
        },
      })),
    },
    verify: `Fill in each answer from the visible page copy, then run the page through the Rich Results Test and confirm it reports "FAQ" as a detected item with ${String(questions.length)} question(s) and no errors.`,
    reason: `Built from the ${String(questions.length)} heading(s) on your page that end in a question mark. Google requires the answer text in schema to match what a visitor can read on the page — that is why the answers are blank rather than generated.`,
  };
}

function breadcrumbBlock(context: ArtifactContext, trail: readonly string[]): Block {
  const items = trail.map((segment, index) => ({
    "@type": "ListItem",
    position: index + 1,
    name: segment.replace(/[-_]+/gu, " "),
    item: `${context.origin}/${trail.slice(0, index + 1).join("/")}`,
  }));
  return {
    type: "BreadcrumbList",
    filename: "structured-data/breadcrumbs.jsonld.html",
    payload: {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: context.siteUrl },
        ...items.map((item) => ({ ...item, position: item.position + 1 })),
      ],
    },
    verify: `Run the deepest page through the Rich Results Test and confirm a "Breadcrumbs" item appears whose trail matches the breadcrumb a visitor can see on the page.`,
    reason:
      "Your markup contains a breadcrumb component, so the trail is real. This block belongs on the nested page only — not in a shared site-wide layout, where it would claim the wrong trail for every page.",
  };
}

export function jsonLdArtifacts(context: ArtifactContext): readonly GeneratedArtifact[] {
  if (!firedAny(context, TRIGGER_SET)) return [];

  const existing = context.existingJsonLdTypes;
  const blocks: Block[] = [];

  if (!existing.includes("organization")) blocks.push(organizationBlock(context));
  if (!existing.includes("website")) blocks.push(webSiteBlock(context));
  if (hasCommerceSignal(context) && !existing.includes("product")) blocks.push(productBlock(context));

  const questions = questionHeadings(context);
  if (questions.length >= 2 && !existing.includes("faqpage")) blocks.push(faqBlock(context, questions));

  const trail = breadcrumbTrail(context);
  if (trail !== null && !existing.includes("breadcrumblist")) blocks.push(breadcrumbBlock(context, trail));

  if (blocks.length === 0) return [];

  const provenance = `Generated because these checks failed: ${firedIds(context, TRIGGER_SET).join(", ")}.`;
  const conflict =
    existing.length === 0
      ? "The page carried no JSON-LD when we scanned, so nothing here collides with anything."
      : `CONFLICT: the page already declares ${existing.join(", ")}. These blocks add new @types alongside it — do not delete what is there, and if you end up with two blocks of the same @type, merge them into one rather than shipping both.`;
  const invalidNote = fired(context, "jsonLdInvalid")
    ? " Your existing JSON-LD failed to validate; fix that block before adding these, or the new ones inherit the same parse error if they live in the same script tag."
    : "";

  return blocks.map((block, index) => ({
    kind: "json-ld",
    filename: block.filename,
    language: "html",
    content: [
      `<!-- ${block.type} — paste inside <head>. ${escapeHtml(block.reason)} -->`,
      jsonLdScript(block.payload),
      "",
    ].join("\n"),
    additive: true,
    precheck: `View source on ${context.siteUrl} (Ctrl-U, not the inspector — you want what the server sent) and search for "application/ld+json". Note every @type already there so you do not create a duplicate. Read this block's values and correct anything we got wrong: we inferred them from your HTML.`,
    apply: `Paste the whole <script> element into <head>. In Next.js App Router that is a <script type="application/ld+json" dangerouslySetInnerHTML={{__html: ...}} /> inside your layout; in Framer it is Site Settings → General → Custom Code → head; in Webflow it is Project Settings → Custom Code → head. Deploy.`,
    verify: block.verify,
    rollback: `Delete the script element and redeploy. Structured data has no cached side effects — Google simply stops seeing the item on its next crawl.`,
    notes: `${provenance} ${block.reason} ${conflict}${invalidNote}`,
    ordering: 40 + index,
  }));
}
