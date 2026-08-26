// tests/artifacts/demo.test.ts — the seeded dataset's own invariants.
//
// These are the assertions that stop the demo quietly rotting: that it is
// honestly labelled, internally consistent, idempotent by construction, and
// still covers every state the report has to render.

import { describe, expect, it } from "vitest";

import { BADGE_REQUIREMENTS, PILLAR_WEIGHTS, isComparable } from "@/contracts/ruleset";
import type { CheckState, EvidenceMode } from "@/contracts/scanner";
import { PACKAGES } from "@/contracts/api";
import { hashToken, isWellFormedToken, tokensMatch } from "@/contracts/tokens";
import {
  DEMO_API_KEYS,
  DEMO_LEADS,
  DEMO_LEAD_BATCH,
  DEMO_MONITORS,
  DEMO_ORDERS,
  DEMO_RULESET,
  DEMO_SCANS,
  DEMO_SCAN_BY_SEED_KEY,
  PORTAL_ORDER_SEED_KEY,
  PORTAL_TOKEN,
  SAMPLE_REPORT_JOB_ID,
  SAMPLE_REPORT_PATH,
  SAMPLE_REPORT_SEED_KEY,
  SAMPLE_REPORT_SHARE_TOKEN,
  demoRevenueCents,
  demoUuid,
} from "@/lib/demo";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

