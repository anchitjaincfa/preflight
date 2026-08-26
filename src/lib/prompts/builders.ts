// src/lib/prompts/builders.ts
//
// How each tool actually works, in that tool's own words.
//
// Lovable, Bolt, Replit and Base44 take conversational, app-level instructions.
// v0 thinks in components. Cursor wants a file and a diff. Framer and Webflow are
// visual editors: the fix is a settings panel, so those prompts are click-paths,
// and where the platform genuinely cannot do the thing, they say so instead of
// inventing a code fix that has nowhere to go.

import type { BuilderId } from "@/contracts/api";
import type { FixFamily } from "./families";

export interface BuilderProfile {
  readonly id: BuilderId;
  readonly label: string;
  /** True when the fix is made in a settings panel, not in code. */
  readonly visual: boolean;
  /** First line of the prompt — how you address this tool. */
  readonly opening: string;
  /** Where, in this tool, the change is made. */
  readonly locate: Readonly<Record<FixFamily, string>>;
  /** Tool-specific "do not do this" lines, appended to the shared ones. */
  readonly guardrails: readonly string[];
  /** Closing instruction — what you want back from the tool. */
  readonly closing: string;
}

/* -------------------------------------------------------------------------- */
/* Code builders share a location map; each one overrides what differs.        */
/* -------------------------------------------------------------------------- */

const CODE_LOCATE: Readonly<Record<FixFamily, string>> = {
  "metadata-head": "the module that owns the document head — in Next.js App Router that is the `metadata` export in `app/layout.tsx` for site-wide values and `app/page.tsx` for this page; in a Vite/CRA app it is `index.html`; in Astro it is the layout component.",
  "structured-data": "a `<script type=\"application/ld+json\">` rendered into the head of the page the schema describes. Site-wide entities (Organization, WebSite) go in the root layout; page-specific ones (Product, FAQPage, BreadcrumbList) go on that page only.",
  robots: "`public/robots.txt`, or `app/robots.ts` if the framework generates it. If both exist the generated one wins — delete the loser rather than keeping two.",
  sitemap: "`public/sitemap.xml`, or `app/sitemap.ts` if the framework generates it.",
  llms: "`public/llms.txt`, so it is served at the site root as text/plain.",
  "response-headers": "the host configuration: the `headers` array in `vercel.json`, the `[[headers]]` block in `netlify.toml`, or `async headers()` in `next.config.ts`. Pick exactly ONE of those — setting the same header in two places is how you end up with a duplicate the browser ignores.",
  "not-found": "`app/not-found.tsx` for Next.js App Router, or `404.html` at the site root for static hosting. Check for a catch-all route or SPA rewrite first: if one is matching every path, that is what is returning 200 and no 404 page will fix it.",
  analytics: "the root layout, included exactly once so it loads on every page.",
  "legal-page": "a new route for the page, plus the link in the shared footer component so every page carries it.",
  markup: "the component that renders the element named in the evidence below.",
  links: "the component or content file that produces the link or heading named in the evidence below.",
  performance: "the component or asset that the evidence names.",
  other: "the code that produces the output described in the evidence below.",
};

function codeProfile(
  id: BuilderId,
  label: string,
  opening: string,
  guardrails: readonly string[],
  closing: string,
  overrides: Partial<Record<FixFamily, string>> = {},
): BuilderProfile {
  return {
    id,
    label,
    visual: false,
    opening,
    locate: { ...CODE_LOCATE, ...overrides },
    guardrails,
    closing,
  };
}

/* -------------------------------------------------------------------------- */
/* Visual builders                                                             */
/* -------------------------------------------------------------------------- */

