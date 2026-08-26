// src/components/marketing/FaqList.tsx — native disclosure list.
// Owned by A8. Server component: <details> needs no JavaScript, so the answers
// are in the HTML for a crawler and an answer engine as well as for a reader.

import { ChevronDown } from "lucide-react";
import type { FaqEntry } from "./content";

export interface FaqListProps {
  readonly entries: readonly FaqEntry[];
  /** Opens the first entry, so the pattern is obvious at a glance. */
  readonly openFirst?: boolean;
  /**
   * Heading level for each question. Questions are real headings so a screen
   * reader can jump between them and an extractor can see the Q/A structure.
   * Pass the level that follows the nearest preceding heading.
   */
  readonly headingLevel?: "h2" | "h3";
}

export function FaqList({
  entries,
  openFirst = false,
  headingLevel: Heading = "h3",
}: FaqListProps) {
  return (
    <ul className="flex flex-col gap-3">
      {entries.map((entry, index) => (
        <li key={entry.id}>
          <details
            id={entry.id}
            open={openFirst && index === 0}
            className="group rounded-card border border-line bg-surface shadow-card"
          >
            <summary className="flex cursor-pointer list-none items-start justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
              <Heading className="min-w-0 text-base font-medium text-ink">
                {entry.question}
              </Heading>
              <ChevronDown
                size={18}
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-ink-3 transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
              />
            </summary>
            <div className="border-t border-line px-5 py-4">
              <p className="text-sm text-ink-2">{entry.answer}</p>
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}
