// /console/monitors — scheduled rescans, run history and honest deltas.
import type { Metadata } from "next";

import { DataUnavailable } from "@/components/console/DataUnavailable";
import { MonitorManager } from "@/components/console/MonitorManager";
import { PageHeader } from "@/components/console/PageHeader";
import { listMonitors, type MonitorView } from "@/lib/ops/monitors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Monitors" };

export default async function MonitorsPage() {
  let monitors: readonly MonitorView[] | null = null;
  try {
    monitors = await listMonitors();
  } catch {
    monitors = null;
  }

  if (monitors === null) {
    return (
      <>
        <PageHeader title="Monitors" />
        <DataUnavailable what="your monitors" />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Monitors"
        description="Keep scanning after launch. A delta is only shown when the two scans share a ruleset hash, a profile and an evidence schema — otherwise you get the reason instead of a number."
        demo={monitors.length > 0 && monitors.every((monitor) => monitor.demo)}
      />
      <MonitorManager monitors={monitors} />
    </>
  );
}
