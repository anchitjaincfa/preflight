// tests/checks/discovery/sampled.test.ts
// The sampled checks are where overclaiming would be easiest and most damaging.
// These tests assert the two things that keep them honest: every sampled result
// carries the collector's own SamplingMetadata, and none of them ever says
// "no broken links" / "no duplicate titles" without the sample qualifier.

import { describe, expect, it } from "vitest";
import { discoveryChecks } from "@/lib/checks/discovery";
import type { CheckResult, ScanSnapshot } from "@/contracts/scanner";
import {
  ORIGIN,
  makeAsset,
  makeCapabilities,
  makeFullSnapshot,
  makeProbe,
  makeSamplePage,
  makeSnapshot,
  sampling,
  sitemapResource,
} from "./fixtures";

const SAMPLED_IDS = [
  "seo.broken-links-sampled",
  "seo.redirect-links-sampled",
  "seo.duplicate-titles-sampled",
  "seo.indexing-conflicts-sampled",
  "seo.sitemap-urls-sampled",
  "metadata.share-image-fetched",
] as const;

function run(id: string, snapshot: ScanSnapshot): CheckResult {
  const definition = discoveryChecks.find((candidate) => candidate.id === id);
  if (definition === undefined) throw new Error(`no check ${id}`);
  return definition.evaluate(snapshot);
}

describe("sampled checks carry their sample", () => {
  it("attaches SamplingMetadata from the snapshot to every PASS or FAIL", () => {
    const snapshot = makeFullSnapshot();
    for (const id of SAMPLED_IDS) {
      const result = run(id, snapshot);
      if (result.state !== "PASS" && result.state !== "FAIL") continue;
      expect(result.evidenceMode, id).toBe("SAMPLED");
      expect(result.sampling, id).not.toBeNull();
      const ids = snapshot.sampling.map((entry) => entry.id);
      expect(ids, id).toContain(result.sampling?.id);
    }
  });

  it("never presents a sampled result as AUTOMATED", () => {
    const snapshot = makeFullSnapshot();
    for (const id of SAMPLED_IDS) {
      const result = run(id, snapshot);
      if (result.sampling !== null) expect(result.evidenceMode, id).toBe("SAMPLED");
      if (result.evidenceMode === "SAMPLED") expect(result.sampling, id).not.toBeNull();
    }
  });

  it("returns UNKNOWN rather than a bare number when no sampling record exists", () => {
    const snapshot = makeFullSnapshot({ sampling: [] });
    for (const id of ["seo.broken-links-sampled", "seo.duplicate-titles-sampled", "seo.sitemap-urls-sampled"]) {
      const result = run(id, snapshot);
      expect(result.state, id).toBe("UNKNOWN");
      if (result.state !== "UNKNOWN") continue;
      expect(result.gate.unmet.length, id).toBeGreaterThan(0);
    }
  });
});

describe("LINK-001 seo.broken-links-sampled", () => {
  it('says "among the N internal links we sampled", never "no broken links"', () => {
    const result = run("seo.broken-links-sampled", makeFullSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("we sampled");
    expect(result.summary).toContain("statement about the sample");
    // The bare, unqualified claim must never appear.
    expect(result.summary).not.toMatch(/no broken links\.$/u);
    expect(result.summary.toLowerCase()).not.toContain("sitewide");
  });

  it("fails CONFIRMED on a probed 404 and still bounds the claim", () => {
    const snapshot = makeFullSnapshot({
      links: [
        makeProbe({ id: "obs-l1", targetUrl: `${ORIGIN}/pricing` }),
        makeProbe({ id: "obs-l2", targetUrl: `${ORIGIN}/gone`, status: 404, finalUrl: `${ORIGIN}/gone` }),
      ],
    });
    const result = run("seo.broken-links-sampled", snapshot);
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.summary).toContain("/gone");
    expect(result.summary).toContain("there may be more");
    expect(result.sampling).not.toBeNull();
  });

  it("treats a probe that never got a response as broken", () => {
    const snapshot = makeFullSnapshot({
      links: [makeProbe({ id: "obs-l1", targetUrl: `${ORIGIN}/x`, status: null, finalUrl: null, errorId: "err-9" })],
    });
    expect(run("seo.broken-links-sampled", snapshot).state).toBe("FAIL");
  });
});

describe("LINK-002 seo.redirect-links-sampled", () => {
  it("flags redirecting links as INFERRED, because some redirects are intentional", () => {
    const snapshot = makeFullSnapshot({
      links: [makeProbe({ id: "obs-l1", targetUrl: `${ORIGIN}/about`, status: 200, finalUrl: `${ORIGIN}/about/` })],
    });
    const result = run("seo.redirect-links-sampled", snapshot);
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("not a defect");
  });
});