describe("seeded identity", () => {
  it("derives every id deterministically from its seed key", () => {
    expect(demoUuid("scan:sample-report")).toBe(demoUuid("scan:sample-report"));
    expect(demoUuid("scan:sample-report")).not.toBe(demoUuid("scan:badge-verified"));
    expect(SAMPLE_REPORT_JOB_ID).toBe(demoUuid(SAMPLE_REPORT_SEED_KEY));
  });

  it("produces ids the report UI recognises as job ids", () => {
    for (const scan of DEMO_SCANS) {
      expect(scan.jobId, scan.seedKey).toMatch(UUID);
    }
  });

  it("gives every seeded row a unique seed key", () => {
    const keys = [
      ...DEMO_SCANS.map((scan) => scan.seedKey),
      ...DEMO_ORDERS.map((order) => order.seedKey),
      ...DEMO_MONITORS.map((monitor) => monitor.seedKey),
      ...DEMO_API_KEYS.map((key) => key.seedKey),
      DEMO_LEAD_BATCH.seedKey,
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("gives every derived id a unique value", () => {
    const ids = [
      ...DEMO_SCANS.map((scan) => scan.jobId),
      ...DEMO_ORDERS.map((order) => order.id),
      ...DEMO_MONITORS.map((monitor) => monitor.id),
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("the sample report token A8 links to", () => {
  it("is a well-formed capability token", () => {
    expect(isWellFormedToken(SAMPLE_REPORT_SHARE_TOKEN)).toBe(true);
    expect(SAMPLE_REPORT_PATH).toBe(`/r/${SAMPLE_REPORT_SHARE_TOKEN}`);
  });

  it("belongs to the sample report scan and is stable", () => {
    const scan = DEMO_SCAN_BY_SEED_KEY.get(SAMPLE_REPORT_SEED_KEY);
    expect(scan?.shareToken).toBe(SAMPLE_REPORT_SHARE_TOKEN);
    expect(scan?.status).toBe("succeeded");
    expect(scan?.score).not.toBeNull();
  });

  it("hashes with the canonical scheme, domain-separated by kind", () => {
    const pepper = "test-pepper";
    const asShare = hashToken(SAMPLE_REPORT_SHARE_TOKEN, pepper, "share");
    const asRun = hashToken(SAMPLE_REPORT_SHARE_TOKEN, pepper, "run");
    expect(tokensMatch(asShare, hashToken(SAMPLE_REPORT_SHARE_TOKEN, pepper, "share"))).toBe(true);
    expect(tokensMatch(asShare, asRun)).toBe(false);
  });

  it("never reuses the run token as the share token", () => {
    for (const scan of DEMO_SCANS) {
      expect(scan.runToken, scan.seedKey).not.toBe(scan.shareToken);
      expect(isWellFormedToken(scan.runToken)).toBe(true);
      expect(isWellFormedToken(scan.shareToken)).toBe(true);
    }
  });

  it("gives the portal order a well-formed portal token", () => {
    const order = DEMO_ORDERS.find((entry) => entry.seedKey === PORTAL_ORDER_SEED_KEY);
    expect(order?.portalToken).toBe(PORTAL_TOKEN);
    expect(isWellFormedToken(PORTAL_TOKEN)).toBe(true);
  });
});

describe("the seeded scan set", () => {
  it("has at least twelve scans", () => {
    expect(DEMO_SCANS.length).toBeGreaterThanOrEqual(12);
  });

  it("covers every job status the console renders", () => {
    const statuses = new Set(DEMO_SCANS.map((scan) => scan.status));
    expect(statuses.has("succeeded")).toBe(true);
    expect(statuses.has("running")).toBe(true);
    expect(statuses.has("failed")).toBe(true);
  });

  it("covers both evaluation profiles", () => {
    const profiles = new Set(DEMO_SCANS.map((scan) => scan.profile));
    expect(profiles).toEqual(new Set(["core", "extended-psi"]));
  });

  it("covers every headline status", () => {
    const headlines = new Set(
      DEMO_SCANS.map((scan) => scan.score?.headlineStatus).filter((value) => value !== undefined),
    );
    expect(headlines.has("BLOCKED")).toBe(true);
    expect(headlines.has("NOT_READY")).toBe(true);
    expect(headlines.has("NEARLY_READY")).toBe(true);
    expect(headlines.has("LAUNCH_READY")).toBe(true);
    expect(headlines.has("INSUFFICIENT_EVIDENCE")).toBe(true);
  });

  it("covers every CheckState and every EvidenceMode across the completed scans", () => {
    const states = new Set<CheckState>();
    const modes = new Set<EvidenceMode>();
    for (const scan of DEMO_SCANS) {
      for (const result of scan.results) {
        states.add(result.state);
        modes.add(result.evidenceMode);
      }
    }
    expect(states).toEqual(new Set<CheckState>(["PASS", "FAIL", "UNKNOWN", "NOT_APPLICABLE"]));
    expect(modes).toEqual(
      new Set<EvidenceMode>(["AUTOMATED", "SAMPLED", "OPTIONAL", "MANUAL_REVIEW", "DEMO_DATA"]),
    );
  });

  it("labels seeded evidence as DEMO_DATA rather than dressing it as automated", () => {
    const seeded = DEMO_SCANS.flatMap((scan) =>
      scan.results.filter((result) => result.evidenceMode === "DEMO_DATA"),
    );
    expect(seeded.length).toBeGreaterThan(0);
    for (const result of seeded) {
      expect(result.summary.toUpperCase()).toContain("SEEDED");
    }
  });

  it("caps a confirmed blocker at 49 and calls it BLOCKED", () => {
    const blocked = DEMO_SCAN_BY_SEED_KEY.get("scan:blocked-noindex");
    expect(blocked?.score?.headlineStatus).toBe("BLOCKED");
    expect(blocked?.score?.displayedScore).toBeLessThanOrEqual(49);
    expect(blocked?.score?.rawScore ?? 0).toBeGreaterThan(49);
    expect(blocked?.score?.confirmedBlockers.length ?? 0).toBeGreaterThan(0);
  });

  it("never lets a pillar with no known weight score zero", () => {
    let scoredPillars = 0;
    for (const scan of DEMO_SCANS) {
      for (const pillar of scan.score?.pillars ?? []) {
        if (pillar.score !== null) scoredPillars += 1;
        const counts = pillar.counts;
        // No known weight -> null. The stack pillar reaches this branch even
        // when it passed, because every stack check carries weight 0 by design.
        if (counts.PASS + counts.FAIL === 0) {
          expect(pillar.score, `${scan.seedKey}/${pillar.pillar}`).toBeNull();
        }
        if (pillar.score !== null) {
          expect(pillar.score).toBeGreaterThanOrEqual(0);
          expect(pillar.score).toBeLessThanOrEqual(100);
        }
      }
    }
    expect(scoredPillars).toBeGreaterThan(0);
  });

  it("excludes NOT_APPLICABLE from both the score and the coverage denominator", () => {
    const withNa = DEMO_SCANS.find((scan) =>
      scan.results.some((result) => result.state === "NOT_APPLICABLE"),
    );
    expect(withNa).toBeDefined();
    for (const pillar of withNa?.score?.pillars ?? []) {
      const applicable = pillar.counts.PASS + pillar.counts.FAIL + pillar.counts.UNKNOWN;
      if (applicable === 0) {
        expect(pillar.coverage).toBeNull();
      }
    }
  });

  it("never scores the stack pillar", () => {
    expect(PILLAR_WEIGHTS.stack).toBe(0);
    for (const scan of DEMO_SCANS) {
      const stackResults = scan.results.filter((result) => result.pillar === "stack");
      for (const result of stackResults) expect(result.weight).toBe(0);
    }
  });

  it("gives the badge scan everything the badge requires", () => {
    const badge = DEMO_SCAN_BY_SEED_KEY.get("scan:badge-verified");
    const score = badge?.score;
    expect(score?.displayedScore ?? 0).toBeGreaterThanOrEqual(BADGE_REQUIREMENTS.minScore);
    expect(Number(score?.coverage ?? "0")).toBeGreaterThanOrEqual(BADGE_REQUIREMENTS.minCoverage);
    expect(score?.confirmedBlockers.length).toBe(0);
    const criticalFailures = (badge?.results ?? []).filter(
      (result) => result.state === "FAIL" && result.severity === "critical",
    );
    expect(criticalFailures.length).toBe(BADGE_REQUIREMENTS.maxCriticals);
    expect(badge?.domainVerificationToken).not.toBeNull();
  });

  it("has one comparable historical pair and one that must refuse to compare", () => {
    const before = DEMO_SCAN_BY_SEED_KEY.get("scan:history-before");
    const after = DEMO_SCAN_BY_SEED_KEY.get("scan:history-after");
    const legacy = DEMO_SCAN_BY_SEED_KEY.get("scan:history-old-ruleset");

    const key = (scan: typeof before) => ({
      rulesetHash: scan?.rulesetHash ?? "",
      profile: scan?.profile ?? "core",
      evidenceSchema: DEMO_RULESET.evidenceSchema,
    });

    expect(before?.host).toBe(after?.host);
    expect(isComparable(key(before), key(after))).toBe(true);
    expect(isComparable(key(legacy), key(after))).toBe(false);

    const delta = (after?.score?.displayedScore ?? 0) - (before?.score?.displayedScore ?? 0);
    expect(delta).toBeGreaterThanOrEqual(20);
  });

  it("gives every completed scan its full set of child rows", () => {
    for (const scan of DEMO_SCANS.filter((entry) => entry.status === "succeeded")) {
      expect(scan.results.length, scan.seedKey).toBeGreaterThan(20);
      expect(scan.steps.length).toBe(14);
      expect(scan.parts.length).toBeGreaterThan(0);
      expect(scan.manualTasks.length).toBeGreaterThan(0);
      for (const part of scan.parts) {
        expect(part.payloadBytes).toBeGreaterThan(0);
        expect(part.payloadBytes).toBeLessThanOrEqual(524_288);
        expect(part.payloadSha256.length).toBe(32);
      }
    }
  });

  it("gives every FAIL a fix and every UNKNOWN a gate", () => {
    for (const scan of DEMO_SCANS) {
      for (const result of scan.results) {
        if (result.state === "FAIL") {
          expect(result.fix, result.checkId).not.toBeNull();
          expect(result.evidence.length).toBeGreaterThan(0);
        }
        if (result.state === "UNKNOWN") expect(result.gate, result.checkId).not.toBeNull();
        if (result.state === "NOT_APPLICABLE") {
          expect(result.notApplicableReason, result.checkId).not.toBeNull();
        }
        if (result.evidenceMode === "SAMPLED") expect(result.sampling).not.toBeNull();
        else expect(result.sampling).toBeNull();
      }
    }
  });

  it("has one prompt per failing check on the sample report, in Lovable's dialect", () => {
    const scan = DEMO_SCAN_BY_SEED_KEY.get(SAMPLE_REPORT_SEED_KEY);
    const failures = (scan?.results ?? []).filter((result) => result.state === "FAIL").length;
    expect(scan?.fixPrompts.length).toBe(failures);
    for (const prompt of scan?.fixPrompts ?? []) expect(prompt.builder).toBe("lovable");
  });
});

describe("orders, leads and monitors", () => {
  it("has at least six orders across every operational status", () => {
    expect(DEMO_ORDERS.length).toBeGreaterThanOrEqual(6);
    const statuses = new Set(DEMO_ORDERS.map((order) => order.status));
    for (const status of ["intake", "queued", "in_progress", "qa", "delivered"] as const) {
      expect(statuses.has(status), status).toBe(true);
    }
    expect(DEMO_ORDERS.some((order) => order.overdue)).toBe(true);
  });

  it("keeps an overdue order genuinely past its SLA and undelivered", () => {
    const overdue = DEMO_ORDERS.filter((order) => order.overdue);
    for (const order of overdue) {
      expect(order.deliveredAfterHours).toBeNull();
      expect(order.slaHours).not.toBeNull();
      expect(order.createdHoursAgo).toBeGreaterThan(order.slaHours ?? 0);
    }
  });

  it("takes every price from PACKAGES rather than inventing one", () => {
    for (const order of DEMO_ORDERS) {
      expect(order.priceCents).toBe(PACKAGES[order.package].priceCents);
    }
  });

  it("derives revenue from the seeded orders", () => {
    const expected = DEMO_ORDERS.filter((order) => order.status !== "cancelled").reduce(
      (total, order) => total + PACKAGES[order.package].priceCents,
      0,
    );
    expect(demoRevenueCents()).toBe(expected);
  });

  it("gives every order an event trail and deliverables", () => {
    for (const order of DEMO_ORDERS) {
      expect(order.events.length, order.seedKey).toBeGreaterThan(0);
      expect(order.deliverables.length).toBeGreaterThan(0);
    }
  });

  it("seeds about twenty varied leads whose outreach was never sent", () => {
    expect(DEMO_LEADS.length).toBeGreaterThanOrEqual(20);
    expect(new Set(DEMO_LEADS.map((lead) => lead.status)).size).toBeGreaterThanOrEqual(5);
    const drafted = DEMO_LEADS.filter((lead) => lead.outreach !== null);
    expect(drafted.length).toBeGreaterThan(0);
    for (const lead of drafted) {
      const outreach = lead.outreach as Record<string, unknown>;
      expect(outreach["state"]).toBe("drafted");
      expect(outreach["sentAt"]).toBeNull();
    }
  });

  it("has three monitors whose history moves in both directions", () => {
    expect(DEMO_MONITORS.length).toBe(3);
    const deltas = DEMO_MONITORS.flatMap((monitor) =>
      monitor.runs.map((run) => run.delta).filter((delta): delta is number => delta !== null),
    );
    expect(deltas.some((delta) => delta > 0)).toBe(true);
    expect(deltas.some((delta) => delta < 0)).toBe(true);
    expect(
      DEMO_MONITORS.some((monitor) => monitor.runs.some((run) => !run.comparable)),
    ).toBe(true);
  });

  it("seeds one revoked API key and no reusable raw key", () => {
    expect(DEMO_API_KEYS.filter((key) => key.revoked).length).toBe(1);
    for (const key of DEMO_API_KEYS) {
      expect(key.prefix.startsWith("pf_")).toBe(true);
      expect(key.prefix.length).toBeLessThanOrEqual(16);
    }
  });
});
