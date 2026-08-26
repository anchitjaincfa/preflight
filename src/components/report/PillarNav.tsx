// src/components/report/PillarNav.tsx
//
// The sticky pillar rail. Purely navigational, so it is removed from the
// printout; the printed document uses page breaks per pillar instead.

"use client";

import * as React from "react";
import type { Pillar } from "@/contracts/scanner";
import { PILLAR_ICONS } from "@/contracts/design";
import { cn } from "@/components/ui";

export interface PillarNavItem {
  readonly id: string;
  readonly label: string;
  readonly pillar: Pillar | null;
  readonly failures: number;
}

export interface PillarNavProps {
  items: readonly PillarNavItem[];
}

export function PillarNav({ items }: PillarNavProps) {
  const [active, setActive] = React.useState<string | null>(
    items[0]?.id ?? null,
  );

  React.useEffect(() => {
    const elements = items
      .map((item) => document.getElementById(item.id))
      .filter((node): node is HTMLElement => node !== null);
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const first = visible[0];
        if (first !== undefined) setActive(first.target.id);
      },
      { rootMargin: "-80px 0px -70% 0px", threshold: 0 },
    );

    for (const element of elements) observer.observe(element);
    return () => observer.disconnect();
  }, [items]);

  return (
    <nav
      aria-label="Report sections"
      data-print="hide"
      className="sticky top-6 hidden max-h-[calc(100dvh-3rem)] overflow-y-auto min-[900px]:block"
    >
      <p className="px-2 pb-2 text-xs font-semibold tracking-wide text-ink-3 uppercase">
        In this report
      </p>
      <ul className="flex flex-col gap-0.5">
        {items.map((item) => {
          const Icon = item.pillar === null ? null : PILLAR_ICONS[item.pillar];
          const selected = item.id === active;
          return (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                aria-current={selected ? "true" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-control px-2 py-1.5 text-sm",
                  "transition-colors duration-150 ease-out",
                  selected
                    ? "bg-brand-soft font-medium text-brand-ink"
                    : "text-ink-2 hover:bg-surface-2 hover:text-ink",
                )}
              >
                {Icon !== null ? (
                  <Icon size={14} aria-hidden="true" className="shrink-0" />
                ) : (
                  <span className="w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.failures > 0 ? (
                  <span className="shrink-0 rounded-pill bg-blocker-soft px-1.5 text-[11px] tabular-nums text-blocker">
                    {item.failures}
                  </span>
                ) : null}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
