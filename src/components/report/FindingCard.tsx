// src/components/report/FindingCard.tsx
//
// One finding. This is where the product either earns $497 or lies to someone.
//
// Non-negotiables encoded here:
//   * the evidence mode is always on the card, next to the severity and state;
//   * a SAMPLED result says "in the N pages we sampled" and never implies more;
//   * an UNKNOWN result shows the gate — what evidence was missing and why —
//     so the reader can see we declined to guess rather than found nothing;
//   * every FAIL shows its evidence, why it matters, the precheck/apply/verify/
//     rollback plan, a copy-paste builder prompt, and the honest limitation.
//
// Collapsed bodies are `hidden print:block`, not unmounted, so Cmd-P still
// produces the complete document.

"use client";

import * as React from "react";
import { ChevronDown, ChevronRight, Wrench } from "lucide-react";
import type { FixPromptSummary, ReportFinding } from "@/contracts/api";
import {
  CONFIRMATION_STYLES,
  EVIDENCE_MODE_STYLES,
  SEVERITY_STYLES,
  STATE_STYLES,
} from "@/contracts/design";
import {
  Badge,
  CopyButton,
  EvidenceBlock,
  cn,
} from "@/components/ui";
import { formatValue, samplingSentence } from "./format";

const EFFORT_LABELS: Readonly<Record<"XS" | "S" | "M" | "L", string>> = {
  XS: "Minutes",
  S: "Under an hour",
  M: "A few hours",
  L: "A day or more",
};

function StepList({
  title,
  items,
  tone,
}: {
  title: string;
  items: readonly string[];
  tone: "neutral" | "apply" | "rollback";
}) {
  if (items.length === 0) return null;
  return (
    <div>
      <h5
        className={cn(
          "text-xs font-semibold tracking-wide uppercase",
          tone === "apply"
            ? "text-brand-ink"
            : tone === "rollback"
              ? "text-ink-2"
              : "text-ink-2",
        )}
      >
        {title}
      </h5>
      <ol className="mt-1.5 flex list-decimal flex-col gap-1 pl-5 text-sm text-ink-2 marker:text-ink-3">
        {items.map((item, index) => (
          <li key={`${title}-${index}`}>{item}</li>
        ))}
      </ol>
    </div>
  );
}

export interface FindingCardProps {
  finding: ReportFinding;
  prompts: readonly FixPromptSummary[];
  /** Seeded rows must never read as an observation of the reader's site. */
  demo: boolean;
  defaultOpen?: boolean;
}

