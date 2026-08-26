// tests/checks/discovery/honesty.test.ts
// The specific overclaims this group is most tempted to make, each pinned to a
// test: llms.txt must never cost a site points, AEO validity must not imply a
// rich result, analytics absence must not be reported as "you have no
// analytics", a missing canonical must not be called simply wrong, and the
// share-card checks must never claim to have rendered a card.

import { describe, expect, it } from "vitest";
import { discoveryChecks } from "@/lib/checks/discovery";
import type { CheckResult, ScanSnapshot } from "@/contracts/scanner";
import {
  ORIGIN,
  jsonLd,
  llmsResource,
  makeDom,
  makeFullSnapshot,
  makeResource,
  makeSnapshot,
  manifestResource,
  meta,
  relLink,
} from "./fixtures";

function run(id: string, snapshot: ScanSnapshot): CheckResult {
  const definition = discoveryChecks.find((candidate) => candidate.id === id);
  if (definition === undefined) throw new Error(`no check ${id}`);
  return definition.evaluate(snapshot);
}

describe("LLMS-001/002 never penalise a site", () => {
  it("are info with weight 0", () => {
    for (const id of ["aeo.llms-txt", "aeo.llms-txt-structure"]) {
      const definition = discoveryChecks.find((candidate) => candidate.id === id);
      expect(definition?.severity, id).toBe("info");
      expect(definition?.weight, id).toBe(0);
    }
  });

  it("never return FAIL, present or absent", () => {
    for (const llms of [llmsResource(), llmsResource({ status: 404 }), llmsResource({ headings: [], linkCount: 0 })]) {
      for (const id of ["aeo.llms-txt", "aeo.llms-txt-structure"]) {
        expect(run(id, makeSnapshot({ llms })).state, id).not.toBe("FAIL");
      }
    }
  });

  it("frame a missing llms.txt as an opportunity, not a gap", () => {
    const result = run("aeo.llms-txt", makeSnapshot({ llms: llmsResource({ status: 404 }) }));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("Nothing is wrong");
    expect(result.summary).toContain("community convention, not a standard");
  });
});

describe("AEO-002 does not promise rich results", () => {
  it("says so on both pass and fail", () => {
    const pass = run("aeo.structured-data-validity", makeSnapshot());
    expect(pass.state).toBe("PASS");
    expect(pass.summary).toContain("does not mean you will get a rich result");

    const broken = makeSnapshot({
      dom: makeDom({ jsonLd: [jsonLd(null, [], "Unexpected token }")] }),
    });
    const fail = run("aeo.structured-data-validity", broken);
    expect(fail.state).toBe("FAIL");
    expect(fail.summary).toContain("does not mean you will get a rich result");
  });

  it("is NOT_APPLICABLE, not FAIL, when there is no JSON-LD to validate", () => {
    const result = run("aeo.structured-data-validity", makeSnapshot({ dom: makeDom({ jsonLd: [] }) }));
    expect(result.state).toBe("NOT_APPLICABLE");
  });
});

