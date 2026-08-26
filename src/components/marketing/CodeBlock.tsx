// src/components/marketing/CodeBlock.tsx — owned by A8.
// Server component wrapper around the shared CopyButton primitive.

import { CopyButton } from "@/components/ui";

export interface CodeBlockProps {
  /** Shown above the block, e.g. "Request" or "202 Accepted". */
  readonly label?: string;
  readonly code: string;
  /** Announced to screen readers as the copy target. */
  readonly copyLabel?: string;
}

export function CodeBlock({ label, code, copyLabel = "Copy" }: CodeBlockProps) {
  return (
    <figure className="overflow-hidden rounded-card border border-line bg-surface">
      <figcaption className="flex items-center justify-between gap-3 border-b border-line bg-surface-2 px-4 py-2">
        <span className="text-xs font-medium tracking-wide text-ink-2 uppercase">
          {label ?? "Example"}
        </span>
        <CopyButton value={code} label={copyLabel} size="sm" />
      </figcaption>
      <div className="overflow-x-auto" data-scroll-x="">
        <pre className="px-4 py-3.5 font-mono text-xs leading-relaxed text-ink">
          <code>{code}</code>
        </pre>
      </div>
    </figure>
  );
}
