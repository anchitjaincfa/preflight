// src/components/report/ShareBar.tsx
//
// Sharing and printing. The link on the clipboard is this page's own URL, which
// is a capability token — the copy control says so rather than pretending the
// report is public.

"use client";

import * as React from "react";
import { Link2, Printer } from "lucide-react";
import { Button, CopyButton, cn } from "@/components/ui";

export interface ShareBarProps {
  /** Server-rendered fallback so the control is never empty before hydration. */
  fallbackUrl: string;
  className?: string;
}

export function ShareBar({ fallbackUrl, className }: ShareBarProps) {
  const [href, setHref] = React.useState(fallbackUrl);

  React.useEffect(() => {
    setHref(window.location.href);
  }, []);

  return (
    <div
      data-print="hide"
      className={cn("flex flex-wrap items-center gap-2", className)}
    >
      <CopyButton
        value={href}
        size="md"
        label="Copy report link"
        copiedLabel="Link copied"
      />
      <Button
        variant="secondary"
        icon={Printer}
        onClick={() => window.print()}
      >
        Print / save as PDF
      </Button>
      <span className="inline-flex items-center gap-1 text-xs text-ink-3">
        <Link2 size={12} aria-hidden="true" />
        Anyone with this link can read the report. It is not indexed.
      </span>
    </div>
  );
}
