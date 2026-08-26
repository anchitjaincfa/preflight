import * as React from "react";

import { DemoDataBadge } from "@/components/ui";

export interface PageHeaderProps {
  readonly title: string;
  readonly description?: React.ReactNode;
  readonly actions?: React.ReactNode;
  /** Renders the seeded-data pill next to the title. */
  readonly demo?: boolean;
}

export function PageHeader({ title, description, actions, demo = false }: PageHeaderProps) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold text-ink">{title}</h1>
          {demo ? <DemoDataBadge size="md" /> : null}
        </div>
        {description === undefined ? null : (
          <p className="max-w-3xl text-sm text-ink-2">{description}</p>
        )}
      </div>
      {actions === undefined ? null : (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}
