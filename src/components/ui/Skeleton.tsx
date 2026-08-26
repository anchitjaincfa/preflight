import * as React from "react";
import { cn } from "./cn";

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Tailwind size classes, e.g. "h-4 w-32". */
  className?: string;
  shape?: "block" | "pill" | "circle";
}

/**
 * A loading placeholder. Hidden from assistive tech — announce loading state
 * with the surrounding container's aria-busy, not with a hundred shimmer divs.
 */
export function Skeleton({
  shape = "block",
  className,
  ...rest
}: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      data-print="hide"
      className={cn(
        "animate-pulse bg-surface-3 motion-reduce:animate-none",
        shape === "block" && "rounded-control",
        shape === "pill" && "rounded-pill",
        shape === "circle" && "rounded-pill aspect-square",
        className,
      )}
      {...rest}
    />
  );
}

export interface SkeletonTextProps {
  /** Number of lines. The last line is rendered short, like real text. */
  lines?: number;
  className?: string;
}

export function SkeletonText({ lines = 3, className }: SkeletonTextProps) {
  const rows = Array.from({ length: Math.max(1, lines) }, (_, i) => i);
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {rows.map((i) => (
        <Skeleton
          key={i}
          className={cn("h-3.5", i === rows.length - 1 ? "w-2/5" : "w-full")}
        />
      ))}
    </div>
  );
}
