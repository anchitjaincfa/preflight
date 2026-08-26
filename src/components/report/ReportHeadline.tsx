// src/components/report/ReportHeadline.tsx
//
// The headline. Everything a reader takes away in five seconds is decided here,
// so it obeys the scoring invariants literally:
//
//   * BLOCKED  -> the dial reads BLOCKED with the capped figure beside it, and
//                 the confirmed blocking finding sits immediately adjacent;
//   * coverage < 40  -> no figure at all, "Insufficient evidence" instead;
//   * coverage 40-79 -> the figure is shown greyed and captioned provisional;
//   * no score at all -> "Not scored", never a zero.

import * as React from "react";
import { Clock, Globe, OctagonAlert } from "lucide-react";
import type { ReportResponse } from "@/contracts/api";
import {
  BLOCKED_SCORE_CAP,
  COVERAGE_INSUFFICIENT,
  COVERAGE_PROVISIONAL,
} from "@/contracts/ruleset";
import { HEADLINE_STYLES } from "@/contracts/design";
import {
  Badge,
  Card,
  CardBody,
  CoverageBar,
  DemoDataBadge,
  ScoreRing,
  cn,
} from "@/components/ui";
import { countStates, formatUtc } from "./format";

export interface ReportHeadlineProps {
  report: ReportResponse;
}

export function ReportHeadline({ report }: ReportHeadlineProps) {
  const { job, score, findings } = report;
  const counts = countStates(findings);
  const resolved = counts.PASS + counts.FAIL;
  const applicable = resolved + counts.UNKNOWN;

  const coverage = score?.coverage ?? null;
  const headlineStatus = score?.headlineStatus ?? "INSUFFICIENT_EVIDENCE";
  const style = HEADLINE_STYLES[headlineStatus];

  const blocked = headlineStatus === "BLOCKED";
  const blockingIds = new Set(score?.confirmedBlockers ?? []);
  const blockingFindings = findings.filter((f) => blockingIds.has(f.checkId));

  const provisional =
    coverage !== null &&
    coverage >= COVERAGE_INSUFFICIENT &&
    coverage < COVERAGE_PROVISIONAL;

  return (
    <Card
      className={cn("pf-pillar", blocked && "border-blocker/40")}
      accentClassName={blocked ? "bg-blocker" : undefined}
    >
      <CardBody className="flex flex-col gap-6">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
          <ScoreRing
            score={score === null ? null : score.displayed}
            coverage={coverage}
            headlineStatus={headlineStatus}
            size="md"
            className="shrink-0 self-center sm:self-start"
          />

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold text-ink">
                Launch readiness
              </h1>
              <Badge headlineStatus={headlineStatus} size="md" />
              {job.demo ? <DemoDataBadge size="md" /> : null}
            </div>

            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <Globe size={14} aria-hidden="true" className="text-ink-3" />
              <a
                href={job.requestedUrl}
                rel="nofollow noopener noreferrer"
                target="_blank"
                className="font-mono text-sm break-all text-brand underline-offset-4 hover:underline"
              >
                {job.requestedUrl}
              </a>
            </p>
            {job.finalUrl !== null ? (
              <p className="mt-0.5 font-mono text-xs text-ink-3">
                resolved to {job.finalUrl}
              </p>
            ) : null}

            <p className="mt-1.5 inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-2">
              <Clock size={13} aria-hidden="true" className="text-ink-3" />
              Scanned {formatUtc(job.finishedAt ?? job.createdAt)}
              <span className="text-ink-3">·</span>
              profile <span className="font-mono">{job.profile}</span>
              <span className="text-ink-3">·</span>
              job status <span className="font-mono">{job.status}</span>
            </p>

            <p className="mt-3 text-sm text-ink-2">{style.description}</p>

            {blocked ? (
              <p className="mt-2 text-sm font-medium text-blocker">
                Your headline is capped at {BLOCKED_SCORE_CAP} out of 100 while a
                confirmed blocker is live. The uncapped aggregate was{" "}
                <span className="tabular-nums">{score?.raw ?? 0}</span> — it is
                shown only so you can see the cap, not as your score.
              </p>
            ) : null}

            {provisional ? (
              <p className="mt-2 text-sm text-ink-2">
                This score is <strong>provisional</strong>: at{" "}
                {Math.round(coverage ?? 0)}% coverage there is more we could not
                observe than we would like. Everything unresolved is counted as
                unknown, never as a failure.
              </p>
            ) : null}

            {score === null ? (
              <p className="mt-2 text-sm text-ink-2">
                This scan has no score. That is not a zero — it means scoring
                never completed, so publishing a figure would be a guess.
              </p>
            ) : null}
          </div>
        </div>

        <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
          <CoverageBar
            coverage={coverage}
            resolved={resolved}
            applicable={applicable}
          />
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4 sm:gap-2">
            <div>
              <dt className="text-xs text-ink-3">Passing</dt>
              <dd className="font-semibold tabular-nums text-pass">
                {counts.PASS}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-3">Failing</dt>
              <dd className="font-semibold tabular-nums text-blocker">
                {counts.FAIL}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-3">Unknown</dt>
              <dd className="font-semibold tabular-nums text-unknown">
                {counts.UNKNOWN}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-3">Not applicable</dt>
              <dd className="font-semibold tabular-nums text-ink-3">
                {counts.NOT_APPLICABLE}
              </dd>
            </div>
          </dl>
        </div>

        {blocked ? (
          <div className="rounded-card border border-blocker/35 bg-blocker-soft p-4">
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-blocker">
              <OctagonAlert size={16} aria-hidden="true" />
              {blockingFindings.length === 1
                ? "The blocker capping your score"
                : `The ${blockingFindings.length} blockers capping your score`}
            </h2>
            {blockingFindings.length === 0 ? (
              <p className="mt-2 text-sm text-ink-2">
                The scan recorded confirmed blockers (
                <span className="font-mono">
                  {(score?.confirmedBlockers ?? []).join(", ")}
                </span>
                ) but their findings are not in this report. Nothing has been
                substituted for them.
              </p>
            ) : (
              <ul className="mt-2 flex flex-col gap-2">
                {blockingFindings.map((finding) => (
                  <li key={finding.checkId} className="text-sm">
                    <a
                      href={`#pillar-${finding.pillar}`}
                      className="font-semibold text-blocker underline-offset-4 hover:underline"
                    >
                      {finding.title}
                    </a>
                    <p className="text-ink-2">{finding.summary}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-ink-3">
                      {finding.checkId} · confirmed · evidence attached below
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-ink-2">
              Only a <strong>confirmed</strong> blocker can cap a headline. An
              inferred failure, however severe it looks, never does.
            </p>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
