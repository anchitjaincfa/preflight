"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Palette, Save } from "lucide-react";

import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  Field,
  Input,
  Textarea,
  Toggle,
} from "@/components/ui";
import { callApi } from "@/components/console/client";
import type { OpsSettings } from "@/lib/ops/settings";

/**
 * The preview below is rendered from the same two colours that are stored and
 * read back by the report renderer. It is a preview of the brand, not a preview
 * of a report: no scan data appears in it.
 */
export function SettingsForm({ initial }: { initial: OpsSettings }) {
  const router = useRouter();
  const [form, setForm] = React.useState({
    name: initial.brand.name,
    tagline: initial.brand.tagline,
    primaryColor: initial.brand.primaryColor,
    accentColor: initial.brand.accentColor,
    logoUrl: initial.brand.logoUrl ?? "",
    footerNote: initial.brand.footerNote,
    enabled: initial.whitelabel.enabled,
    reportHeading: initial.whitelabel.reportHeading,
    hidePreflightMark: initial.whitelabel.hidePreflightMark,
    contactEmail: initial.whitelabel.contactEmail ?? "",
  });
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: "pass" | "blocker"; text: string } | null>(
    null,
  );

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const submit = React.useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setBusy(true);
      setNotice(null);
      const result = await callApi<{ message: string }>("/api/settings", {
        method: "PUT",
        body: form,
      });
      setBusy(false);
      if (!result.ok) {
        setNotice({ tone: "blocker", text: result.error ?? "Nothing was saved." });
        return;
      }
      setNotice({ tone: "pass", text: result.data?.message ?? "Saved." });
      router.refresh();
    },
    [form, router],
  );

  return (
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      {notice !== null ? (
        <Alert tone={notice.tone} live>
          {notice.text}
        </Alert>
      ) : null}

      <Card>
        <CardHeader
          title="Brand"
          description="Applied to the reports you deliver. Existing delivered reports keep the brand they were built with."
          icon={Palette}
        />
        <CardBody className="grid gap-4 md:grid-cols-2">
          <Field label="Name" required>
            {(control) => (
              <Input
                {...control}
                value={form.name}
                onChange={(event) => set("name", event.target.value)}
              />
            )}
          </Field>
          <Field label="Tagline">
            {(control) => (
              <Input
                {...control}
                value={form.tagline}
                onChange={(event) => set("tagline", event.target.value)}
              />
            )}
          </Field>
          <Field label="Primary colour" hint="Six-digit hex, e.g. #1B4DFF.">
            {(control) => (
              <Input
                {...control}
                mono
                value={form.primaryColor}
                onChange={(event) => set("primaryColor", event.target.value.toUpperCase())}
              />
            )}
          </Field>
          <Field label="Accent colour" hint="Six-digit hex, e.g. #06B6A4.">
            {(control) => (
              <Input
                {...control}
                mono
                value={form.accentColor}
                onChange={(event) => set("accentColor", event.target.value.toUpperCase())}
              />
            )}
          </Field>
          <Field label="Logo URL" hint="Optional. Must be a public https URL." className="md:col-span-2">
            {(control) => (
              <Input
                {...control}
                mono
                value={form.logoUrl}
                onChange={(event) => set("logoUrl", event.target.value)}
              />
            )}
          </Field>
          <Field label="Report footer note" className="md:col-span-2">
            {(control) => (
              <Textarea
                {...control}
                rows={3}
                maxLength={400}
                value={form.footerNote}
                onChange={(event) => set("footerNote", event.target.value)}
              />
            )}
          </Field>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="White label"
          description="Turn this on to deliver reports under your own name."
        />
        <CardBody className="flex flex-col gap-4">
          <Toggle
            checked={form.enabled}
            label="Deliver reports white-labelled"
            description="Uses the brand above on the report header."
            onCheckedChange={(next) => set("enabled", next)}
          />
          <Toggle
            checked={form.hidePreflightMark}
            label="Hide the Preflight mark"
            description="Removes the small 'scanned by Preflight' line from the report footer."
            onCheckedChange={(next) => set("hidePreflightMark", next)}
          />
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Report heading">
              {(control) => (
                <Input
                  {...control}
                  value={form.reportHeading}
                  onChange={(event) => set("reportHeading", event.target.value)}
                />
              )}
            </Field>
            <Field label="Contact address shown on reports">
              {(control) => (
                <Input
                  {...control}
                  type="email"
                  value={form.contactEmail}
                  onChange={(event) => set("contactEmail", event.target.value)}
                />
              )}
            </Field>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Preview" description="Your brand, not a report. No scan data appears here." />
        <CardBody>
          <div
            className="rounded-card border border-line p-5"
            style={{ borderTopWidth: 4, borderTopColor: form.primaryColor }}
          >
            <p className="text-lg font-semibold" style={{ color: form.primaryColor }}>
              {form.name}
            </p>
            <p className="text-sm text-ink-2">{form.tagline}</p>
            <p className="mt-3 text-sm font-medium text-ink">{form.reportHeading}</p>
            <span
              className="mt-2 inline-flex items-center rounded-pill px-2.5 py-1 text-xs font-semibold text-white"
              style={{ backgroundColor: form.accentColor }}
            >
              Accent
            </span>
            <p className="mt-3 text-xs text-ink-2">{form.footerNote}</p>
            {form.hidePreflightMark ? null : (
              <p className="mt-1 text-xs text-ink-3">Scanned by Preflight</p>
            )}
          </div>
        </CardBody>
      </Card>

      <div>
        <Button type="submit" icon={Save} loading={busy} loadingLabel="Saving">
          Save brand settings
        </Button>
      </div>
    </form>
  );
}