describe("LINK-003 seo.duplicate-titles-sampled", () => {
  it("bounds the claim to the sample when titles are distinct", () => {
    const result = run("seo.duplicate-titles-sampled", makeFullSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("we sampled");
    expect(result.summary).toContain("could still repeat");
  });

  it("flags duplicates as INFERRED and names the shared title", () => {
    const snapshot = makeFullSnapshot({
      pages: [
        makeSamplePage({ id: "obs-p1", url: `${ORIGIN}/a`, title: "Acme", description: "One." }),
        makeSamplePage({ id: "obs-p2", url: `${ORIGIN}/b`, title: "Acme", description: "One." }),
      ],
    });
    const result = run("seo.duplicate-titles-sampled", snapshot);
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("not a count for the whole site");
  });
});

describe("LINK-004 seo.indexing-conflicts-sampled", () => {
  it("flags a sampled page carrying noindex", () => {
    const snapshot = makeFullSnapshot({
      pages: [
        makeSamplePage({ id: "obs-p1", url: `${ORIGIN}/thanks`, title: "Thanks", robotsMeta: "noindex" }),
        makeSamplePage({ id: "obs-p2", url: `${ORIGIN}/about`, title: "About" }),
      ],
    });
    const result = run("seo.indexing-conflicts-sampled", snapshot);
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    // noindex alone can be deliberate, so it is INFERRED, not CONFIRMED.
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("entirely deliberate");
  });

  it("flags two pages claiming the same canonical as CONFIRMED", () => {
    const snapshot = makeFullSnapshot({
      pages: [
        makeSamplePage({ id: "obs-p1", url: `${ORIGIN}/a`, title: "A", canonical: `${ORIGIN}/` }),
        makeSamplePage({ id: "obs-p2", url: `${ORIGIN}/b`, title: "B", canonical: `${ORIGIN}/` }),
      ],
    });
    const result = run("seo.indexing-conflicts-sampled", snapshot);
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
  });
});

describe("SITEMAP-003 seo.sitemap-urls-sampled", () => {
  it("only claims what it fetched", () => {
    const result = run("seo.sitemap-urls-sampled", makeFullSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("describes the sample only");
  });

  it("fails CONFIRMED when the sitemap lists another domain", () => {
    const snapshot = makeFullSnapshot({
      sitemap: sitemapResource([`${ORIGIN}/`, "https://someone-else.example.net/page"]),
    });
    const result = run("seo.sitemap-urls-sampled", snapshot);
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.summary).toContain("another domain");
    expect(result.summary).toContain("not claiming your whole sitemap is broken");
  });

  it("fails CONFIRMED when a sampled sitemap URL 404s", () => {
    const snapshot = makeFullSnapshot({
      sitemap: sitemapResource([`${ORIGIN}/pricing`]),
      pages: [makeSamplePage({ id: "obs-p1", url: `${ORIGIN}/pricing`, status: 404, title: "Not found" })],
    });
    const result = run("seo.sitemap-urls-sampled", snapshot);
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
  });
});

describe("SOCIAL-001 metadata.share-image-fetched", () => {
  it("passes when the declared og:image was fetched and is an image", () => {
    const result = run("metadata.share-image-fetched", makeFullSnapshot());
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("do not render the card");
  });

  it("fails CONFIRMED when the share image 404s", () => {
    const snapshot = makeFullSnapshot({
      assets: [makeAsset({ url: `${ORIGIN}/og.png`, status: 404, contentType: "text/html" })],
    });
    const result = run("metadata.share-image-fetched", snapshot);
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.sampling).not.toBeNull();
  });

  it("returns UNKNOWN when the image was never among the sampled assets", () => {
    const snapshot = makeFullSnapshot({ assets: [] });
    const result = run("metadata.share-image-fetched", snapshot);
    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.reason).toBe("AMBIGUOUS_EVIDENCE");
  });

  it("is NOT_APPLICABLE when no og:image is declared at all", () => {
    const snapshot = makeSnapshot({ assets: [] });
    const dom = snapshot.root?.dom;
    if (dom === null || dom === undefined) throw new Error("fixture");
    const withoutImage = {
      ...snapshot,
      root: {
        ...snapshot.root!,
        dom: { ...dom, metas: dom.metas.filter((entry) => !entry.key.toLowerCase().startsWith("og:image")) },
      },
    } satisfies ScanSnapshot;
    expect(run("metadata.share-image-fetched", withoutImage).state).toBe("NOT_APPLICABLE");
  });
});

describe("sampled checks under a missing capability", () => {
  it("gate to UNKNOWN rather than failing", () => {
    const snapshot = makeFullSnapshot({
      capabilities: makeCapabilities({
        "links.sample": { state: "UNAVAILABLE", sourceStep: "probe_links", reason: "BUDGET_EXHAUSTED", errorId: "err-7" },
        "pages.sample": { state: "UNAVAILABLE", sourceStep: "sample_pages", reason: "BUDGET_EXHAUSTED", errorId: "err-8" },
        "assets.sample": { state: "UNAVAILABLE", sourceStep: "sample_assets", reason: "BUDGET_EXHAUSTED", errorId: "err-9" },
      }),
      sampling: [sampling({ id: "smp-pages", unit: "page" })],
    });
    for (const id of SAMPLED_IDS) {
      const result = run(id, snapshot);
      expect(result.state, id).not.toBe("FAIL");
    }
  });
});
