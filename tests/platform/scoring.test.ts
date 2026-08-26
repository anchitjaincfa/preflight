// tests/platform/scoring.test.ts — the invariants the product's honesty rests on.
import { describe, expect, it, beforeEach } from "vitest";

import { BLOCKED_SCORE_CAP, PILLAR_WEIGHTS } from "@/contracts/ruleset";
import { computeScore, coverageBand } from "@/lib/scoring";
import { resetCounter, result } from "./helpers";

const RULESET = { rulesetHash: "test-hash" };

beforeEach(() => {
  resetCounter();
});

describe("UNKNOWN lowers coverage but never the score", () => {
  it("scores identically with and without an UNKNOWN alongside", () => {
    const known = [
      result({ pillar: "seo", state: "PASS" }),
      result({ pillar: "seo", state: "FAIL" }),
    ];
    const withUnknown = [...known, result({ pillar: "seo", state: "UNKNOWN" })];

    const a = computeScore(known, RULESET);
    const b = computeScore(withUnknown, RULESET);

    expect(b.rawScore).toBe(a.rawScore);
    expect(b.displayedScore).toBe(a.displayedScore);
    expect(b.coverage).toBeLessThan(a.coverage);
    expect(a.coverage).toBe(100);
  });

  it("a pillar of nothing but UNKNOWN has coverage 0 and no score", () => {
    const scored = computeScore(
      [
        result({ pillar: "a11y", state: "UNKNOWN" }),
        result({ pillar: "a11y", state: "UNKNOWN" }),
      ],
      RULESET,
    );
    const a11y = scored.pillars.find((pillar) => pillar.pillar === "a11y");
    expect(a11y?.score).toBeNull();
    expect(a11y?.coverage).toBe(0);
  });
});

describe("a pillar with no known weight is null, never 0 and never 100", () => {
  it("returns null and excludes the pillar from aggregation", () => {
    const scored = computeScore(
      [
        result({ pillar: "seo", state: "PASS" }),
        result({ pillar: "security", state: "UNKNOWN" }),
      ],
      RULESET,
    );
    const security = scored.pillars.find((pillar) => pillar.pillar === "security");
    expect(security?.score).toBeNull();
    expect(security?.score).not.toBe(0);
    expect(security?.score).not.toBe(100);
    // Only `seo` had a defined score, and it was a clean pass.
    expect(scored.rawScore).toBe(100);
  });

  it("every pillar unknown yields INSUFFICIENT_EVIDENCE rather than a zero score", () => {
    const scored = computeScore([result({ pillar: "seo", state: "UNKNOWN" })], RULESET);
    expect(scored.headlineStatus).toBe("INSUFFICIENT_EVIDENCE");
    expect(scored.pillars.every((pillar) => pillar.score === null)).toBe(true);
  });
});

describe("NOT_APPLICABLE is excluded from score and from coverage", () => {
  it("changes neither number", () => {
    const base = [
      result({ pillar: "seo", state: "PASS" }),
      result({ pillar: "seo", state: "UNKNOWN" }),
    ];
    const withNa = [...base, result({ pillar: "seo", state: "NOT_APPLICABLE" })];
    const a = computeScore(base, RULESET);
    const b = computeScore(withNa, RULESET);
    expect(b.rawScore).toBe(a.rawScore);
    expect(b.coverage).toBe(a.coverage);
  });
});

describe("only a CONFIRMED blocker caps the headline", () => {
  it("an INFERRED blocker does not cap and does not say BLOCKED", () => {
    const results = [
      result({ pillar: "security", state: "FAIL", severity: "blocker", confirmation: "INFERRED" }),
      ...Array.from({ length: 12 }, () => result({ pillar: "seo", state: "PASS" })),
      ...Array.from({ length: 12 }, () => result({ pillar: "performance", state: "PASS" })),
      ...Array.from({ length: 12 }, () => result({ pillar: "a11y", state: "PASS" })),
    ];
    const scored = computeScore(results, RULESET);
    expect(scored.headlineStatus).not.toBe("BLOCKED");
    expect(scored.displayedScore).toBe(scored.rawScore);
    expect(scored.displayedScore).toBeGreaterThan(BLOCKED_SCORE_CAP);
    expect(scored.confirmedBlockers).toEqual([]);
    expect(scored.inferredBlockers).toHaveLength(1);
  });

  it("a CONFIRMED blocker caps at 49 and says BLOCKED", () => {
    const results = [
      result({
        pillar: "security",
        state: "FAIL",
        severity: "blocker",
        confirmation: "CONFIRMED",
        checkId: "security.tls-invalid",
      }),
      ...Array.from({ length: 30 }, () => result({ pillar: "seo", state: "PASS" })),
      ...Array.from({ length: 30 }, () => result({ pillar: "performance", state: "PASS" })),
    ];
    const scored = computeScore(results, RULESET);
    expect(scored.headlineStatus).toBe("BLOCKED");
    expect(scored.displayedScore).toBe(BLOCKED_SCORE_CAP);
    expect(scored.displayedScore).toBeLessThanOrEqual(BLOCKED_SCORE_CAP);
    expect(scored.rawScore).toBeGreaterThan(BLOCKED_SCORE_CAP);
    expect(scored.confirmedBlockers).toEqual(["security.tls-invalid"]);
  });

  it("the cap never raises a low score", () => {
    const scored = computeScore(
      [
        result({ pillar: "security", state: "FAIL", severity: "blocker", confirmation: "CONFIRMED" }),
        result({ pillar: "seo", state: "FAIL" }),
      ],
      RULESET,
    );
    expect(scored.rawScore).toBe(0);
    expect(scored.displayedScore).toBe(0);
  });
});

