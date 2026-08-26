"use client";

// src/components/marketing/SiteHeader.tsx — the marketing shell's banner.
// Owned by A8. The root layout renders no chrome, so this is the site's only
// <header>/<nav>.

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, PlaneTakeoff, X } from "lucide-react";
import { PRIMARY_NAV } from "./content";

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SiteHeader() {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = React.useState(false);

  // Close the panel on navigation, so a tap on a link never leaves it hanging.
  React.useEffect(() => {
    setOpen(false);
  }, [pathname]);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-surface/90 backdrop-blur">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2 rounded-control text-base font-semibold text-ink"
          aria-label="Preflight, home"
        >
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-control bg-brand text-surface"
          >
            <PlaneTakeoff size={17} />
          </span>
          Preflight
        </Link>

        <nav aria-label="Main" className="hidden md:block">
          <ul className="flex items-center gap-1">
            {PRIMARY_NAV.map((link) => {
              const active = isActive(pathname, link.href);
              return (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    aria-current={active ? "page" : undefined}
                    className={
                      active
                        ? "inline-flex h-9 items-center rounded-control bg-surface-3 px-3 text-sm font-medium text-ink"
                        : "inline-flex h-9 items-center rounded-control px-3 text-sm font-medium text-ink-2 hover:bg-surface-2 hover:text-ink"
                    }
                  >
                    {link.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/#scan"
            className="hidden h-9 items-center rounded-control border border-brand bg-brand px-4 text-sm font-medium text-surface shadow-card hover:border-brand-ink hover:bg-brand-ink md:inline-flex"
          >
            Scan my site
          </Link>

          <button
            type="button"
            className="inline-flex size-10 items-center justify-center rounded-control border border-line text-ink-2 hover:bg-surface-2 hover:text-ink md:hidden"
            aria-expanded={open}
            aria-controls="site-menu"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((previous) => !previous)}
          >
            {open ? (
              <X size={18} aria-hidden="true" />
            ) : (
              <Menu size={18} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      <nav
        id="site-menu"
        aria-label="Main, mobile"
        hidden={!open}
        className="border-t border-line bg-surface md:hidden"
      >
        <ul className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-4 py-3 sm:px-6">
          {PRIMARY_NAV.map((link) => {
            const active = isActive(pathname, link.href);
            return (
              <li key={link.href}>
                <Link
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={
                    active
                      ? "block rounded-control bg-surface-3 px-3 py-2.5 text-sm font-medium text-ink"
                      : "block rounded-control px-3 py-2.5 text-sm font-medium text-ink-2 hover:bg-surface-2 hover:text-ink"
                  }
                >
                  {link.label}
                </Link>
              </li>
            );
          })}
          <li className="pt-1">
            <Link
              href="/#scan"
              className="flex h-11 items-center justify-center rounded-control border border-brand bg-brand px-4 text-sm font-medium text-surface"
            >
              Scan my site
            </Link>
          </li>
        </ul>
      </nav>
    </header>
  );
}
