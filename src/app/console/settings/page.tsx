// /console/settings — white-label brand settings applied to delivered reports.
import type { Metadata } from "next";

import { DataUnavailable } from "@/components/console/DataUnavailable";
import { PageHeader } from "@/components/console/PageHeader";
import { SettingsForm } from "@/components/console/SettingsForm";
import { formatDateTime } from "@/lib/ops/format";
import { getSettings, type OpsSettings } from "@/lib/ops/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "White label" };

export default async function SettingsPage() {
  let settings: OpsSettings | null = null;
  try {
    settings = await getSettings();
  } catch {
    settings = null;
  }

  if (settings === null) {
    return (
      <>
        <PageHeader title="White label" />
        <DataUnavailable what="your brand settings" />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="White label"
        description="Brand the reports you deliver. These values are read by the report renderer when a report is built — a report already delivered keeps the brand it was built with."
        actions={
          <span className="text-xs text-ink-2">
            Last saved {formatDateTime(settings.updatedAtIso)}
          </span>
        }
      />
      <SettingsForm initial={settings} />
    </>
  );
}
