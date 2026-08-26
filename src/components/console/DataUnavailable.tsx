import { DatabaseZap } from "lucide-react";

import { Alert } from "@/components/ui";

/**
 * A missing or unreachable database degrades a console screen to this, rather
 * than to a stack trace or a fabricated empty state that looks like real zero.
 */
export function DataUnavailable({ what }: { what: string }) {
  return (
    <Alert tone="critical" title="This screen could not load its data" icon={DatabaseZap}>
      The database did not answer, so {what} cannot be shown. Nothing here is a real zero — this
      is a connection problem, not an empty console.
    </Alert>
  );
}
