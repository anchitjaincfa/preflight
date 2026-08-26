"use client";

import * as React from "react";
import { LoaderCircle, type LucideIcon } from "lucide-react";
import { cn } from "./cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Disables the button, swaps the leading icon for a spinner, sets aria-busy. */
  loading?: boolean;
  /** Announced while loading. Defaults to the button's own label. */
  loadingLabel?: string;
  icon?: LucideIcon;
  iconRight?: LucideIcon;
  fullWidth?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-brand text-surface border-brand shadow-card hover:bg-brand-ink hover:border-brand-ink active:translate-y-px",
  secondary:
    "bg-surface text-ink border-line shadow-card hover:bg-surface-2 hover:border-line-strong active:translate-y-px",
  ghost:
    "bg-transparent text-ink-2 border-transparent hover:bg-surface-2 hover:text-ink",
  danger:
    "bg-blocker text-surface border-blocker shadow-card hover:brightness-110 active:translate-y-px",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 px-3 text-sm",
  md: "h-10 gap-2 px-4 text-sm",
  lg: "h-12 gap-2 px-6 text-base",
};

const ICON_SIZES: Record<ButtonSize, number> = { sm: 14, md: 16, lg: 18 };

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  loadingLabel,
  icon: Icon,
  iconRight: IconRight,
  fullWidth = false,
  className,
  children,
  disabled,
  type,
  ref,
  "aria-label": ariaLabel,
  ...rest
}: ButtonProps) {
  const iconSize = ICON_SIZES[size];
  const isDisabled = disabled === true || loading;

  return (
    <button
      ref={ref}
      type={type ?? "button"}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex select-none items-center justify-center rounded-control border font-medium",
        "transition-[background-color,border-color,color,transform,box-shadow] duration-150 ease-out",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-brand",
        "disabled:pointer-events-none disabled:opacity-55",
        VARIANTS[variant],
        SIZES[size],
        fullWidth && "w-full",
        className,
      )}
      {...rest}
      aria-label={loading && loadingLabel !== undefined ? loadingLabel : ariaLabel}
    >
      {loading ? (
        <LoaderCircle
          size={iconSize}
          className="animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      ) : Icon ? (
        <Icon size={iconSize} aria-hidden="true" />
      ) : null}
      {children}
      {IconRight && !loading ? (
        <IconRight size={iconSize} aria-hidden="true" />
      ) : null}
    </button>
  );
}