describe("AEO-001 admits it only reads JSON-LD", () => {
  it("says microdata and RDFa are invisible when it reports none", () => {
    const result = run("aeo.structured-data", makeSnapshot({ dom: makeDom({ jsonLd: [] }) }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("microdata or RDFa");
  });
});

describe("ANA-001 never says the site has no analytics", () => {
  it("phrases a negative as 'we did not find … in the HTML we fetched'", () => {
    const result = run("analytics.tag-present", makeSnapshot({ dom: makeDom({ scripts: [] }) }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("did not find an analytics tag in the HTML we fetched");
    expect(result.summary).toContain("not proof you have no analytics");
    expect(result.summary).toContain("tag manager");
  });

  it("passes when a known vendor script is present", () => {
    expect(run("analytics.tag-present", makeSnapshot()).state).toBe("PASS");
  });
});

describe("ANA-002 admits DNS verification is invisible", () => {
  it("says so whether or not a tag is present", () => {
    for (const dom of [makeDom(), makeDom({ metas: [meta("google-site-verification", "abc123")] })]) {
      const result = run("analytics.search-console-verification", makeSnapshot({ dom }));
      expect(result.state).toBe("PASS");
      expect(result.summary).toContain("DNS TXT record");
    }
  });
});

describe("SEO-004 does not call a missing canonical simply wrong", () => {
  it("fails INFERRED and says a missing canonical is not universally wrong", () => {
    const dom = makeDom({ links: makeDom().links.filter((link) => !link.rel.includes("canonical")) });
    const result = run("seo.canonical", makeSnapshot({ dom }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("not automatically wrong");
  });
});

describe("SEO-005 separates structural conflicts from a deliberate cross-site canonical", () => {
  it("calls two different canonicals CONFIRMED", () => {
    const dom = makeDom({ links: [relLink(["canonical"], `${ORIGIN}/a`), relLink(["canonical"], `${ORIGIN}/b`)] });
    const result = run("seo.canonical-conflict", makeSnapshot({ dom }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
  });

  it("calls a single cross-site canonical INFERRED and asks for confirmation", () => {
    const dom = makeDom({ links: [relLink(["canonical"], "https://partner.example.net/a")] });
    const result = run("seo.canonical-conflict", makeSnapshot({ dom }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("confirm it is deliberate");
  });
});

describe("SEO-006 treats multiple H1s as evidence, not a failure", () => {
  it("passes with several H1s and says why", () => {
    const dom = makeDom({
      headings: [
        { level: 1, text: "One", anchor: makeDom().headings[0]!.anchor },
        { level: 1, text: "Two", anchor: makeDom().headings[0]!.anchor },
      ],
    });
    const result = run("seo.h1", makeSnapshot({ dom }));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("not a defect");
  });

  it("fails CONFIRMED with no H1 at all", () => {
    const result = run("seo.h1", makeSnapshot({ dom: makeDom({ headings: [] }) }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
  });
});

describe("SEO-009 is an inventory that cannot fail", () => {
  it("is info with weight 0 and passes even with no links", () => {
    const definition = discoveryChecks.find((candidate) => candidate.id === "seo.internal-links");
    expect(definition?.weight).toBe(0);
    const result = run("seo.internal-links", makeSnapshot({ dom: makeDom({ links: [] }) }));
    expect(result.state).toBe("PASS");
  });
});

describe("SOC-002 / SOCIAL-001 never claim to have rendered a card", () => {
  it("say so on the declaration check", () => {
    const result = run("metadata.open-graph-image", makeSnapshot());
    expect(result.summary).toContain("do not render the card");
  });

  it("say so on the fetched-image check", () => {
    const result = run("metadata.share-image-fetched", makeFullSnapshot());
    expect(result.summary).toContain("do not render the card");
  });

  it("fails a relative og:image, which crawlers will not resolve", () => {
    const dom = makeDom({
      metas: [...makeDom().metas.filter((entry) => entry.key !== "og:image"), meta("og:image", "/og.png", "property")],
    });
    const result = run("metadata.open-graph-image", makeSnapshot({ dom }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.summary).toContain("not absolute");
  });
});

describe("SOC-003 credits the Open Graph fallback instead of failing twice", () => {
  it("passes without twitter:card when the OG tags are complete", () => {
    const dom = makeDom({ metas: makeDom().metas.filter((entry) => entry.key !== "twitter:card") });
    const result = run("metadata.twitter-card", makeSnapshot({ dom }));
    expect(result.state).toBe("PASS");
    expect(result.summary).toContain("falls back");
  });

  it("fails when there is neither a card tag nor a usable OG fallback", () => {
    const dom = makeDom({ metas: [meta("description", "hello")] });
    const result = run("metadata.twitter-card", makeSnapshot({ dom }));
    expect(result.state).toBe("FAIL");
  });
});

describe("SOC-004 acknowledges the /favicon.ico convention", () => {
  it("does not claim a site has no icon at all", () => {
    const dom = makeDom({ links: makeDom().links.filter((link) => link.rel.length === 0) });
    const result = run("metadata.favicon", makeSnapshot({ dom }));
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("INFERRED");
    expect(result.summary).toContain("/favicon.ico");
    expect(result.summary).toContain("did not fetch");
  });
});

describe("MANIFEST-001/002 stay out of the way when no manifest is claimed", () => {
  it("are NOT_APPLICABLE without a manifest link", () => {
    for (const id of ["metadata.manifest", "metadata.manifest-fields"]) {
      expect(run(id, makeSnapshot()).state, id).toBe("NOT_APPLICABLE");
    }
  });

  it("fail CONFIRMED when a linked manifest 404s", () => {
    const snapshot = makeSnapshot({
      dom: makeDom({ links: [...makeDom().links, relLink(["manifest"], "/manifest.webmanifest")] }),
      manifest: manifestResource(null, 404),
    });
    const result = run("metadata.manifest", snapshot);
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.summary).toContain("does not prove the install prompt works");
  });
});

describe("SITEMAP-001 admits it only looks in two places", () => {
  it("says so when it finds nothing", () => {
    const snapshot = makeFullSnapshot({
      sitemap: makeResource({
        kind: "sitemap",
        url: `${ORIGIN}/sitemap.xml`,
        status: 404,
        contentType: "text/html",
        parsed: { exists: false },
      }),
    });
    const result = run("seo.sitemap-present", snapshot);
    expect(result.state).toBe("FAIL");
    if (result.state !== "FAIL") return;
    expect(result.confirmation).toBe("CONFIRMED");
    expect(result.summary).toContain("published at some other address");
  });

  it("returns UNKNOWN, not FAIL, when no sitemap lookup was recorded at all", () => {
    const result = run("seo.sitemap-present", makeSnapshot());
    expect(result.state).toBe("UNKNOWN");
    if (result.state !== "UNKNOWN") return;
    expect(result.gate.unmet.length).toBeGreaterThan(0);
  });
});
