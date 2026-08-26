import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "./cn";

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** "flat" drops the shadow — for cards nested inside another card. */
  tone?: "raised" | "flat" | "muted";
  /** Adds a coloured left rail, e.g. SEVERITY_STYLES[s].strokeClassName. */
  accentClassName?: string;
}

export function Card({
  tone = "raised",
  accentClassName,
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-card border border-line",
        tone === "raised" && "bg-surface shadow-card",
        tone === "flat" && "bg-surface",
        tone === "muted" && "bg-surface-2",
        className,
      )}
      {...rest}
    >
      {accentClassName ? (
        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-y-0 left-0 w-1 border-l-4",
            accentClassName,
          )}
        />
      ) : null}
      {children}
    </div>
  );
}

export interface CardHeaderProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  title?: React.ReactNode;
  description?: React.ReactNode;
  icon?: LucideIcon;
  /** Buttons, badges or links pinned to the right of the header. */
  actions?: React.ReactNode;
  /** Heading level for the title. Defaults to an h3. */
  /** A focused page (badge, compare, scan) may use a card header as its h1. */
  as?: "h1" | "h2" | "h3" | "h4";
}

export function CardHeader({
  title,
  description,
  icon: Icon,
  actions,
  as: Heading = "h3",
  className,
  children,
  ...rest
}: CardHeaderProps) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4 sm:px-6",
        className,
      )}
      {...rest}
    >
      {title !== undefined || description !== undefined || Icon ? (
        <div className="flex min-w-0 items-start gap-3">
          {Icon ? (
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-control bg-surface-3 text-ink-2">
              <Icon size={16} aria-hidden="true" />
            </span>
          ) : null}
          <div className="min-w-0">
            {title !== undefined ? (
              <Heading className="truncate text-lg font-semibold text-ink">
                {title}
              </Heading>
            ) : null}
            {description !== undefined ? (
              <p className="mt-0.5 text-sm text-ink-2">{description}</p>
            ) : null}
          </div>
        </div>
      ) : null}
      {children}
      {actions ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

export interface CardBodyProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Remove the default padding, e.g. when the body holds a full-bleed table. */
  flush?: boolean;
}

export function CardBody({ flush = false, className, children, ...rest }: CardBodyProps) {
  return (
    <div className={cn(!flush && "px-5 py-5 sm:px-6", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardFooter({
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-2 px-5 py-3.5 sm:px-6",
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}
