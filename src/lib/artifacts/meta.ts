// src/lib/artifacts/meta.ts — the <head> block: title, description, canonical,
// Open Graph, Twitter and icons. Only the tags whose check actually failed, and
// never a tag the page already carries.

import {
  escapeHtml,
  fired,
  firedAny,
  firedIds,
  leadHeading,
  metaContent,
  organizationName,
  pageTitle,
  type ArtifactContext,
} from "./context";
import type { GeneratedArtifact } from "./types";

const TRIGGER_SET = [
  "titleMissing",
  "descriptionMissing",
  "canonicalMissing",
  "openGraphMissing",
  "openGraphImageMissing",
  "twitterCardMissing",
  "faviconMissing",
] as const;

interface Tag {
  readonly line: string;
  /** Non-null when the page already has this tag: we skip it and say so. */
  readonly conflict: string | null;
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
}

function describe(context: ArtifactContext): string {
  const existing = metaContent(context, "description");
  if (existing !== null) return existing;
  const heading = leadHeading(context);
  const name = organizationName(context);
  if (heading !== null) {
    return truncate(`${heading} — ${name}. REPLACE this with one sentence a stranger would act on.`, 155);
  }
  return `REPLACE — one sentence describing what ${name} does and who it is for, under 155 characters.`;
}

export function metaArtifacts(context: ArtifactContext): readonly GeneratedArtifact[] {
  if (!firedAny(context, TRIGGER_SET)) return [];

  const title = pageTitle(context) ?? `REPLACE — ${organizationName(context)}: what you do, in under 60 characters`;
  const description = describe(context);
  const canonical = context.siteUrl;
  const ogImage = metaContent(context, "og:image");

  const tags: Tag[] = [];
  const conflicts: string[] = [];

  function add(triggerFired: boolean, existing: string | null, line: string, name: string): void {
    if (!triggerFired) return;
    if (existing !== null) {
      conflicts.push(`${name} (already set to "${truncate(existing, 60)}")`);
      return;
    }
    tags.push({ line, conflict: null });
  }

  if (fired(context, "titleMissing") && pageTitle(context) === null) {
    tags.push({ line: `<title>${escapeHtml(title)}</title>`, conflict: null });
  } else if (fired(context, "titleMissing")) {
    conflicts.push(`<title> (already set to "${truncate(title, 60)}" — the check failed on its length or duplication, not its absence)`);
  }

  add(
    fired(context, "descriptionMissing"),
    metaContent(context, "description"),
    `<meta name="description" content="${escapeHtml(description)}" />`,
    'meta name="description"',
  );

  if (fired(context, "canonicalMissing")) {
    const hasCanonical = (context.dom?.links ?? []).some((link) => link.rel.includes("canonical"));
    if (hasCanonical) {
      conflicts.push("<link rel=\"canonical\"> (one is already declared — the check failed on its value, not its absence)");
    } else {
      tags.push({ line: `<link rel="canonical" href="${escapeHtml(canonical)}" />`, conflict: null });
    }
  }

  if (fired(context, "openGraphMissing")) {
    add(true, metaContent(context, "og:title"), `<meta property="og:title" content="${escapeHtml(title)}" />`, 'og:title');
    add(true, metaContent(context, "og:description"), `<meta property="og:description" content="${escapeHtml(description)}" />`, 'og:description');
    add(true, metaContent(context, "og:type"), `<meta property="og:type" content="website" />`, 'og:type');
    add(true, metaContent(context, "og:url"), `<meta property="og:url" content="${escapeHtml(canonical)}" />`, 'og:url');
    add(true, metaContent(context, "og:site_name"), `<meta property="og:site_name" content="${escapeHtml(organizationName(context))}" />`, 'og:site_name');
  }

  if (fired(context, "openGraphImageMissing")) {
    add(
      true,
      ogImage,
      `<meta property="og:image" content="${escapeHtml(`${context.origin}/og.png`)}" />\n<meta property="og:image:width" content="1200" />\n<meta property="og:image:height" content="630" />\n<meta property="og:image:alt" content="REPLACE — what the share image shows, for screen readers" />`,
      "og:image",
    );
  }

  if (fired(context, "twitterCardMissing")) {
    add(true, metaContent(context, "twitter:card"), `<meta name="twitter:card" content="summary_large_image" />`, "twitter:card");
    add(true, metaContent(context, "twitter:title"), `<meta name="twitter:title" content="${escapeHtml(title)}" />`, "twitter:title");
    add(true, metaContent(context, "twitter:description"), `<meta name="twitter:description" content="${escapeHtml(description)}" />`, "twitter:description");
    add(
      true,
      metaContent(context, "twitter:image"),
      `<meta name="twitter:image" content="${escapeHtml(ogImage ?? `${context.origin}/og.png`)}" />`,
      "twitter:image",
    );
  }

  if (fired(context, "faviconMissing")) {
    const hasIcon = (context.dom?.links ?? []).some((link) =>
      link.rel.some((rel) => rel === "icon" || rel === "shortcut" || rel === "apple-touch-icon"),
    );
    if (hasIcon) {
      conflicts.push("icon links (already declared — the check failed on reachability or format, not absence)");
    } else {
      tags.push({
        line: [
          `<link rel="icon" href="/favicon.ico" sizes="32x32" />`,
          `<link rel="icon" href="/icon.svg" type="image/svg+xml" />`,
          `<link rel="apple-touch-icon" href="/apple-touch-icon.png" />`,
        ].join("\n"),
        conflict: null,
      });
    }
  }

  if (tags.length === 0) {
    // Everything the failing checks pointed at is already present in some form.
    // A file of nothing but conflict notes is not a deliverable.
    return [];
  }

  const content = [
    `<!-- Preflight head block for ${context.host}.`,
    "     Only the tags whose check actually failed are here. Anything marked REPLACE",
    "     is a value we could not read from your HTML: fill it in before you deploy. -->",
    ...tags.map((tag) => tag.line),
    "",
  ].join("\n");

  const provenance = `Generated because these checks failed: ${firedIds(context, TRIGGER_SET).join(", ")}.`;
  const conflictNote =
    conflicts.length === 0
      ? "Nothing here duplicates a tag your page already has."
      : `CONFLICT: we deliberately left out ${conflicts.join("; ")}. Those tags exist already — adding a second copy makes crawlers pick one at random. Fix the existing tag instead.`;

  return [
    {
      kind: "meta-head",
      filename: "head/meta-and-social.html",
      language: "html",
      content,
      additive: true,
      precheck: `View source on ${context.siteUrl} (Ctrl-U) and search for each property below — og:title, twitter:card, canonical — to confirm none of them is already present. If your framework generates metadata (Next.js \`export const metadata\`, Astro layout props, Framer page settings), set the values THERE rather than pasting raw tags, or you will end up with two of each.`,
      apply: `Add these tags to <head> on the home page only — og:url and canonical are page-specific, and pasting them into a shared layout would claim every page is the home page. Then create the 1200x630 share image at ${context.origin}/og.png if it does not exist.`,
      verify: `Re-open view-source and confirm each tag appears exactly once. Then paste ${context.siteUrl} into the LinkedIn Post Inspector (linkedin.com/post-inspector) and confirm the preview shows your image, title and description rather than a blank card. Note that both LinkedIn and X cache aggressively — the Post Inspector has a "Refresh" that forces a re-scrape.`,
      rollback: `Remove the tags you added and redeploy. Then hit the LinkedIn Post Inspector's Refresh again so the cached card is dropped; otherwise the old preview lingers for up to seven days.`,
      notes: `${provenance} ${conflictNote}`,
      ordering: 50,
    },
  ];
}
