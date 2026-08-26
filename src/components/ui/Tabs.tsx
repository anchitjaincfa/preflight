"use client";

import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "./cn";

export interface TabItem {
  readonly id: string;
  readonly label: React.ReactNode;
  readonly icon?: LucideIcon;
  /** Rendered as a tabular count pill, e.g. how many findings are in the tab. */
  readonly count?: number;
  readonly disabled?: boolean;
}

export interface TabsProps {
  items: readonly TabItem[];
  /** Controlled value. Omit and use `defaultValue` for uncontrolled. */
  value?: string;
  defaultValue?: string;
  onValueChange?: (id: string) => void;
  /** Required: a tablist must be named. */
  ariaLabel: string;
  /** Shared prefix so tabs and panels can find each other. */
  idPrefix?: string;
  className?: string;
}

/** Panel ids are derived, so `TabPanel` below matches without extra wiring. */
export function tabPanelId(idPrefix: string, id: string): string {
  return `${idPrefix}-panel-${id}`;
}
export function tabId(idPrefix: string, id: string): string {
  return `${idPrefix}-tab-${id}`;
}

export function Tabs({
  items,
  value,
  defaultValue,
  onValueChange,
  ariaLabel,
  idPrefix,
  className,
}: TabsProps) {
  const generated = React.useId();
  const prefix = idPrefix ?? generated;
  const first = items[0];
  const [internal, setInternal] = React.useState<string>(
    defaultValue ?? first?.id ?? "",
  );
  const active = value ?? internal;
  const refs = React.useRef<Record<string, HTMLButtonElement | null>>({});

  const select = React.useCallback(
    (id: string) => {
      if (value === undefined) setInternal(id);
      onValueChange?.(id);
    },
    [value, onValueChange],
  );

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const enabled = items.filter((item) => item.disabled !== true);
    if (enabled.length === 0) return;
    const current = enabled.findIndex((item) => item.id === active);
    let next = -1;

    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = (current + 1 + enabled.length) % enabled.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = (current - 1 + enabled.length) % enabled.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = enabled.length - 1;
    } else {
      return;
    }

    const target = enabled[next];
    if (!target) return;
    event.preventDefault();
    select(target.id);
    refs.current[target.id]?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      data-scroll-x=""
      className={cn(
        "flex max-w-full items-center gap-1 overflow-x-auto rounded-control border border-line bg-surface-2 p-1",
        className,
      )}
    >
      {items.map((item) => {
        const selected = item.id === active;
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            ref={(node) => {
              refs.current[item.id] = node;
            }}
            type="button"
            role="tab"
            id={tabId(prefix, item.id)}
            aria-selected={selected}
            aria-controls={tabPanelId(prefix, item.id)}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled === true}
            onClick={() => select(item.id)}
            className={cn(
              "inline-flex shrink-0 items-center gap-2 rounded-control px-3 py-1.5 text-sm font-medium whitespace-nowrap",
              "transition-colors duration-150 ease-out",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-brand",
              "disabled:pointer-events-none disabled:opacity-50",
              selected
                ? "bg-surface text-ink shadow-card"
                : "text-ink-2 hover:text-ink",
            )}
          >
            {Icon ? <Icon size={14} aria-hidden="true" /> : null}
            {item.label}
            {item.count !== undefined ? (
              <span
                className={cn(
                  "rounded-pill px-1.5 py-0.5 text-xs tabular-nums",
                  selected ? "bg-surface-3 text-ink-2" : "bg-surface text-ink-3",
                )}
              >
                {item.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export interface TabPanelProps {
  /** Must match the TabItem id and the Tabs idPrefix. */
  id: string;
  idPrefix: string;
  active: string;
  children: React.ReactNode;
  className?: string;
}

/**
 * Hidden panels stay in the DOM so the print stylesheet can reveal every tab
 * in the PDF — a printed report must not lose four fifths of its content.
 */
export function TabPanel({
  id,
  idPrefix,
  active,
  children,
  className,
}: TabPanelProps) {
  const selected = id === active;
  return (
    <div
      role="tabpanel"
      id={tabPanelId(idPrefix, id)}
      aria-labelledby={tabId(idPrefix, id)}
      hidden={!selected}
      tabIndex={selected ? 0 : -1}
      className={cn(
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-brand",
        className,
      )}
    >
      {children}
    </div>
  );
}
