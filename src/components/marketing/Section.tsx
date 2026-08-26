// src/components/marketing/Section.tsx — page rhythm for the marketing group.
// Owned by A8. Server components, no state, no tokens invented.

import * as React from "react";
import { cn } from "@/components/ui";

export interface SectionProps extends React.HTMLAttributes<HTMLElement> {
  /** Renders a tinted band. Use sparingly — two in a row reads as noise. */
  readonly tone?: "surface" | "muted";
  readonly width?: "prose" | "default" | "wide";
}

const WIDTHS = {
  prose: "max-w-3xl",
  default: "max-w-5xl",
  wide: "max-w-6xl",
} as const;

export function Section({
  tone = "surface",
  width = "default",
  className,
  children,
  ...rest
}: SectionProps) {
  return (
    <section
      className={cn(
        "px-4 py-16 sm:px-6 sm:py-20",
        tone === "muted" && "border-y border-line bg-surface-2",
        className,
      )}
      {...rest}
    >
      <div className={cn("mx-auto w-full", WIDTHS[width])}>{children}</div>
    </section>
  );
}

export interface SectionHeadingProps {
  readonly eyebrow?: React.ReactNode;
  readonly title: React.ReactNode;
  readonly lede?: React.ReactNode;
  readonly as?: "h2" | "h3";
  readonly id?: string;
  readonly className?: string;
}

export function SectionHeading({
  eyebrow,
  title,
  lede,
  as: Heading = "h2",
  id,
  className,
}: SectionHeadingProps) {
  return (
    <div className={cn("max-w-2xl", className)}>
      {eyebrow !== undefined ? (
        <p className="text-xs font-medium tracking-wide text-brand uppercase">
          {eyebrow}
        </p>
      ) : null}
      <Heading
        id={id}
        className={cn(
          "text-2xl sm:text-3xl",
          eyebrow !== undefined && "mt-2",
        )}
      >
        {title}
      </Heading>
      {lede !== undefined ? (
        <p className="mt-3 text-lg text-ink-2">{lede}</p>
      ) : null}
    </div>
  );
}

/** The title block at the top of a non-landing page. Renders the page's h1. */
export function PageHeader({
  eyebrow,
  title,
  lede,
}: {
  readonly eyebrow?: React.ReactNode;
  readonly title: React.ReactNode;
  readonly lede?: React.ReactNode;
}) {
  return (
    <div className="border-b border-line bg-surface-2 px-4 py-14 sm:px-6 sm:py-16">
      <div className="mx-auto w-full max-w-5xl">
        {eyebrow !== undefined ? (
          <p className="text-xs font-medium tracking-wide text-brand uppercase">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="mt-2 text-3xl sm:text-4xl">{title}</h1>
        {lede !== undefined ? (
          <p className="mt-4 max-w-2xl text-lg text-ink-2">{lede}</p>
        ) : null}
      </div>
    </div>
  );
}
