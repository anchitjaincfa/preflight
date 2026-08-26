// src/lib/artifacts/llms.ts — /llms.txt, the plain-language map for answer engines.

import {
  fired,
  firedIds,
  leadHeading,
  metaContent,
  organizationName,
  pageTitle,
  placementFor,
  type ArtifactContext,
} from "./context";
import type { GeneratedArtifact } from "./types";

const TRIGGER_SET = ["llmsTxtMissing"] as const;

function summaryLine(context: ArtifactContext): string {
  const description = metaContent(context, "description");
  if (description !== null) return description;
  const heading = leadHeading(context);
  if (heading !== null) return heading;
  const title = pageTitle(context);
  if (title !== null) return title;
  return `The website of ${organizationName(context)}.`;
}

function body(context: ArtifactContext): string {
  const name = organizationName(context);
  const lines: string[] = [
    `# ${name}`,
    "",
    `> ${summaryLine(context)}`,
    "",
    "This file is a plain-language map of this site for AI answer engines. Every line",
    "below was written from what was actually published on the site — replace anything",
    "that is not how you would describe yourself, because this is the description an",
    "assistant will repeat when it cites you.",
    "",
    "## Pages",
    "",
  ];

  for (const url of context.observedUrls) {
    const path = url.slice(context.origin.length) || "/";
    const label = path === "/" ? "Home" : humanize(path);
    lines.push(`- [${label}](${url}): describe in one sentence what a reader finds here.`);
  }

  lines.push(
    "",
    "## Optional",
    "",
    "- Add your pricing, docs and changelog URLs here once they exist. Anything under",
    "  `## Optional` is what an assistant reads when it has budget left over.",
    "",
  );
  return lines.join("\n");
}

function humanize(path: string): string {
  const slug = path.replace(/^\//u, "").replace(/\/$/u, "").split("/").pop() ?? path;
  const words = slug.replace(/[-_]+/gu, " ").trim();
  if (words.length === 0) return path;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function llmsArtifacts(context: ArtifactContext): readonly GeneratedArtifact[] {
  if (!fired(context, "llmsTxtMissing")) return [];
  // Nothing to map. A llms.txt listing zero pages helps nobody.
  if (context.observedUrls.length === 0) return [];
  // The site already publishes one; we are not overwriting a human's words.
  if (placementFor(context, "llms") === "merge") {
    return [
      {
        kind: "llms-merge-plan",
        filename: "merge-plans/llms.txt.md",
        language: "markdown",
        content: [
          `# Merge plan — llms.txt on ${context.host}`,
          "",
          "This site already publishes /llms.txt, so we have not written a replacement —",
          "that file is your own words about your own product and a generated one would be",
          "worse. The check failed on its structure, not its existence. Bring it in line with",
          "the convention:",
          "",
          "1. The first line is an H1 with your product or company name: `# Name`.",
          "2. The second block is a single blockquote summarising what you do: `> One line.`",
          "3. Sections are H2s. Under each, use Markdown links with a colon and a short",
          "   description: `- [Pricing](https://…/pricing): what a reader finds here.`",
          "4. Put anything skippable under a final `## Optional` heading.",
          "5. Serve it as `text/plain` or `text/markdown`, never `text/html`.",
          "",
          "## URLs we confirmed are live",
          "",
          "```",
          ...context.observedUrls,
          "```",
          "",
        ].join("\n"),
        additive: true,
        precheck: `Save the current ${context.origin}/llms.txt body. Note its Content-Type header — \`curl -sI ${context.origin}/llms.txt | grep -i content-type\`.`,
        apply: `Edit the existing file to follow the five points in the plan. Keep your own wording; this is about structure only.`,
        verify: `Fetch ${context.origin}/llms.txt and check the first line starts with "# ", the second block starts with "> ", and the Content-Type is text/plain or text/markdown. Then paste the URL into an assistant and ask it what the company does — the answer should read like your blockquote.`,
        rollback: `Restore the saved body and redeploy.`,
        notes: `${firedIds(context, TRIGGER_SET).join(", ")} failed. CONFLICT: /llms.txt already exists, so this is a plan rather than a file. llms.txt is an emerging convention with no normative validator — treat this as best practice, not a standard.`,
        ordering: 30,
      },
    ];
  }

  return [
    {
      kind: "llms",
      filename: "llms.txt",
      language: "markdown",
      content: body(context),
      additive: true,
      precheck: `Fetch ${context.origin}/llms.txt and confirm it 404s. Read the file below and rewrite every "describe in one sentence" placeholder — shipping it with those lines intact is worse than not shipping it.`,
      apply: `Save as public/llms.txt so it is served at the web root. Make sure your host serves it as text/plain, not text/html (Vercel and Netlify both do this correctly for a .txt file in the public directory). Deploy.`,
      verify: `Open ${context.origin}/llms.txt — you should see plain text in the browser, not a downloaded file and not your site's layout. Then paste that URL into ChatGPT or Claude and ask "what does this company do?": the answer should match your blockquote.`,
      rollback: `Delete public/llms.txt and redeploy. Nothing references it and no crawler treats its absence as a fault.`,
      notes: `${firedIds(context, TRIGGER_SET).join(", ")} failed. llms.txt is an emerging convention, not a standard: no search engine requires it and its absence carries no penalty in our score. It lists only the ${String(context.observedUrls.length)} page(s) we sampled — add the rest yourself.`,
      ordering: 30,
    },
  ];
}