describe("aggregation does not round pillar scores first", () => {
  it("uses the exact pillar value in the weighted mean", () => {
    // seo: 2 of 3 equal-weight checks pass -> 66.666...
    const results = [
      result({ pillar: "seo", state: "PASS" }),
      result({ pillar: "seo", state: "PASS" }),
      result({ pillar: "seo", state: "FAIL" }),
    ];
    const scored = computeScore(results, RULESET);
    const seo = scored.pillars.find((pillar) => pillar.pillar === "seo");

    // Presented rounded...
    expect(seo?.score).toBe(67);
    // ...but aggregated exact.
    expect(scored.exactPillarScores.seo).toBeCloseTo(200 / 3, 10);
    expect(scored.rawScore).toBe(Math.round(200 / 3));
  });

  it("weights pillars by PILLAR_WEIGHTS", () => {
    const scored = computeScore(
      [
        result({ pillar: "seo", state: "PASS" }),
        result({ pillar: "trust", state: "FAIL" }),
      ],
      RULESET,
    );
    const expected = Math.round(
      (PILLAR_WEIGHTS.seo * 100 + PILLAR_WEIGHTS.trust * 0) /
        (PILLAR_WEIGHTS.seo + PILLAR_WEIGHTS.trust),
    );
    expect(scored.rawScore).toBe(expected);
  });

  it("a zero-weight pillar cannot move the aggregate", () => {
    const withoutStack = computeScore([result({ pillar: "seo", state: "PASS" })], RULESET);
    const withStack = computeScore(
      [result({ pillar: "seo", state: "PASS" }), result({ pillar: "stack", state: "FAIL" })],
      RULESET,
    );
    expect(withStack.rawScore).toBe(withoutStack.rawScore);
  });
});

describe("coverage bands", () => {
  it("splits at 40 and 80", () => {
    expect(coverageBand(0)).toBe("insufficient");
    expect(coverageBand(39.99)).toBe("insufficient");
    expect(coverageBand(40)).toBe("provisional");
    expect(coverageBand(79.99)).toBe("provisional");
    expect(coverageBand(80)).toBe("normal");
    expect(coverageBand(100)).toBe("normal");
  });

  it("coverage below 40 reads as INSUFFICIENT_EVIDENCE", () => {
    const results = [
      result({ pillar: "seo", state: "PASS" }),
      result({ pillar: "seo", state: "UNKNOWN" }),
      result({ pillar: "seo", state: "UNKNOWN" }),
    ];
    const scored = computeScore(results, RULESET);
    expect(scored.coverage).toBeCloseTo(33.33, 2);
    expect(scored.headlineStatus).toBe("INSUFFICIENT_EVIDENCE");
  });

  it("a confirmed blocker outranks thin coverage", () => {
    const scored = computeScore(
      [
        result({ pillar: "security", state: "FAIL", severity: "blocker", confirmation: "CONFIRMED" }),
        ...Array.from({ length: 20 }, () => result({ pillar: "seo", state: "UNKNOWN" })),
      ],
      RULESET,
    );
    expect(scored.coverage).toBeLessThan(40);
    expect(scored.headlineStatus).toBe("BLOCKED");
  });
});

describe("the counts a report renders", () => {
  it("counts states per pillar and failures by severity", () => {
    const scored = computeScore(
      [
        result({ pillar: "seo", state: "PASS" }),
        result({ pillar: "seo", state: "FAIL", severity: "critical" }),
        result({ pillar: "seo", state: "FAIL", severity: "warning" }),
        result({ pillar: "seo", state: "UNKNOWN" }),
        result({ pillar: "seo", state: "NOT_APPLICABLE" }),
      ],
      RULESET,
    );
    const seo = scored.pillars.find((pillar) => pillar.pillar === "seo");
    expect(seo?.counts).toEqual({ PASS: 1, FAIL: 2, UNKNOWN: 1, NOT_APPLICABLE: 1 });
    expect(seo?.bySeverity).toEqual({ blocker: 0, critical: 1, warning: 1, info: 0 });
  });

  it("ignores a result for an unrecognised pillar rather than crashing", () => {
    const rogue = { ...result({ pillar: "seo", state: "PASS" }), pillar: "made-up" } as never;
    const scored = computeScore([rogue], RULESET);
    expect(scored.headlineStatus).toBe("INSUFFICIENT_EVIDENCE");
  });
});
