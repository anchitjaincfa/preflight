import * as React from "react";
import { Scissors } from "lucide-react";
import { cn } from "./cn";
import { CopyButton } from "./CopyButton";

/**
 * Format an ISO-8601 instant deterministically in UTC.
 *
 * Deliberately not toLocaleString: the server and the browser would disagree
 * about the timezone and React would blow up on hydration. Evidence timestamps
 * are a factual record, so UTC is the honest rendering anyway.
 */
export function formatObservedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const stamp = date.toISOString();
  return `${stamp.slice(0, 10)} ${stamp.slice(11, 16)} UTC`;
}

export interface EvidenceBlockProps {
  /** What this excerpt is, e.g. "Response headers" or "<head> of /pricing". */
  label?: React.ReactNode;
  /** The excerpt exactly as observed. Never reformat it. */
  content: string;
  /** True when the source was cut short — always surfaced to the reader. */
  truncated?: boolean;
  /** ISO-8601. Rendered as "observed at <timestamp>". */
  observedAt?: string | null;
  /** CSS selector, header name or URL the excerpt came from. */
  locator?: string | null;
  /** Byte cap the collector applied, shown in the truncation marker. */
  truncatedAtBytes?: number;
  showCopy?: boolean;
  /** Caps the height with a scroll; print always shows the whole thing. */
  maxHeightClassName?: string;
  className?: string;
}

/**
 * The evidence. Monospace, verbatim, timestamped, and explicit about being an
 * excerpt — a claim in this product is only worth what the block under it shows.
 */
export function EvidenceBlock({
  label,
  content,
  truncated = false,
  observedAt,
  locator,
  truncatedAtBytes,
  showCopy = true,
  maxHeightClassName = "max-h-72",
  className,
}: EvidenceBlockProps) {
  return (
    <figure
      data-evidence=""
      className={cn(
        "overflow-hidden rounded-card border border-line bg-surface-2",
        className,
      )}
    >
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          {label !== undefined ? (
            <span className="text-xs font-semibold text-ink">{label}</span>
          ) : null}
          {locator !== undefined && locator !== null ? (
            <code className="max-w-full truncate font-mono text-[11px] text-ink-2">
              {locator}
            </code>
          ) : null}
          {observedAt !== undefined && observedAt !== null ? (
            <span className="font-mono text-[11px] text-ink-3">
              observed at {formatObservedAt(observedAt)}
            </span>
          ) : null}
        </div>
        {showCopy ? (
          <CopyButton value={content} label="Copy" size="sm" />
        ) : null}
      </figcaption>

      <pre
        className={cn(
          "overflow-auto px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink",
          maxHeightClassName,
        )}
      >
        <code>{content}</code>
      </pre>

      {truncated ? (
        <p className="flex items-center gap-1.5 border-t border-dashed border-line bg-surface-3 px-3 py-1.5 font-mono text-[11px] text-ink-2">
          <Scissors size={12} aria-hidden="true" className="shrink-0" />
          excerpt truncated
          {truncatedAtBytes !== undefined
            ? ` at ${truncatedAtBytes.toLocaleString("en-US")} bytes`
            : ""}
          {" — the source continues beyond what is shown"}
        </p>
      ) : null}
    </figure>
  );
}
