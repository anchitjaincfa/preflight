import * as React from "react";
import { Inbox, type LucideIcon } from "lucide-react";
import { cn } from "./cn";

export interface EmptyStateProps {
  icon?: LucideIcon;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** A button or link. Optional — an empty state is allowed to be terminal. */
  action?: React.ReactNode;
  size?: "sm" | "md";
  className?: string;
}

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  size = "md",
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-card border border-dashed border-line bg-surface-2 text-center",
        size === "md" ? "gap-3 px-6 py-12" : "gap-2 px-4 py-8",
        className,
      )}
    >
      <span
        className={cn(
          "flex items-center justify-center rounded-pill bg-surface text-ink-3 shadow-card",
          size === "md" ? "size-12" : "size-9",
        )}
      >
        <Icon size={size === "md" ? 22 : 16} aria-hidden="true" />
      </span>
      <p
        className={cn(
          "font-semibold text-ink",
          size === "md" ? "text-lg" : "text-base",
        )}
      >
        {title}
      </p>
      {description !== undefined ? (
        <p className="max-w-prose text-sm text-ink-2">{description}</p>
      ) : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}
