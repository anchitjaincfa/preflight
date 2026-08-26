// src/lib/artifacts/legal.ts — privacy policy and terms TEMPLATES.
//
// These are scaffolds with the decisions left visible, not legal documents. A
// generated policy that reads as finished is worse than no policy: it describes
// data flows nobody checked, and it is the thing a regulator reads back to you.

import { firedResult, organizationName, type ArtifactContext } from "./context";
import type { GeneratedArtifact } from "./types";

const DISCLAIMER =
  "This is a TEMPLATE, not legal advice and not a finished policy. Every line in " +
  "square brackets is a decision only you can make, and the document is wrong until " +
  "you have made them. What the law requires of you depends on where you are, where " +
  "your visitors are, what you collect and who you send it to — none of which a scan " +
  "can see. If you take payments, handle health or children's data, or sell into the " +
  "EU or California, have a lawyer read it.";

function trackingObserved(context: ArtifactContext): readonly string[] {
  const found = new Set<string>();
  for (const script of context.dom?.scripts ?? []) {
    const src = script.src;
    if (src === null) continue;
    try {
      found.add(new URL(src, context.siteUrl).hostname);
    } catch {
      // ignore
    }
  }
  return [...found].filter((host) => host !== context.host).sort();
}

function privacyTemplate(context: ArtifactContext): string {
  const name = organizationName(context);
  const thirdParties = trackingObserved(context);
  const formFields = (context.dom?.forms ?? []).flatMap((form) =>
    form.controls.map((control) => control.name ?? control.type ?? control.tag),
  );

  return [
    `# Privacy Policy — ${name}`,
    "",
    "**Last updated: [DATE — the day you publish this, and update it every time you change it]**",
    "",
    `> ${DISCLAIMER}`,
    "",
    "## Who we are",
    "",
    `${name}, [LEGAL ENTITY NAME], [REGISTERED ADDRESS]. Questions about this policy:`,
    "[PRIVACY CONTACT EMAIL].",
    "",
    "## What we collect",
    "",
    formFields.length > 0
      ? `Your site has a form collecting: ${[...new Set(formFields)].join(", ")}. List each one here and say why you need it — "because the form asks for it" is not a purpose.`
      : "[LIST every field your forms collect and why. We found no form in the HTML we fetched, but a form rendered by JavaScript would be invisible to us — check.]",
    "",
    "We also receive technical data automatically: IP address, browser and device type,",
    "the pages you visit and where you arrived from. [CONFIRM this matches your setup.]",
    "",
    "## Third parties who receive data",
    "",
    thirdParties.length > 0
      ? `We observed your pages loading scripts from: ${thirdParties.join(", ")}. Each one of those can see your visitors' IP addresses. Name each, say what it does, and link its own privacy policy. Add anything we could not see — a server-side CRM, an email tool, a payment processor.`
      : "[LIST every service that receives visitor data: analytics, email, payments, CRM, support chat, hosting. We saw no third-party scripts in the HTML we fetched, which is not the same as there being none.]",
    "",
    "## Cookies",
    "",
    "[STATE which cookies you set, what each is for, and how long it lasts. If any is",
    "not strictly necessary, you almost certainly need consent before it is set — not a",
    "banner that sets it and tells you afterwards.]",
    "",
    "## How long we keep it",
    "",
    "[STATE a real retention period per category. \"As long as necessary\" is not one.]",
    "",
    "## Your rights",
    "",
    "[If you have EU/UK visitors: access, rectification, erasure, restriction,",
    "portability and objection, plus the right to complain to a supervisory authority.",
    "If you have California visitors: know, delete, correct, and opt out of sale or",
    "sharing. State the ones that apply to you and how someone actually exercises them.]",
    "",
    "## Changes",
    "",
    "We will post changes on this page and update the date at the top.",
    "",
  ].join("\n");
}

