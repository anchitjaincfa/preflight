import * as React from "react";
import {
  BLOCKED_SCORE_CAP,
  COVERAGE_INSUFFICIENT,
  COVERAGE_PROVISIONAL,
  type HeadlineStatus,
} from "@/contracts/ruleset";
import { HEADLINE_STYLES } from "@/contracts/design";
import { cn } from "./cn";

export type ScoreRingSize = "sm" | "md" | "lg";

export interface ScoreRingProps {
  /** 0-100, or null when nothing could be scored. */
  score: number | null;
  /** 0-100 percentage of applicable checks we could actually resolve. */
  coverage: number | null;
  headlineStatus: HeadlineStatus;
  size?: ScoreRingSize;
  /** Show the status word under the dial. On by default. */
  showStatus?: boolean;
  className?: string;
}

const GEOMETRY: Record<
  ScoreRingSize,
  { px: number; stroke: number; number: string; word: string; caption: string }
> = {
  sm: { px: 96, stroke: 8, number: "text-2xl", word: "text-xs", caption: "text-[10px]" },
  md: { px: 148, stroke: 11, number: "text-4xl", word: "text-sm", caption: "text-xs" },
  lg: { px: 200, stroke: 14, number: "text-4xl", word: "text-base", caption: "text-xs" },
};

const VIEW = 120;
const RADIUS = 52;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

type Mode = "blocked" | "insufficient" | "unscored" | "provisional" | "scored";

function resolveMode(props: ScoreRingProps): Mode {
  if (props.headlineStatus === "BLOCKED") return "blocked";
  if (
    props.headlineStatus === "INSUFFICIENT_EVIDENCE" ||
    (props.coverage !== null && props.coverage < COVERAGE_INSUFFICIENT)
  ) {
    return "insufficient";
  }
  if (props.score === null) return "unscored";
  if (props.coverage !== null && props.coverage < COVERAGE_PROVISIONAL) {
    return "provisional";
  }
  return "scored";
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, value));
}

/**
 * The headline dial.
 *
 * It refuses to lie in three specific ways, because the whole product rests on
 * this one number:
 *  - a CONFIRMED blocker renders as BLOCKED in red at the capped arc, never as
 *    a cheerful number;
 *  - coverage below 40% renders "Insufficient evidence" instead of a figure,
 *    because a number there would be a guess;
 *  - coverage below 80% renders the figure greyed and marked provisional.
 */
export function ScoreRing({
  score,
  coverage,
  headlineStatus,
  size = "md",
  showStatus = true,
  className,
}: ScoreRingProps) {
  const geometry = GEOMETRY[size];
  const style = HEADLINE_STYLES[headlineStatus];
  const mode = resolveMode({ score, coverage, headlineStatus });
  const StatusIcon = style.icon;

  const displayedScore = score === null ? null : Math.round(clamp(score));
  const arcValue =
    mode === "blocked"
      ? Math.min(displayedScore ?? BLOCKED_SCORE_CAP, BLOCKED_SCORE_CAP)
      : mode === "insufficient" || displayedScore === null
        ? 0
        : displayedScore;

  const dashOffset = CIRCUMFERENCE * (1 - clamp(arcValue) / 100);

  const strokeClassName =
    mode === "blocked"
      ? "stroke-blocker"
      : mode === "insufficient" || mode === "unscored"
        ? "stroke-unknown"
        : mode === "provisional"
          ? "stroke-ink-3"
          : style.strokeClassName;

  const coverageText =
    coverage === null ? "coverage unknown" : `${Math.round(coverage)}% coverage`;

  const ariaLabel =
    mode === "blocked"
      ? `Launch readiness: blocked. A confirmed blocker caps the score at ${BLOCKED_SCORE_CAP} out of 100. ${coverageText}.`
      : mode === "insufficient"
        ? `Launch readiness: insufficient evidence. We could not gather enough evidence to publish a score. ${coverageText}.`
        : mode === "unscored"
          ? `Launch readiness: no score. Nothing scoreable was resolved. ${coverageText}.`
          : `Launch readiness score ${displayedScore ?? 0} out of 100. ${style.label}. ${coverageText}${mode === "provisional" ? ", provisional" : ""}.`;

  return (
    <div
      className={cn("inline-flex flex-col items-center gap-2", className)}
      data-pillar=""
    >
      <div
        className="relative"
        style={{ width: geometry.px, height: geometry.px }}
        role="img"
        aria-label={ariaLabel}
      >
        <svg
          viewBox={`0 0 ${VIEW} ${VIEW}`}
          width={geometry.px}
          height={geometry.px}
          aria-hidden="true"
          className="-rotate-90"
        >
          <circle
            cx={VIEW / 2}
            cy={VIEW / 2}
            r={RADIUS}
            fill="none"
            strokeWidth={geometry.stroke}
            strokeLinecap="round"
            className="stroke-surface-3"
            strokeDasharray={
              mode === "insufficient" || mode === "unscored" ? "3 9" : undefined
            }
          />
          {mode !== "insufficient" && mode !== "unscored" ? (
            <circle
              cx={VIEW / 2}
              cy={VIEW / 2}
              r={RADIUS}
              fill="none"
              strokeWidth={geometry.stroke}
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
              className={cn(
                strokeClassName,
                "transition-[stroke-dashoffset] duration-200 ease-out",
              )}
            />
          ) : null}
        </svg>

        <div className="absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
          {mode === "blocked" ? (
            <>
              <span
                className={cn(
                  "leading-none font-bold tracking-tight text-blocker",
                  geometry.number === "text-4xl" ? "text-2xl" : "text-xl",
                )}
              >
                BLOCKED
              </span>
              <span className={cn("mt-1 text-blocker/80", geometry.caption)}>
                capped at {BLOCKED_SCORE_CAP}
              </span>
            </>
          ) : mode === "insufficient" ? (
            <span
              className={cn(
                "leading-tight font-semibold text-balance text-unknown",
                geometry.word,
              )}
            >
              Insufficient evidence
            </span>
          ) : mode === "unscored" ? (
            <span
              className={cn("leading-tight font-semibold text-unknown", geometry.word)}
            >
              No score
            </span>
          ) : (
            <>
              <span
                className={cn(
                  "leading-none font-semibold tabular-nums",
                  geometry.number,
                  mode === "provisional" ? "text-ink-3" : "text-ink",
                )}
              >
                {displayedScore}
              </span>
              <span className={cn("mt-0.5 text-ink-3", geometry.caption)}>
                {mode === "provisional" ? "provisional" : "out of 100"}
              </span>
            </>
          )}
        </div>
      </div>

      {showStatus ? (
        <span
          className={cn(
            "inline-flex items-center gap-1.5 font-semibold",
            geometry.word,
            style.textClassName,
          )}
        >
          <StatusIcon size={15} aria-hidden="true" />
          {style.label}
        </span>
      ) : null}
    </div>
  );
}
