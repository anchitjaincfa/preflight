"use client";

import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "./cn";

export const CONTROL_BASE =
  "w-full rounded-control border bg-surface text-ink placeholder:text-ink-3 " +
  "transition-[border-color,box-shadow] duration-150 ease-out " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-brand " +
  "disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-ink-3";

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size"> {
  invalid?: boolean;
  /** Leading icon, e.g. Globe for a URL field. */
  icon?: LucideIcon;
  /** Monospace, for URLs, hashes and tokens. */
  mono?: boolean;
  inputSize?: "md" | "lg";
  ref?: React.Ref<HTMLInputElement>;
}

export function Input({
  invalid = false,
  icon: Icon,
  mono = false,
  inputSize = "md",
  className,
  ref,
  ...rest
}: InputProps) {
  const field = (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(
        CONTROL_BASE,
        inputSize === "lg" ? "h-12 text-base" : "h-10 text-sm",
        Icon ? "pl-10" : "pl-3",
        "pr-3",
        mono && "font-mono",
        invalid ? "border-blocker" : "border-line hover:border-line-strong",
        className,
      )}
      {...rest}
    />
  );

  if (!Icon) return field;

  return (
    <span className="relative block">
      <Icon
        size={16}
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-3"
      />
      {field}
    </span>
  );
}
