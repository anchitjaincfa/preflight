"use client";

import * as React from "react";
import { cn } from "./cn";
import { CONTROL_BASE } from "./Input";

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
  mono?: boolean;
  ref?: React.Ref<HTMLTextAreaElement>;
}

export function Textarea({
  invalid = false,
  mono = false,
  className,
  rows,
  ref,
  ...rest
}: TextareaProps) {
  return (
    <textarea
      ref={ref}
      rows={rows ?? 4}
      aria-invalid={invalid || undefined}
      className={cn(
        CONTROL_BASE,
        "min-h-24 resize-y px-3 py-2.5 text-sm leading-relaxed",
        mono && "font-mono",
        invalid ? "border-blocker" : "border-line hover:border-line-strong",
        className,
      )}
      {...rest}
    />
  );
}