const FRAMER_LOCATE: Readonly<Record<FixFamily, string>> = {
  "metadata-head":
    "Open the project. In the left panel click Pages, hover the page, click the ⋯ and choose Settings. Title and Description live under Metadata; the share card lives under Social Image / Open Graph. Type the values into those fields — Framer writes the actual tags for you, so do not paste any <meta> markup.",
  "structured-data":
    "Site Settings (the gear at the bottom left) → General → Custom Code → the \"End of <head> tag\" box. Paste the whole <script type=\"application/ld+json\"> block there for site-wide schema. Page-specific schema goes in that page's own Settings → Custom Code instead, or every page will claim to be the same thing.",
  robots:
    "Site Settings → SEO. Framer publishes robots.txt for you and this panel is where its contents are edited. There is nowhere to upload a file, and you do not need one.",
  sitemap:
    "Site Settings → SEO → Sitemap. Framer generates /sitemap.xml automatically. If a page is missing from it, open that page's Settings and check it is not marked as excluded from search or set to noindex — that is what removes it.",
  llms:
    "Framer does not let you publish an arbitrary file at the site root, so /llms.txt cannot be added from the editor. Two honest options: skip it (it is an emerging convention and its absence carries no score penalty in this report), or put the domain behind a Cloudflare Worker that serves the file. Do NOT paste the llms.txt content into a page — a page is not a file.",
  "response-headers":
    "Framer does not expose HTTP response headers, so this cannot be fixed inside Framer at all. Either accept the finding, or point the domain at Cloudflare (the free plan is enough) and add Rules → Transform Rules → Modify Response Header, one entry per header.",
  "not-found":
    "Pages panel → the 404 page (Framer creates one for every site). Design it to match the rest of the site and put a clear link back to the home page on it. Framer already returns a real 404 status for unknown paths, so this is about the page a visitor sees, not the status code.",
  analytics:
    "Site Settings → General → Custom Code → the \"Start of <head> tag\" box for a script tag. If you are adding Google Analytics, check Site Settings → Integrations first — there may already be a field for it, and using both would count every visit twice.",
  "legal-page":
    "Pages → + → add a page and set its path. Then open your footer component and add the link there, so it appears on every page at once rather than on the one page you remembered.",
  markup:
    "Select the element on the canvas; everything is fixed in the right-hand properties panel, and there is no code to edit. An image's alt text is in the image properties. A heading's level is the tag dropdown (H1, H2, …) in the Text properties — changing the font size does NOT change the level. An icon-only link's accessible name is its Aria Label field. A form input's label is the Label layer sitting next to it.",
  links:
    "Select the link or heading on the canvas and fix it in the right-hand properties panel. For a heading, the H1–H6 dropdown in Text properties is the thing that matters, not the size.",
  performance:
    "Framer serves and resizes images itself, so the levers you have are: replace an oversized source image with a smaller one, remove custom code and third-party embeds you no longer use, and check Site Settings → Custom Code for scripts left over from an old experiment.",
  other:
    "Framer is a visual editor: find the element or the setting the evidence below names, and change it in the properties panel or in Site Settings. If neither exists, this finding cannot be fixed inside Framer.",
};

const WEBFLOW_LOCATE: Readonly<Record<FixFamily, string>> = {
  "metadata-head":
    "Pages panel (left) → hover the page → click the gear icon. SEO Settings holds the Title Tag and Meta Description; Open Graph Settings holds the share card, with a \"Same as SEO title/description\" tick if you want them to match. Fill the fields — do not paste <meta> markup, Webflow writes the tags. Then Publish: none of this appears on the live site until you do.",
  "structured-data":
    "Site-wide schema: Project Settings → Custom Code → Head Code. Page-specific schema: Pages panel → gear → Custom Code → \"Inside <head> tag\". Paste the whole <script type=\"application/ld+json\"> block. Custom code only renders on the published site, never in the Designer preview, so verify on the live URL.",
  robots:
    "Project Settings → SEO → robots.txt. Edit the text in that field and Publish. There is no file to upload.",
  sitemap:
    "Project Settings → SEO → Sitemap → switch \"Auto-generate sitemap\" on and Publish. If a page is missing from the sitemap, open its gear → SEO Settings and check the exclusion tickbox is off.",
  llms:
    "Webflow hosting will not serve an arbitrary file at the site root, so /llms.txt cannot be added from the Designer. Either skip it — it is an emerging convention with no score penalty here — or put the domain behind a Cloudflare Worker that serves the file. Do not paste it into a page.",
  "response-headers":
    "Webflow does not let you set HTTP response headers, so this cannot be fixed in Webflow. Accept the finding, or point the domain at Cloudflare and add Rules → Transform Rules → Modify Response Header, one entry per header.",
  "not-found":
    "Pages panel → Utility pages → 404. Design it there and Publish. Webflow serves that page with a real 404 status, so the status code is already right — this is about whether the page rescues the visit.",
  analytics:
    "Project Settings → Integrations has dedicated fields for Google Analytics and Google Tag Manager; use those first. Anything else (Plausible, PostHog, Fathom) goes in Project Settings → Custom Code → Head Code. Adding a tool in both places double-counts every visit.",
  "legal-page":
    "Pages → + → create the page. Then open the Footer symbol and add the link inside the symbol, so it updates on every page at once. Publish.",
  markup:
    "Fix it in the Designer, element by element — there is no HTML to edit. Image alt text: select the image → Settings panel (gear) → Alt Text. Heading level: select the text → Settings → the H1–H6 tag dropdown; the style panel's font size is a different thing and changing it does nothing here. Form labels: select the Label block → Settings → and set its \"For\" to match the input's Name. Icon-only links: Settings → Aria Label. Publish when done.",
  links:
    "Select the link or heading in the Designer and fix it in the Settings panel. For headings, the H1–H6 tag dropdown is what search engines read, not the visual size.",
  performance:
    "Webflow's levers: replace oversized images (Assets panel shows each file's size), turn on responsive images where offered, delete unused interactions, and audit Project Settings → Custom Code for scripts left from an old experiment.",
  other:
    "Webflow is a visual editor: find the element or the setting the evidence below names, and change it in the Designer or in Project Settings. If neither exists, this finding cannot be fixed in Webflow.",
};

