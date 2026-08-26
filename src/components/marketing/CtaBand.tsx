// src/components/marketing/CtaBand.tsx — the closing call to action.
// Owned by A8. Every link here resolves to a real route.

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ScanForm } from "./ScanForm";

export interface CtaBandProps {
  readonly title?: string;
  readonly lede?: string;
  /** Anchor id, so a header link can jump straight at the field. */
  readonly id?: string;
}

export function CtaBand({
  title = "See where your site actually stands",
  lede = "Paste the URL. The scan is free, it runs in about a minute, and you see every step as it happens.",
  id,
}: CtaBandProps) {
  return (
    <section
      id={id}
      className="border-y border-line bg-surface-2 px-4 py-16 sm:px-6 sm:py-20"
    >
      <div className="mx-auto w-full max-w-3xl">
        <h2 className="text-2xl sm:text-3xl">{title}</h2>
        <p className="mt-3 text-lg text-ink-2">{lede}</p>
        <div className="mt-6">
          <ScanForm />
        </div>
        <p className="mt-6 text-sm text-ink-2">
          Would rather read first?{" "}
          <Link
            href="/how-it-works"
            className="inline-flex items-center gap-1 font-medium text-brand underline"
          >
            How it works
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </p>
      </div>
    </section>
  );
}
