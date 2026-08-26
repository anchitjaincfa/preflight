"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Plus, TriangleAlert } from "lucide-react";

import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CopyButton,
  DemoDataBadge,
  EmptyState,
  Field,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import { callApi } from "@/components/console/client";
import { formatDateTime } from "@/lib/ops/format";
import type { ApiKeyView } from "@/lib/ops/keys";
import {
  AVAILABLE_SCOPES,
  MAX_RATE_LIMIT,
  MIN_RATE_LIMIT,
  SCOPE_LABELS,
  type ApiScope,
} from "@/lib/ops/vocabulary";

export function ApiKeyManager({ keys }: { keys: readonly ApiKeyView[] }) {
  const router = useRouter();
  const [label, setLabel] = React.useState("");
  const [scopes, setScopes] = React.useState<ApiScope[]>(["scan:read"]);
  const [rateLimit, setRateLimit] = React.useState("20");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{ tone: "pass" | "blocker"; text: string } | null>(
    null,
  );
  const [rawKey, setRawKey] = React.useState<string | null>(null);

  const toggleScope = (scope: ApiScope) =>
    setScopes((current) =>
      current.includes(scope)
        ? current.filter((entry) => entry !== scope)
        : [...current, scope],
    );

  const create = React.useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setBusy("create");
      setNotice(null);
      const result = await callApi<{ rawKey: string; message: string }>("/api/keys", {
        method: "POST",
        body: { label, scopes, rateLimit: Number.parseInt(rateLimit, 10) },
      });
      setBusy(null);
      if (!result.ok || result.data === null) {
        setNotice({ tone: "blocker", text: result.error ?? "The key was not created." });
        return;
      }
      setRawKey(result.data.rawKey);
      setNotice({ tone: "pass", text: result.data.message });
      setLabel("");
      router.refresh();
    },
    [label, rateLimit, router, scopes],
  );

  const revoke = React.useCallback(
    async (keyId: string) => {
      setBusy(keyId);
      setNotice(null);
      const result = await callApi<{ message: string }>(`/api/keys/${keyId}`, {
        method: "DELETE",
      });
      setBusy(null);
      if (!result.ok) {
        setNotice({ tone: "blocker", text: result.error ?? "That key was not revoked." });
        return;
      }
      setNotice({ tone: "pass", text: result.data?.message ?? "Revoked." });
      router.refresh();
    },
    [router],
  );

  return (
    <div className="flex flex-col gap-5">
      {notice !== null ? (
        <Alert tone={notice.tone} live>
          {notice.text}
        </Alert>
      ) : null}

      {rawKey !== null ? (
        <Alert
          tone="warning"
          title="Copy this key now — it is never shown again"
          icon={TriangleAlert}
          actions={<CopyButton value={rawKey} label="Copy key" />}
        >
          <span className="font-mono text-sm break-all">{rawKey}</span>
          <span className="mt-1 block text-xs">
            Only the HMAC digest and the display prefix are stored, so nobody — including us —
            can read this key back. If it is lost, revoke it and create another.
          </span>
        </Alert>
      ) : null}

      <Card>
        <CardHeader title="Create a key" icon={KeyRound} />
        <CardBody>
          <form className="flex flex-col gap-4" noValidate onSubmit={create}>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Name" required hint="How you will recognise this key later.">
                {(control) => (
                  <Input
                    {...control}
                    value={label}
                    onChange={(event) => setLabel(event.target.value)}
                    placeholder="Agency dashboard"
                  />
                )}
              </Field>
              <Field
                label="Scans per hour"
                hint={`Between ${MIN_RATE_LIMIT} and ${MAX_RATE_LIMIT}.`}
              >
                {(control) => (
                  <Input
                    {...control}
                    type="number"
                    min={MIN_RATE_LIMIT}
                    max={MAX_RATE_LIMIT}
                    value={rateLimit}
                    onChange={(event) => setRateLimit(event.target.value)}
                  />
                )}
              </Field>
            </div>

            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium text-ink">Scopes</legend>
              {AVAILABLE_SCOPES.map((scope) => (
                <label key={scope} className="flex items-center gap-2.5 text-sm text-ink-2">
                  <input
                    type="checkbox"
                    checked={scopes.includes(scope)}
                    onChange={() => toggleScope(scope)}
                    className="size-4 rounded-[4px] accent-brand"
                  />
                  <span className="font-mono text-xs text-ink">{scope}</span>
                  <span>{SCOPE_LABELS[scope]}</span>
                </label>
              ))}
            </fieldset>

            <div>
              <Button
                type="submit"
                icon={Plus}
                loading={busy === "create"}
                disabled={label.trim() === "" || scopes.length === 0}
              >
                Create key
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Keys"
          description="Only the prefix is stored in readable form. The rest is a one-way digest."
        />
        <CardBody flush>
          {keys.length === 0 ? (
            <div className="p-4">
              <EmptyState title="No API keys yet" description="Create one above." />
            </div>
          ) : (
            <Table caption="API keys" captionHidden>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Name</TableHeaderCell>
                  <TableHeaderCell>Key</TableHeaderCell>
                  <TableHeaderCell>Scopes</TableHeaderCell>
                  <TableHeaderCell numeric>Per hour</TableHeaderCell>
                  <TableHeaderCell>Created</TableHeaderCell>
                  <TableHeaderCell>State</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {keys.map((key) => (
                  <TableRow key={key.id}>
                    <TableCell>
                      {key.label}
                      {key.demo ? <DemoDataBadge className="ml-2" /> : null}
                    </TableCell>
                    <TableCell mono>{key.maskedKey}</TableCell>
                    <TableCell>
                      <span className="font-mono text-xs text-ink-2">
                        {key.scopes.join(", ")}
                      </span>
                    </TableCell>
                    <TableCell numeric>{key.rateLimit}</TableCell>
                    <TableCell>{formatDateTime(key.createdAtIso)}</TableCell>
                    <TableCell>
                      {key.revokedAtIso === null ? (
                        <Button
                          variant="danger"
                          size="sm"
                          loading={busy === key.id}
                          onClick={() => {
                            void revoke(key.id);
                          }}
                        >
                          Revoke
                        </Button>
                      ) : (
                        <Badge tone="na" size="sm" icon={null}>
                          Revoked {formatDateTime(key.revokedAtIso)}
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
