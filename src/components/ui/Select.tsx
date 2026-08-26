"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "./cn";
import { CONTROL_BASE } from "./Input";

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

export interface SelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "children"> {
  options: readonly SelectOption[];
  invalid?: boolean;
  /** Rendered as a disabled first option when the value is empty. */
  placeholder?: string;
  ref?: React.Ref<HTMLSelectElement>;
}

export function Select({
  options,
  invalid = false,
  placeholder,
  className,
  ref,
  ...rest
}: SelectProps) {
  return (
    <span className="relative block">
      <select
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cn(
          CONTROL_BASE,
          "h-10 cursor-pointer appearance-none py-0 pr-9 pl-3 text-sm",
          invalid ? "border-blocker" : "border-line hover:border-line-strong",
          className,
        )}
        {...rest}
      >
        {placeholder !== undefined ? (
          <option value="" disabled>
            {placeholder}
          </option>
        ) : null}
        {options.map((option) => (
          <option
            key={option.value}
            value={option.value}
            disabled={option.disabled === true}
          >
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={16}
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-ink-3"
      />
    </span>
  );
}
