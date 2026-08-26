// src/components/report/StackCard.tsx
//
// The stack fingerprint carries a pillar weight of zero: it is diagnostic
// context, never a score. It is rendered apart from the eleven scored pillars
// so it cannot be read as one, and its confidence is always on the label.

import * as React from "react";
import { Cpu } from "lucide-react";
import type { ReportFinding, StackFingerprint } from "@/contracts/api";
import { Badge, Card, CardBody, CardHeader, cn } from "@/components/ui";

const CONFIDENCE_TONE: Readonly<
  Record<StackFingerprint["confidence"], "pass" | "info" | "warning" | "unknown">
> = {
  high: "pass",
  medium: "info",
  low: "warning",
  none: "unknown",
};

export interface StackCardProps {
  stack: StackFingerprint;
  findings: readonly ReportFinding[];
}

export function StackCard({ stack, findings }: StackCardProps) {
  const stackFindings = findings.filter((f) => f.pillar === "stack");

  return (
    <section id="stack" className="pf-pillar">
      <Card>
        <CardHeader
          as="h2"
          icon={Cpu}
          title="Stack fingerprint"
          description="Diagnostic only. This pillar carries no score weight and never moves your number — it is here so you can see what we inferred and how confident we are."
        />
        <CardBody className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral" icon={null}>
              Builder: {stack.builder ?? "not identified"}
            </Badge>
            <Badge tone={CONFIDENCE_TONE[stack.confidence]} icon={null}>
              Confidence: {stack.confidence}
            </Badge>
            <Badge tone="neutral" icon={null}>
              Host: {stack.host}
            </Badge>
          </div>

          {stack.signals.length === 0 ? (
            <p className="text-sm text-ink-2">
              No fingerprinting signals were observed. We have not guessed a
              builder from the absence of evidence.
            </p>
          ) : (
            <div>
              <h3 className="text-xs font-semibold tracking-wide text-ink-2 uppercase">
                What we saw
              </h3>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {stack.signals.map((signal) => (
                  <li
                    key={signal}
                    className={cn(
                      "rounded-pill border border-line bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-2",
                    )}
                  >
                    {signal}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {stackFindings.length > 0 ? (
            <ul className="flex flex-col gap-1.5 border-t border-line pt-3">
              {stackFindings.map((finding) => (
                <li key={finding.checkId} className="text-sm">
                  <span className="font-medium text-ink">{finding.title}</span>
                  <span className="ml-2 text-ink-2">{finding.summary}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </CardBody>
      </Card>
    </section>
  );
}
