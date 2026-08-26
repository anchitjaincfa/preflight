"use client";

import * as React from "react";
import Link from "next/link";
import { CircleCheck, Info } from "lucide-react";

import {
  Alert,
  Button,
  CopyButton,
  Field,
  Input,
  Select,
  Textarea,
} from "@/components/ui";
import { callApi } from "@/components/console/client";
import { PACKAGES, type CreateOrderResponse, type PackageId } from "@/contracts/api";
import { formatMoney } from "@/lib/ops/format";
import { SIMULATED_PAYMENT_NOTICE } from "@/lib/ops/vocabulary";

const OPTIONS = (Object.keys(PACKAGES) as PackageId[]).map((id) => ({
  value: id,
  label: `${PACKAGES[id].name} — ${formatMoney(PACKAGES[id].priceCents)}${
    PACKAGES[id].cadence === "monthly" ? "/month" : ""
  }`,
}));

export function PublicOrderForm({ initialPackage }: { initialPackage: PackageId }) {
  const requestId = React.useRef<string | null>(null);
  const [packageId, setPackageId] = React.useState<PackageId>(initialPackage);
  const [siteUrl, setSiteUrl] = React.useState("");
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [created, setCreated] = React.useState<CreateOrderResponse | null>(null);

  const pkg = PACKAGES[packageId];

  const submit = React.useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setBusy(true);
      setError(null);
      // Stable across retries so a double submit cannot create two orders.
      requestId.current ??= crypto.randomUUID();

      const result = await callApi<CreateOrderResponse>("/api/orders", {
        method: "POST",
        body: {
          package: packageId,
          siteUrl,
          customerName: name,
          customerEmail: email,
          notes,
          requestId: requestId.current,
        },
      });
      setBusy(false);
      if (!result.ok || result.data === null) {
        setError(result.error ?? "That order could not be accepted.");
        return;
      }
      setCreated(result.data);
    },
    [email, name, notes, packageId, siteUrl],
  );

  if (created !== null) {
    return (
      <div className="flex flex-col gap-4">
        <Alert tone="pass" title="Order recorded" icon={CircleCheck}>
          Your brief is in the queue. The SLA clock started at{" "}
          <span className="tabular-nums">{new Date(created.slaDueAt).toUTCString()}</span> (the
          deadline shown in your portal).
        </Alert>

        <div className="rounded-card border border-line bg-surface-2 p-4">
          <p className="text-sm font-medium text-ink">Your client portal</p>
          <p className="mt-1 text-xs text-ink-2">
            This link is the only way back in, and it is shown once. Save it now.
          </p>
          <p className="mt-2 font-mono text-sm break-all text-ink">{created.portalUrl}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <CopyButton value={created.portalUrl} label="Copy portal link" />
            <Link
              href={`/portal/${created.portalToken}`}
              className="inline-flex h-8 items-center rounded-control border border-line px-3 text-sm font-medium text-ink-2 hover:bg-surface-3 hover:text-ink"
            >
              Open portal
            </Link>
          </div>
        </div>

        <Alert tone="warning" title="No payment was taken" icon={Info}>
          {SIMULATED_PAYMENT_NOTICE}
        </Alert>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <Alert tone="warning" title="Payment is simulated" icon={Info}>
        {SIMULATED_PAYMENT_NOTICE} There is no card form on this page, and submitting it charges
        nothing. The price below is the real list price from our package definitions.
      </Alert>

      {error !== null ? (
        <Alert tone="critical" live>
          {error}
        </Alert>
      ) : null}

      <Field label="Package" required hint={pkg.summary}>
        {(control) => (
          <Select
            {...control}
            options={OPTIONS}
            value={packageId}
            onChange={(event) => setPackageId(event.target.value as PackageId)}
          />
        )}
      </Field>

      <Field
        label="The site you want checked"
        required
        hint="A public http or https URL. We validate it before anything is queued."
      >
        {(control) => (
          <Input
            {...control}
            mono
            inputMode="url"
            placeholder="https://your-site.example"
            value={siteUrl}
            onChange={(event) => setSiteUrl(event.target.value)}
          />
        )}
      </Field>

      <Field label="Your name" required>
        {(control) => (
          <Input
            {...control}
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>

      <Field label="Email" required hint="Where we reply. We do not send marketing.">
        {(control) => (
          <Input
            {...control}
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        )}
      </Field>

      <Field
        label="Anything we should know"
        hint="Optional. Deadlines, the pages that matter most, what you have already tried."
      >
        {(control) => (
          <Textarea
            {...control}
            rows={4}
            maxLength={2000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        )}
      </Field>

      <Button
        type="submit"
        size="lg"
        fullWidth
        loading={busy}
        loadingLabel="Recording your order"
        disabled={siteUrl.trim() === "" || name.trim() === "" || email.trim() === ""}
      >
        Place order — {formatMoney(pkg.priceCents)}
        {pkg.cadence === "monthly" ? "/month" : ""} (simulated)
      </Button>
    </form>
  );
}
