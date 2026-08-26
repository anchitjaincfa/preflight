"use client";

import * as React from "react";
import { CircleAlert } from "lucide-react";
import { cn } from "./cn";

export interface FieldControlProps {
  /** Put this on the control so the label points at it. */
  readonly id: string;
  /** Wire to aria-describedby so the hint and error are announced. */
  readonly "aria-describedby": string | undefined;
  readonly "aria-invalid": true | undefined;
  readonly invalid: boolean;
  readonly required: boolean;
}

export interface FieldProps {
  label: React.ReactNode;
  /** Supply to control the id yourself; otherwise one is generated. */
  id?: string;
  hint?: React.ReactNode;
  /** A string turns the field red and is announced politely. */
  error?: string | null;
  required?: boolean;
  className?: string;
  /**
   * Either plain children (wire `id`/`aria-describedby` yourself) or a render
   * function that receives them already wired.
   */
  children: React.ReactNode | ((props: FieldControlProps) => React.ReactNode);
}

export function Field({
  label,
  id,
  hint,
  error,
  required = false,
  className,
  children,
}: FieldProps) {
  const generated = React.useId();
  const fieldId = id ?? generated;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const invalid = typeof error === "string" && error.length > 0;

  const describedBy =
    [hint !== undefined ? hintId : null, invalid ? errorId : null]
      .filter((v): v is string => v !== null)
      .join(" ") || undefined;

  const controlProps: FieldControlProps = {
    id: fieldId,
    "aria-describedby": describedBy,
    "aria-invalid": invalid ? true : undefined,
    invalid,
    required,
  };

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label
        htmlFor={fieldId}
        className="flex items-center gap-1 text-sm font-medium text-ink"
      >
        {label}
        {required ? (
          <span className="text-blocker" aria-hidden="true">
            *
          </span>
        ) : null}
        {required ? <span className="sr-only">(required)</span> : null}
      </label>

      {hint !== undefined ? (
        <p id={hintId} className="text-xs text-ink-2">
          {hint}
        </p>
      ) : null}

      {typeof children === "function" ? children(controlProps) : children}

      {invalid ? (
        <p
          id={errorId}
          role="status"
          aria-live="polite"
          className="flex items-start gap-1.5 text-xs font-medium text-blocker"
        >
          <CircleAlert size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
          {error}
        </p>
      ) : null}
    </div>
  );
}