function termsTemplate(context: ArtifactContext): string {
  const name = organizationName(context);
  return [
    `# Terms of Service — ${name}`,
    "",
    "**Last updated: [DATE]**",
    "",
    `> ${DISCLAIMER}`,
    "",
    "## Agreement",
    "",
    `By using ${context.siteUrl} you agree to these terms. [STATE the minimum age if you have one.]`,
    "",
    "## What we provide",
    "",
    "[DESCRIBE the service in the same words the marketing page uses. A mismatch between",
    "what you sell and what you promise here is the single most common source of chargebacks.]",
    "",
    "## Payment, renewal and refunds",
    "",
    "[STATE the price, the billing period, whether it auto-renews, how to cancel, and your",
    "refund window. If you auto-renew a subscription for consumers in the EU, UK or",
    "California, there are specific notice requirements — check them.]",
    "",
    "## Acceptable use",
    "",
    "[LIST what a user must not do, and what happens when they do.]",
    "",
    "## Your content and our content",
    "",
    "[STATE who owns what a user uploads and what licence you need over it to run the",
    "service. Do not claim ownership of their content; you almost never need it.]",
    "",
    "## Liability",
    "",
    "[A cap and an exclusion of indirect loss go here. Some of it will be unenforceable",
    "against consumers in your jurisdiction — that is exactly why a lawyer reads this one.]",
    "",
    "## Termination",
    "",
    "[STATE how either side ends the agreement, with how much notice, and what happens to",
    "the user's data afterwards. Point at the deletion timeline in your privacy policy.]",
    "",
    "## Governing law",
    "",
    "[NAME the jurisdiction whose law applies and where disputes are heard.]",
    "",
    "## Contact",
    "",
    "[LEGAL ENTITY NAME], [REGISTERED ADDRESS], [CONTACT EMAIL].",
    "",
  ].join("\n");
}

export function legalArtifacts(context: ArtifactContext): readonly GeneratedArtifact[] {
  const out: GeneratedArtifact[] = [];

  const privacy = firedResult(context, "privacyPolicyMissing");
  if (privacy !== null) {
    out.push({
      kind: "privacy-policy-template",
      filename: "legal/privacy-policy.md",
      language: "markdown",
      content: privacyTemplate(context),
      additive: true,
      precheck: `Search your own site for an existing policy before writing a new one: try ${context.origin}/privacy, /privacy-policy and /legal/privacy. We only looked for a LINK on the pages we sampled, so a policy that exists but is not linked from the footer would not have been found — and the fix in that case is the link, not a second policy. Then gather the facts you need: your legal entity name and address, every service that receives visitor data, and your retention periods.`,
      apply: `Fill in every bracketed decision, publish the result at ${context.origin}/privacy, and link it from the footer of every page so it is reachable in one click from anywhere — including from any page with a form on it.`,
      verify: `Load ${context.origin}/privacy and confirm the page renders with no remaining square brackets — search the rendered page for "[" to be sure. Then load your home page and your form page and confirm the footer link is present and resolves to 200, not to a redirect chain.`,
      rollback: `Unpublish the page and remove the footer link. Note that a privacy policy is one of the few things where rolling back may put you in a worse position than before, not a better one.`,
      notes: `Generated because ${privacy.checkId} failed: this site has forms, tracking or cookies, and we found no privacy-policy link on the pages we sampled. ${DISCLAIMER} A link being present is also not the same as the policy being legally sufficient — our check can only see the link.`,
      ordering: 90,
    });
  }

  const terms = firedResult(context, "termsMissing");
  if (terms !== null) {
    out.push({
      kind: "terms-template",
      filename: "legal/terms-of-service.md",
      language: "markdown",
      content: termsTemplate(context),
      additive: true,
      precheck: `Check for an existing /terms, /terms-of-service or /legal page first. Decide whether you actually need one: a purely informational site often does not, and this check fires on commercial and transactional signals we saw in your markup, which can be wrong. If you take payments, you need one.`,
      apply: `Fill in every bracketed decision, publish at ${context.origin}/terms, and link it from the footer and from your checkout or signup form.`,
      verify: `Load ${context.origin}/terms and search the rendered page for "[" — there should be no matches. Confirm the footer link resolves to 200. If you have a checkout, confirm the terms link is visible on the page where money is taken, not three clicks away.`,
      rollback: `Unpublish the page and remove the footer and checkout links. Nothing else references them, and no cache outlives a redeploy.`,
      notes: `Generated because ${terms.checkId} failed. ${DISCLAIMER} Whether terms are required for your site at all is a judgement about your business, not a fact about your HTML — our check reads commercial signals in your markup and can be wrong in both directions.`,
      ordering: 91,
    });
  }

  return out;
}