export function FindingCard({
  finding,
  prompts,
  demo,
  defaultOpen = false,
}: FindingCardProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const bodyId = `finding-${finding.checkId.replace(/[^a-z0-9]+/gi, "-")}`;

  const severityStyle = SEVERITY_STYLES[finding.severity];
  const stateStyle = STATE_STYLES[finding.state];
  const modeStyle = EVIDENCE_MODE_STYLES[finding.evidenceMode];

  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <article
      data-finding=""
      data-check-id={finding.checkId}
      className={cn(
        "pf-finding rounded-card border bg-surface",
        finding.state === "FAIL" && finding.severity === "blocker"
          ? "border-blocker/40"
          : finding.state === "FAIL"
            ? "border-line-strong"
            : "border-line",
      )}
    >
      <div className="flex flex-col gap-2 px-4 py-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge state={finding.state} />
          <Badge severity={finding.severity} />
          <Badge evidenceMode={finding.evidenceMode} />
          {finding.confirmation !== null ? (
            <span
              title={CONFIRMATION_STYLES[finding.confirmation].tooltip}
              className={cn(
                "inline-flex h-5.5 items-center gap-1.5 rounded-pill border px-2 text-xs font-medium whitespace-nowrap",
                CONFIRMATION_STYLES[finding.confirmation].className,
              )}
            >
              {CONFIRMATION_STYLES[finding.confirmation].label}
            </span>
          ) : null}
          <span className="ml-auto font-mono text-[11px] text-ink-3">
            {finding.checkId}
          </span>
        </div>

        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className="text-base font-semibold text-ink">{finding.title}</h4>
            <p className="mt-1 text-sm text-ink-2">{finding.summary}</p>
          </div>
          <button
            type="button"
            data-print="hide"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setOpen((value) => !value)}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-control border border-line px-2.5 py-1.5 text-xs font-medium text-ink-2",
              "transition-colors duration-150 ease-out hover:bg-surface-2 hover:text-ink",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-brand",
            )}
          >
            <Chevron size={14} aria-hidden="true" />
            {open ? "Hide detail" : "Show detail"}
          </button>
        </div>

        {/* Always visible, collapsed or not: the qualifications that stop a
            reader over-reading the result. */}
        {finding.sampling !== null ? (
          <p className="rounded-control border border-info/25 bg-info-soft px-3 py-2 text-xs text-info">
            {samplingSentence(finding.sampling)}{" "}
            {finding.sampling.note.length > 0 ? finding.sampling.note : null}
          </p>
        ) : null}

        {finding.state === "UNKNOWN" && finding.gate !== null ? (
          <div className="rounded-control border border-unknown/30 bg-unknown-soft px-3 py-2 text-xs text-ink-2">
            <p className="font-semibold text-unknown">
              We could not judge this, so we did not guess.
            </p>
            <p className="mt-1">{finding.gate.reason}</p>
            {finding.gate.unmet.length > 0 ? (
              <ul className="mt-1.5 flex list-disc flex-col gap-0.5 pl-4 font-mono text-[11px] marker:text-ink-3">
                {finding.gate.unmet.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
            <p className="mt-1.5">
              This lowers your evidence coverage. It never lowers your score.
            </p>
          </div>
        ) : null}

        {finding.state === "NOT_APPLICABLE" &&
        finding.notApplicableReason !== null ? (
          <p className="rounded-control border border-na/30 bg-na-soft px-3 py-2 text-xs text-ink-2">
            Not applicable: {finding.notApplicableReason} Excluded from both the
            score and the coverage denominator.
          </p>
        ) : null}
      </div>

      <div
        id={bodyId}
        className={cn(
          "border-t border-line px-4 py-4",
          open ? "block" : "hidden print:block",
        )}
      >
        <div className="flex flex-col gap-5">
          {/* Evidence ---------------------------------------------------- */}
          <section>
            <h5 className="text-xs font-semibold tracking-wide text-ink-2 uppercase">
              Evidence — what we actually observed
            </h5>
            {finding.evidence.length === 0 ? (
              <p className="mt-1.5 text-sm text-ink-2">
                No excerpt is attached to this result.{" "}
                {finding.state === "PASS"
                  ? "The check passed on a condition with nothing to quote."
                  : "That is itself the finding: there was nothing to observe."}
              </p>
            ) : (
              <div className="mt-2 flex flex-col gap-3">
                {finding.evidence.map((item, index) => (
                  <div key={`${finding.checkId}-ev-${index}`}>
                    <EvidenceBlock
                      label={item.label}
                      locator={item.locator}
                      content={
                        item.excerpt !== null && item.excerpt.length > 0
                          ? item.excerpt
                          : formatValue(item.observed)
                      }
                    />
                    <p className="mt-1 font-mono text-[11px] text-ink-3">
                      expected: {formatValue(item.expected)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Why it matters ---------------------------------------------- */}
          <section>
            <h5 className="text-xs font-semibold tracking-wide text-ink-2 uppercase">
              Why it matters
            </h5>
            <p className="mt-1.5 text-sm text-ink-2">{finding.whyItMatters}</p>
          </section>

          {/* The fix ------------------------------------------------------ */}
          {finding.fix !== null ? (
            <section className="rounded-card border border-line bg-surface-2 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h5 className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-ink uppercase">
                  <Wrench size={13} aria-hidden="true" />
                  The fix
                </h5>
                <Badge tone="brand" icon={null}>
                  {EFFORT_LABELS[finding.fix.effort]} ({finding.fix.effort})
                </Badge>
              </div>
              <p className="mt-2 text-sm text-ink">{finding.fix.summary}</p>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <StepList
                  title="Precheck"
                  items={finding.fix.precheck}
                  tone="neutral"
                />
                <StepList title="Apply" items={finding.fix.apply} tone="apply" />
                <StepList
                  title="Verify"
                  items={finding.fix.verify}
                  tone="neutral"
                />
                <StepList
                  title="Rollback"
                  items={finding.fix.rollback}
                  tone="rollback"
                />
              </div>
              {finding.fix.artifactKinds.length > 0 ? (
                <p className="mt-3 text-xs text-ink-2">
                  Files for this fix are in the fix kit:{" "}
                  <span className="font-mono">
                    {finding.fix.artifactKinds.join(", ")}
                  </span>
                  .
                </p>
              ) : null}
            </section>
          ) : null}

          {/* Builder prompt ----------------------------------------------- */}
          {prompts.length > 0 ? (
            <section>
              <h5 className="text-xs font-semibold tracking-wide text-ink-2 uppercase">
                Paste this into your builder
              </h5>
              <div className="mt-2 flex flex-col gap-3">
                {prompts.map((prompt) => (
                  <div
                    key={`${prompt.checkId}-${prompt.builder}`}
                    className="overflow-hidden rounded-card border border-brand/25 bg-brand-soft"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand/20 px-3 py-2">
                      <span className="text-xs font-semibold text-brand-ink">
                        Prompt for{" "}
                        <span className="capitalize">{prompt.builder}</span>
                      </span>
                      <CopyButton value={prompt.prompt} label="Copy prompt" />
                    </div>
                    <pre className="overflow-auto px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink">
                      <code>{prompt.prompt}</code>
                    </pre>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {/* The honest limitation ---------------------------------------- */}
          <section className="rounded-control border border-dashed border-line bg-surface-2 px-3 py-2.5">
            <h5 className="text-xs font-semibold tracking-wide text-ink-2 uppercase">
              What this result does not prove
            </h5>
            <p className="mt-1 text-xs text-ink-2">{modeStyle.tooltip}</p>
            <p className="mt-1 text-xs text-ink-3">
              {stateStyle.description} {severityStyle.description}
            </p>
            {demo || finding.evidenceMode === "DEMO_DATA" ? (
              <p className="mt-1 text-xs font-semibold text-critical">
                This row is seeded demo data. Nothing in it was observed on a
                real site.
              </p>
            ) : null}
          </section>
        </div>
      </div>
    </article>
  );
}
