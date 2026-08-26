"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChartColumn,
  ClipboardList,
  Gauge,
  KeyRound,
  LayoutDashboard,
  Radar,
  Settings,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/components/ui";

interface NavItem {
  readonly href: string;
  readonly label: string;
  readonly icon: LucideIcon;
}

const ITEMS: readonly NavItem[] = [
  { href: "/console", label: "Overview", icon: LayoutDashboard },
  { href: "/console/orders", label: "Orders", icon: ClipboardList },
  { href: "/console/leads", label: "Lead Radar", icon: Radar },
  { href: "/console/monitors", label: "Monitors", icon: Gauge },
  { href: "/console/revenue", label: "Revenue", icon: ChartColumn },
  { href: "/console/settings", label: "White label", icon: Settings },
  { href: "/console/api-keys", label: "API keys", icon: KeyRound },
];

export function ConsoleNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Operator console" className="border-b border-line bg-surface-2">
      <ul className="mx-auto flex max-w-content flex-wrap items-center gap-1 px-4 py-2">
        {ITEMS.map((item) => {
          const active =
            item.href === "/console"
              ? pathname === "/console"
              : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex h-9 items-center gap-2 rounded-control px-3 text-sm font-medium transition-colors",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand focus-visible:outline-solid",
                  active
                    ? "bg-brand-soft text-brand-ink"
                    : "text-ink-2 hover:bg-surface-3 hover:text-ink",
                )}
              >
                <Icon size={15} aria-hidden="true" />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
