// /console/api-keys — create and revoke keys for the public scan API.
import type { Metadata } from "next";

import { ApiKeyManager } from "@/components/console/ApiKeyManager";
import { DataUnavailable } from "@/components/console/DataUnavailable";
import { PageHeader } from "@/components/console/PageHeader";
import { listApiKeys, type ApiKeyView } from "@/lib/ops/keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "API keys" };

export default async function ApiKeysPage() {
  let keys: readonly ApiKeyView[] | null = null;
  try {
    keys = await listApiKeys();
  } catch {
    keys = null;
  }

  if (keys === null) {
    return (
      <>
        <PageHeader title="API keys" />
        <DataUnavailable what="your API keys" />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="API keys"
        description="A key is shown once, at creation. Only its HMAC digest and an eight-character display prefix are stored, so a lost key can be revoked but never recovered."
        demo={keys.length > 0 && keys.every((key) => key.demo)}
      />
      <ApiKeyManager keys={keys} />
    </>
  );
}
