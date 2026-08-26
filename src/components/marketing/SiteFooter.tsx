// src/components/marketing/SiteFooter.tsx — the marketing shell's footer.
// Owned by A8. Server component.

import Link from "next/link";
import { PlaneTakeoff } from "lucide-react";
import { DEMO_NOTICE, PRIMARY_NAV } from "./content";

const CURRENT_YEAR = 2026;

export function SiteFooter() {
  return (
    <footer className="mt-20 border-t border-line bg-surface-2">
      <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6">
        <div className="flex flex-col gap-10 md:flex-row md:justify-between">
          <div className="max-w-sm">
            <p className="flex items-center gap-2 text-base font-semibold text-ink">
              <span
                aria-hidden="true"
                className="flex size-7 items-center justify-center rounded-control bg-brand text-surface"
              >
                <PlaneTakeoff size={15} />
              </span>
              Preflight
            </p>
            <p className="mt-3 text-sm text-ink-2">
              The 48-hour launch service for AI-built websites. Evidence for
              every finding, and a plain sentence wherever we could not prove
              something.
            </p>
          </div>

          <nav aria-label="Footer">
            <h2 className="text-xs font-medium tracking-wide text-ink-2 uppercase">
              Preflight
            </h2>
            <ul className="mt-3 flex flex-col gap-2">
              {PRIMARY_NAV.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="text-sm text-ink-2 hover:text-ink"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div className="mt-10 flex flex-col gap-3 border-t border-line pt-6 text-xs text-ink-2 sm:flex-row sm:items-center sm:justify-between">
          <p>&copy; {CURRENT_YEAR} Preflight.</p>
          <p className="max-w-xl sm:text-right">{DEMO_NOTICE}</p>
        </div>
      </div>
    </footer>
  );
}
