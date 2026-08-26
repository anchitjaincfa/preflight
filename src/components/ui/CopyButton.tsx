"use client";

import * as React from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "./cn";

export interface CopyButtonProps {
  /** The exact text placed on the clipboard. */
  value: string;
  /** Button label. Hidden when `iconOnly`. */
  label?: string;
  copiedLabel?: string;
  iconOnly?: boolean;
  size?: "sm" | "md";
  className?: string;
  onCopied?: () => void;
}

async function writeToClipboard(value: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Clipboard API can be blocked by permissions or a non-secure origin.
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({
  value,
  label = "Copy",
  copiedLabel = "Copied",
  iconOnly = false,
  size = "sm",
  className,
  onCopied,
}: CopyButtonProps) {
  const [state, setState] = React.useState<"idle" | "copied" | "failed">("idle");
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);

  async function handleClick() {
    const ok = await writeToClipboard(value);
    setState(ok ? "copied" : "failed");
    if (ok) onCopied?.();
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  }

  const text =
    state === "copied" ? copiedLabel : state === "failed" ? "Press Ctrl+C" : label;
  const Icon = state === "copied" ? Check : Copy;
  const iconSize = size === "md" ? 15 : 13;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          void handleClick();
        }}
        aria-label={iconOnly ? `${label}: ${value}` : undefined}
        data-print="hide"
        className={cn(
          "inline-flex items-center gap-1.5 rounded-control border font-medium",
          "transition-colors duration-150 ease-out",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-brand",
          size === "md" ? "h-9 px-3 text-sm" : "h-7 px-2.5 text-xs",
          iconOnly && (size === "md" ? "w-9 justify-center px-0" : "w-7 justify-center px-0"),
          state === "copied"
            ? "border-pass/30 bg-pass-soft text-pass"
            : "border-line bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink",
          className,
        )}
      >
        <Icon size={iconSize} aria-hidden="true" />
        {iconOnly ? null : text}
      </button>
      <span aria-live="polite" className="sr-only">
        {state === "copied" ? copiedLabel : state === "failed" ? "Copy failed" : ""}
      </span>
    </>
  );
}
