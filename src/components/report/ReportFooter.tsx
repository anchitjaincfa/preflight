// src/components/report/ReportFooter.tsx
//
// What makes the report defensible: the exact ruleset, evidence schema, scanner
// build and step timings this document was produced by. Two reports only
// compare when these match, so they are printed rather than hidden.

import * as React from "react";
import type { ReportResponse } from "@/contracts/api";
import { Card, CardBody, CardHeader, cn } from "@/components/ui";
import type { ReportStep } from "./report-data";
import { formatDurationMs, formatUtc, shortHash } from "./format";

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-line py-1.5 last:border-b-0">
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className="font-mono text-xs break-all text-ink">{value}</dd>
    </div>
  );
}

export interface ReportFooterProps {
  report: ReportResponse;
  steps: readonly ReportStep[];
  scanDurationMs: number | null;
  checkDurationMs: number;
}

export function ReportFooter({
  report,
  steps,
  scanDurationMs,
  checkDurationMs,
}: ReportFooterProps) {
  const capabilities = Object.entries(report.capabilities);

  return (
    <section id="provenance" data-print-break="page" className="flex flex-col gap-4">
      <Card>
        <CardHeader
          title="How this report was produced"
          description="Every figure above is a function of these inputs. Change the ruleset and the same site can score differently — which is why the hash is printed here."
        />
        <CardBody className="grid gap-6 md:grid-cols-2">
          <dl>
            <Row label="Ruleset" value={report.ruleset.id} />
            <Row label="Ruleset version" value={report.ruleset.semver} />
            <Row
              label="Ruleset hash"
              value={
                <span title={report.ruleset.hash}>
                  {shortHash(report.ruleset.hash, 20)}
                </span>
              }
            />
            <Row label="Evidence schema" value={report.ruleset.evidenceSchema} />
            <Row label="Scanner build" value={shortHash(report.ruleset.scannerBuildSha, 12)} />
            <Row label="Evaluation profile" value={report.job.profile} />
          </dl>
          <dl>
            <Row label="Job id" value={report.job.id} />
            <Row label="Host" value={report.job.host} />
            <Row label="Created" value={formatUtc(report.job.createdAt)} />
            <Row label="Finished" value={formatUtc(report.job.finishedAt)} />
            <Row label="Scan wall time" value={formatDurationMs(scanDurationMs)} />
            <Row label="Check evaluation time" value={formatDurationMs(checkDurationMs)} />
          </dl>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Step timings"
          description="What the scanner did, in order, and how long each step took."
        />
        <CardBody>
          {steps.length === 0 ? (
            <p className="text-sm text-ink-2">
              No step records were persisted for this scan.
            </p>
          ) : (
            <ol className="flex flex-col">
              {steps.map((step) => (
                <li
                  key={step.key}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-line py-1.5 last:border-b-0"
                >
                  <span className="text-sm text-ink">{step.title}</span>
                  <span className="flex items-center gap-3 font-mono text-xs text-ink-2">
                    <span
                      className={cn(
                        step.status === "failed"
                          ? "text-critical"
                          : step.status === "succeeded"
                            ? "text-pass"
                            : "text-ink-3",
                      )}
                    >
                      {step.status}
                      {step.errorClass === null ? "" : ` (${step.errorClass})`}
                    </span>
                    <span className="tabular-nums">
                      {formatDurationMs(step.durationMs)}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </CardBody>
      </Card>

      {capabilities.length > 0 ? (
        <Card>
          <CardHeader
            title="Evidence we could not gather"
            description="Each of these lowered your coverage figure. None of them lowered your score, and none of them was turned into a finding."
          />
          <CardBody>
            <dl>
              {capabilities.map(([capability, reason]) => (
                <Row key={capability} label={capability} value={reason} />
              ))}
            </dl>
          </CardBody>
        </Card>
      ) : null}

      <p className="text-xs text-ink-3">
        Preflight reports what it observed and nothing else. A public Supabase or
        Firebase browser key is an identifier, not a leaked secret. A missing CSP
        is not an exploitable XSS. One request cannot establish uptime, and one
        region cannot establish your users&rsquo; TTFB. Where we could not prove
        something, this document says so.
      </p>
    </section>
  );
}
