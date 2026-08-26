// src/lib/checks/experience/manual.ts
// The manual review checklist.
//
// Every task here exists because a single HTTP fetch genuinely cannot answer the
// question. Rather than guess, we hand the visitor a two-minute check they can
// run in their own browser. Tasks are generated CONDITIONALLY: a site with no
// form never gets a "does the form submit" task, because a checklist full of
// irrelevant items is noise, and noise is how checklists get ignored.
//
// Deterministic: same snapshot in, same tasks out, in the same order.

import type { ManualTask } from "@/contracts/api";
import type { DomFacts, ScanSnapshot } from "@/contracts/scanner";
import {
  findMetaAnyAttribute,
  hasCookieBannerSignature,
  hasHeader,
  hasTrackingSignature,
} from "./shared";
import { ctaCandidates } from "./cro";

interface TaskSeed {
  readonly key: string;
  readonly pillar: ManualTask["pillar"];
  readonly title: string;
  readonly instructions: string;
  readonly expected: string;
  readonly when: boolean;
}

function toTask(seed: TaskSeed): ManualTask {
  return {
    key: seed.key,
    pillar: seed.pillar,
    title: seed.title,
    instructions: seed.instructions,
    expected: seed.expected,
    status: "todo",
    note: null,
  };
}

/**
 * Build the manual checklist for a scan. Pure and deterministic.
 */
