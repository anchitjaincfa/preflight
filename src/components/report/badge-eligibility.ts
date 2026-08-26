// src/components/report/badge-eligibility.ts
//
// Whether a scan may wear the Launch Ready badge. The badge is a public claim
// made on someone else's website, so it is the strictest thing in the product:
// it fails closed on every axis, and a scan that merely looks good does not
// qualify.
//
// BADGE_REQUIREMENTS is foundation-owned. Nothing here relaxes it.

import { BADGE_REQUIREMENTS } from "@/contracts/ruleset";
import type { ReportBundle } from "./report-data";

export interface BadgeVerdict {
  readonly eligible: boolean;
  /** Every requirement that is not met, in reader-facing language. */
  readonly unmet: readonly string[];
  readonly score: number | null;
  readonly coverage: number | null;
  readonly rulesetSemver: string;
  /** ISO date (YYYY-MM-DD) the badge asserts. */
  readonly verifiedOn: string | null;
  readonly host: string;
  /** Which evaluation profile produced the verdict. */
  readonly profile: string;
  /** Severe checks that could not be judged. */
  readonly unresolvedSevere: number;
}

export function isBadgeEligible(bundle: ReportBundle): BadgeVerdict {
  const { report, domainVerified } = bundle;
  const unmet: string[] = [];

  const score = report.score;
  const blockers = report.findings.filter(
    (f) => f.state === "FAIL" && f.severity === "blocker",
  ).length;
  const criticals = report.findings.filter(
    (f) => f.state === "FAIL" && f.severity === "critical",
  ).length;

  // "No blockers" must mean "no blockers exist", not "none were observed".
  // A blocker- or critical-severity check that gated to UNKNOWN is precisely
  // the case where we do not know — and the badge is a public claim on someone
  // else's site, so it fails closed rather than reading silence as a pass.
  const unresolvedSevere = report.findings.filter(
    (f) =>
      f.state === "UNKNOWN" &&
      (f.severity === "blocker" || f.severity === "critical"),
  );

  if (report.job.demo) {
    unmet.push("This is a seeded demo scan, so it can never carry a badge.");
  }
  if (report.job.status !== "succeeded") {
    unmet.push(
      `The scan finished as "${report.job.status}". Only a scan that completed every step can be badged.`,
    );
  }
  if (score === null) {
    unmet.push("This scan has no published score.");
  } else {
    if (score.headlineStatus === "BLOCKED") {
      unmet.push("A confirmed blocker is live on the site.");
    }
    if (score.headlineStatus === "INSUFFICIENT_EVIDENCE") {
      unmet.push("There was not enough evidence to publish a score.");
    }
    if (score.displayed < BADGE_REQUIREMENTS.minScore) {
      unmet.push(
        `Score is ${Math.round(score.displayed)}; the badge needs at least ${BADGE_REQUIREMENTS.minScore}.`,
      );
    }
    if (score.coverage < BADGE_REQUIREMENTS.minCoverage) {
      unmet.push(
        `Evidence coverage is ${Math.round(score.coverage)}%; the badge needs at least ${BADGE_REQUIREMENTS.minCoverage}%.`,
      );
    }
  }
  if (blockers > BADGE_REQUIREMENTS.maxBlockers) {
    unmet.push(
      `${blockers} failing blocker ${blockers === 1 ? "check" : "checks"}; the badge allows ${BADGE_REQUIREMENTS.maxBlockers}.`,
    );
  }
  if (criticals > BADGE_REQUIREMENTS.maxCriticals) {
    unmet.push(
      `${criticals} failing critical ${criticals === 1 ? "check" : "checks"}; the badge allows ${BADGE_REQUIREMENTS.maxCriticals}.`,
    );
  }
  if (unresolvedSevere.length > 0) {
    const optional = unresolvedSevere.filter((f) => f.evidenceMode === "OPTIONAL").length;
    const detail =
      optional === unresolvedSevere.length
        ? " They need an optional provider (PageSpeed or the AI review) that is not configured."
        : "";
    unmet.push(
      `${unresolvedSevere.length} blocker- or critical-severity ${
        unresolvedSevere.length === 1 ? "check" : "checks"
      } could not be judged, so we cannot say the site is clear of them.${detail}`,
    );
  }
  if (BADGE_REQUIREMENTS.requiresDomainVerification && !domainVerified) {
    unmet.push(
      `Ownership of ${report.job.host} has not been verified, so we cannot let a badge for it be published.`,
    );
  }

  const finished = report.job.finishedAt;

  return {
    eligible: unmet.length === 0,
    unmet,
    score: score === null ? null : Math.round(score.displayed),
    coverage: score === null ? null : Math.round(score.coverage),
    rulesetSemver: report.ruleset.semver,
    verifiedOn: finished === null ? null : finished.slice(0, 10),
    host: report.job.host,
    profile: report.job.profile,
    unresolvedSevere: unresolvedSevere.length,
  };
}