/* -------------------------------------------------------------------------- */
/* The registry                                                                */
/* -------------------------------------------------------------------------- */

export const BUILDER_PROFILES: Readonly<Record<BuilderId, BuilderProfile>> = {
  lovable: codeProfile(
    "lovable",
    "Lovable",
    "You are working on my Lovable project. Make one small, focused change and nothing else.",
    [
      "Do not restructure the project, rename files, or \"tidy up\" anything you were not asked about.",
      "Do not add or upgrade any npm package for this.",
      "Do not touch the Supabase schema, RLS policies, edge functions or environment variables.",
      "Do not change the design system, the colour tokens or any component's visual appearance.",
    ],
    "Make the change, then tell me in one sentence which file you edited and what you changed. If the fix is not possible without something I have not given you, say so instead of guessing.",
    {
      "metadata-head":
        "`index.html` at the project root. Lovable builds a Vite + React app, so the document head is a real HTML file rather than a framework metadata object — the tags go straight into <head> there. If the project already uses react-helmet-async, set the value there instead, and in only one of the two places.",
      "structured-data":
        "`index.html` at the project root, as a <script type=\"application/ld+json\"> inside <head>. Do not render it from a React component: it must be in the HTML the server sends, or a crawler that does not run JavaScript will never see it.",
      robots: "`public/robots.txt`. Anything in Vite's `public` directory is copied to the site root as-is.",
      sitemap: "`public/sitemap.xml`. Anything in Vite's `public` directory is copied to the site root as-is.",
      llms: "`public/llms.txt`. Anything in Vite's `public` directory is copied to the site root as-is.",
      "not-found":
        "the catch-all route in the React Router setup. Be aware that a client-side 404 route still returns HTTP 200 — fixing the status needs a host-level rule, not a React component.",
    },
  ),
  bolt: codeProfile(
    "bolt",
    "Bolt",
    "In this Bolt project, make one focused change and nothing else.",
    [
      "Do not install new packages, and do not run `npm audit fix` or upgrade anything.",
      "Do not reset, re-scaffold or regenerate the project.",
      "Do not modify vite.config, the build scripts or the dev server settings.",
      "Do not change styling or layout — this fix is not a visual change.",
    ],
    "Apply the edit and show me the diff for the one file you changed. If more than one file needs to change, list them first and wait.",
    {
      "metadata-head":
        "`index.html` at the project root for a Vite project, or the framework's head module if the project is Next.js or Astro. Check which one this project actually is before editing — Bolt scaffolds several.",
      robots: "`public/robots.txt` for Vite and Astro, `app/robots.ts` for Next.js App Router. Not both.",
      sitemap: "`public/sitemap.xml` for Vite and Astro, `app/sitemap.ts` for Next.js App Router. Not both.",
      llms: "`public/llms.txt`, so it is served at the site root as text/plain.",
    },
  ),
  replit: codeProfile(
    "replit",
    "Replit",
    "In this Repl, make one focused change and nothing else.",
    [
      "Do not edit `.replit` or the run command, and do not restart or reprovision the database.",
      "Do not add Secrets, and do not print the value of any existing Secret.",
      "Do not install new packages for this change.",
      "Do not reformat files you are not editing.",
    ],
    "Make the edit and tell me the file path and the lines you changed. Do not deploy — I will review first.",
  ),
  base44: codeProfile(
    "base44",
    "Base44",
    "In this Base44 app, make one focused change and nothing else.",
    [
      "Do not change any entity, field or data schema.",
      "Do not alter authentication, permissions or workflow automations.",
      "Do not restyle anything — this is not a visual change.",
    ],
    "Apply the change and tell me exactly where it landed so I can check it on the live URL.",
    {
      "response-headers":
        "the hosting layer. Base44 apps are hosted for you, so if the app builder cannot set response headers, say so — the honest answer is to put the domain behind Cloudflare and add a Transform Rule rather than to fake the fix in the app.",
    },
  ),
  v0: codeProfile(
    "v0",
    "v0",
    "Update one component in this project. Return the complete updated file, not a fragment.",
    [
      "Do not create new components, new routes or new files unless the change genuinely requires one — and if it does, name it and say why before you write it.",
      "Do not change any component's props API, and do not rename exports.",
      "Do not swap or restyle shadcn/ui components, and do not change Tailwind classes that affect layout.",
      "Do not add dependencies.",
    ],
    "Return the full updated file for the single component you changed, with the change clearly visible. If you are unsure which component owns this, ask me rather than editing several.",
    {
      "metadata-head":
        "the file that exports `metadata` — `app/layout.tsx` for site-wide values, `app/page.tsx` for this page. In the App Router this is a plain exported object, not a component: edit the object, do not render <meta> tags by hand.",
      "structured-data":
        "the page or layout component that should render the JSON-LD. In the App Router, render it as `<script type=\"application/ld+json\" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />` inside the component — that is the supported pattern and it is not an XSS risk here because the data is a literal you control.",
    },
  ),
  cursor: codeProfile(
    "cursor",
    "Cursor",
    "Make a precise, minimal edit in this repository. Read before you write.",
    [
      "Do not refactor, reformat, or touch any file outside the one you are editing.",
      "Do not run the dev server, the build, or any package install.",
      "Do not change types, exports or public function signatures.",
      "Do not add TODOs or commented-out code.",
    ],
    "Show me the unified diff before applying it. If the grep above matches more than one candidate file, list them and ask which one owns the live output rather than editing all of them.",
    {
      "metadata-head":
        "Find it first, do not assume: run `grep -rn \"export const metadata\\|<title>\\|og:title\" --include=*.ts --include=*.tsx --include=*.html .` and open the file that produces the live output.",
      "response-headers":
        "Find it first: run `ls vercel.json netlify.toml next.config.* 2>/dev/null` and `grep -rn \"async headers\\|Strict-Transport-Security\" .`. Edit whichever ONE of those is live; if two are, that is the bug.",
      "not-found":
        "Find it first: run `grep -rn \"not-found\\|404\" --include=*.tsx --include=*.ts --include=*.json .` and check for a catch-all rewrite before you write a page.",
    },
  ),
  framer: {
    id: "framer",
    label: "Framer",
    visual: true,
    opening:
      "This is a Framer site, so this fix is made by clicking through the editor — there is no code to change and no prompt to paste into an AI. Follow the steps below in the Framer editor.",
    locate: FRAMER_LOCATE,
    guardrails: [
      "Do not paste raw HTML into a text layer on the canvas — Framer escapes it and it will show up as visible text on your live site.",
      "Do not change the layout, the theme or any component while you are in there.",
      "Remember that nothing you change is live until you press Publish (top right), and that Preview is not the published site.",
    ],
    closing:
      "Press Publish when you are done, then check the live URL rather than the preview — several of these settings only take effect on the published site.",
  },
  webflow: {
    id: "webflow",
    label: "Webflow",
    visual: true,
    opening:
      "This is a Webflow site, so this fix is made in the Designer and in Project Settings — there is no code to change and no prompt to paste into an AI. Follow the steps below.",
    locate: WEBFLOW_LOCATE,
    guardrails: [
      "Do not paste raw HTML into a text block — use an Embed element or the Custom Code panels, or it will render as visible text.",
      "Do not restructure the page or change any class while you are in there: Webflow classes are shared, and editing one can restyle pages you are not looking at.",
      "Nothing is live until you press Publish, and custom code never renders in the Designer preview — always verify on the published domain.",
    ],
    closing:
      "Publish to your live domain, then verify on that domain, not in the Designer preview.",
  },
  generic: codeProfile(
    "generic",
    "your site",
    "Make one focused change to this website and nothing else.",
    [
      "Do not restructure the project or rename anything.",
      "Do not add dependencies.",
      "Do not change the visual design.",
    ],
    "Make the change and tell me which file you edited. If you are not sure where the live output comes from, find out before you edit.",
  ),
};

/**
 * Which builder's dialect to write in.
 *
 * COMMANDMENT 14 in spirit: a guess dressed as knowledge is worse than an
 * honest generic answer. The stack fingerprint is a heuristic, so we only speak
 * a tool's language when the fingerprint says `high`. Anything less gets the
 * generic prompt, which is correct everywhere even if it is specific nowhere.
 */
export function selectBuilder(
  builder: BuilderId | null,
  confidence: "high" | "medium" | "low" | "none",
): BuilderId {
  if (builder === null || confidence !== "high") return "generic";
  return builder;
}