export function generateManualTasks(snapshot: Readonly<ScanSnapshot>): ManualTask[] {
  const dom: DomFacts | null = snapshot.root?.dom ?? null;
  const site = snapshot.target.finalUrl ?? snapshot.job.normalizedUrl;

  const isSpaShell = dom !== null && dom.documentKind === "spa_shell";
  const contentUnavailable =
    dom === null || dom.documentKind === "spa_shell" || dom.documentKind === "malformed_html";
  const hasForms = dom !== null && dom.forms.length > 0;
  const hasTracking = dom !== null && hasTrackingSignature(dom);
  const hasCookieScript = dom !== null && hasCookieBannerSignature(dom);
  const setsCookies = hasHeader(snapshot.root, "set-cookie");
  const hasCta = dom !== null && ctaCandidates(dom).length > 0;
  const hasShareTags =
    dom !== null &&
    (findMetaAnyAttribute(dom, "og:image") !== null ||
      findMetaAnyAttribute(dom, "twitter:card") !== null ||
      findMetaAnyAttribute(dom, "twitter:image") !== null);
  const probed404 = snapshot.samples.trust404 !== null;

  const seeds: readonly TaskSeed[] = [
    {
      key: "a11y.colour-contrast",
      pillar: "a11y",
      title: "Check that your text is readable against its background",
      instructions: `Open ${site} on a laptop in a bright room, then step back about a metre from the screen. Look specifically at the pale grey body text, any text sitting on top of a photo or gradient, and the label inside your main button. If you want a number rather than a judgement, right-click the text, choose Inspect, click the small colour square next to the text colour in the styles panel, and read the contrast ratio Chrome shows you.`,
      expected: `Every piece of body text stays comfortably readable from a metre away, and Chrome reports a contrast ratio of at least 4.5:1 for normal text (3:1 for text larger than about 24px). Light grey on white and white on a photograph are the two that usually fail.`,
      when: true,
    },
    {
      key: "a11y.focus-visible-and-keyboard-order",
      pillar: "a11y",
      title: "Move through the page using only the Tab key",
      instructions: `Open ${site}, click once on the very top of the page, then press Tab repeatedly without touching the mouse. Watch where the highlight goes. Press Enter on your main button to check it activates. If the site has a menu that opens, tab into it and press Escape to see whether you can get out.`,
      expected: `You can always see which element is selected — a visible outline or ring, never an invisible jump. The order follows the visual order of the page from top to bottom, does not leap into the footer and back, and never gets stuck somewhere you cannot Tab or Escape out of.`,
      when: true,
    },
    {
      key: "mobile.tap-target-size",
      pillar: "mobile",
      title: "Check every button is big enough to tap with a thumb",
      instructions: `Open ${site} on a real phone, not a resized desktop window. Try to tap each link in the header menu, each social icon in the footer, and your main button — using your thumb, one-handed, as a visitor would.`,
      expected: `Every tappable thing responds first time. Nothing needs a second attempt or a zoom, and no two links sit so close together that you hit the wrong one. Targets should be roughly the size of a fingertip, about 44 by 44 pixels, with a little space around them.`,
      when: true,
    },
    {
      key: "mobile.horizontal-overflow",
      pillar: "mobile",
      title: "Check nothing spills off the side of the screen on a phone",
      instructions: `Open ${site} on a phone and scroll from the top to the bottom of the page. Then try to swipe sideways. Do the same in a desktop browser: press F12, click the small phone icon, and step through the iPhone SE, iPhone 14 and iPad presets.`,
      expected: `The page never scrolls sideways and no element is cut off at the right edge. Wide tables, code blocks and long unbroken URLs are the usual culprits — they should wrap or scroll inside their own box, not push the whole page wider.`,
      when: true,
    },
    {
      key: "cro.primary-cta-above-the-fold",
      pillar: "cro",
      title: "Check your main call to action is visible without scrolling",
      instructions: `Open ${site} on a phone and, without scrolling at all, look at what is on screen. Ask a friend who has not seen the site to do the same and tell you what they think they are meant to do next.`,
      expected: `Your main action — start, book, buy, join — is visible without scrolling, and a stranger names it correctly within about five seconds. We can see from the HTML that the button exists, but only you can see where it lands on a real screen.`,
      when: hasCta || isSpaShell || dom === null,
    },
    {
      key: "cro.form-actually-submits",
      pillar: "cro",
      title: "Submit your own form and confirm the message arrives",
      instructions: `Open ${site} in a private browsing window so you are not logged in. Fill in the form exactly as a stranger would and submit it. Then do it again with a deliberately broken email address such as "test@" to see what happens. Finally, check the inbox, spreadsheet or dashboard the submissions are supposed to land in.`,
      expected: `A valid submission shows a clear confirmation on screen — not a silent page reload — and the entry actually arrives at the destination within a couple of minutes. An invalid submission shows a specific, readable error next to the field rather than failing silently or wiping what was typed.`,
      when: hasForms,
    },
    {
      key: "analytics.conversion-event-fires",
      pillar: "analytics",
      title: "Confirm your analytics records the action that matters",
      instructions: `Open ${site} in a private window, then open your analytics tool's real-time or debug view in a second tab (Realtime in GA4, Live in Plausible, the Live Events feed in PostHog). Now go back and do the thing you care about: click the main button, or submit the form. Watch the second tab.`,
      expected: `The page view appears, and so does the signup, purchase or form-submit event, within about thirty seconds and attributed to the right page. If you only ever see page views, the conversion is not being recorded and you will be flying blind on every campaign you run.`,
      when: hasTracking,
    },
    {
      key: "trust.cookie-banner-gates-trackers",
      pillar: "trust",
      title: "Check whether trackers run before anyone consents",
      instructions: `Open ${site} in a fresh private window. Before touching the cookie banner, press F12, open the Network tab and type your analytics provider's domain into the filter box (for example "google-analytics", "plausible" or "facebook"). Reload the page and watch. Then click Reject, and watch again.`,
      expected: `Whether trackers must wait for consent depends on where you and your visitors are, and this is not legal advice — but you should at least know the answer. If requests to your analytics or ad tools appear before you click anything, the banner is decorative. If they appear after Reject, it is not doing what it says.`,
      when: hasTracking || hasCookieScript || setsCookies,
    },
    {
      key: "metadata.social-share-card",
      pillar: "metadata",
      title: "Check the preview card that appears when your link is shared",
      instructions: `Paste ${site} into the LinkedIn Post Inspector (linkedin.com/post-inspector) and into a draft post on X without sending it. Also paste it into a WhatsApp message to yourself. Look at the image, the title and the description that come back.`,
      expected: `An image appears — not a blank grey box — and it is not cropped through the middle of your logo or your headline. The title and description read as a sentence a human wrote. We verified the tags exist; only these tools show you what actually renders.`,
      when: hasShareTags,
    },
    {
      key: "trust.404-page-is-helpful",
      pillar: "trust",
      title: "Look at the page a lost visitor actually lands on",
      instructions: `Open ${site.replace(/\/$/u, "")}/this-page-does-not-exist in your browser and read what you see as if you had just clicked a broken link from a search result.`,
      expected: `The page says, in plain words, that the page is missing, and it offers a way onward — a link home, your main sections, or a search box. It should look like the rest of your site, not like a raw server error or an empty white screen. We already checked the status code; this is about whether the page rescues the visit.`,
      when: probed404,
    },
    {
      key: "a11y.review-the-rendered-page",
      pillar: "a11y",
      title: "Re-check the accessibility items in the finished page",
      instructions: `This site builds its content in the browser, so the HTML we were sent was mostly empty and several of our accessibility checks came back as "we could not tell" rather than pass or fail. Open ${site} in Chrome, wait for it to finish loading, press F12, open the Lighthouse tab, tick Accessibility, and run it against the loaded page.`,
      expected: `Lighthouse reports on the page your visitors actually see. Treat its accessibility findings as the real answer wherever our report says we could not tell, and bring anything it flags back into your fix list.`,
      when: contentUnavailable,
    },
  ];

  return seeds.filter((seed) => seed.when).map(toTask);
}
