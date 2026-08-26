// src/app/compare/page.tsx
//
// GET /compare?a=<jobId>&b=<jobId>
//
// Reads the contracted CompareResponse from /api/compare and hands it straight
// to CompareView. The comparability decision belongs to the API — this page
// never second-guesses it, and never renders a delta the API declined to make.

import type { Metadata } from "next";
import { GitCompare, PlugZap } from "lucide-react";
import type { ApiError, CompareResponse } from "@/contracts/api";
import { publicEnv } from "@/contracts/env";
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  Field,
  Input,
} from "@/components/ui";
import { CompareView } from "@/components/report/CompareView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Compare two scans",
  description:
    "Side-by-side deltas between two Preflight scans, shown only when the two runs are actually comparable.",
  robots: { index: false, follow: false, nocache: true },
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function first(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

type Outcome =
  | { kind: "form"; a: string; b: string; error: string | null }
  | { kind: "error"; message: string; a: string; b: string }
  | { kind: "ok"; comparison: CompareResponse };

async function fetchComparison(a: string, b: string): Promise<Outcome> {
  const url = `${publicEnv.appUrl}/api/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`;
  let response: Response;
  try {
    response = await fetch(url, {
      cache: "no-store",
      headers: { accept: "application/json" },
    });
  } catch {
    return {
      kind: "error",
      a,
      b,
      message:
        "We could not reach the comparison service. Nothing has been estimated in its place.",
    };
  }

  if (!response.ok) {
    let message = `The comparison service responded with ${response.status}.`;
    try {
      const body = (await response.json()) as Partial<ApiError>;
      if (body.error && typeof body.error.message === "string") {
        message = body.error.message;
      }
    } catch {
      // Non-JSON error body. Keep the status-derived message.
    }
    return { kind: "error", a, b, message };
  }

  try {
    return { kind: "ok", comparison: (await response.json()) as CompareResponse };
  } catch {
    return {
      kind: "error",
      a,
      b,
      message: "The comparison service returned a response we could not read.",
    };
  }
}

export default async function ComparePage(props: PageProps<"/compare">) {
  const searchParams = await props.searchParams;
  const a = first(searchParams.a).trim();
  const b = first(searchParams.b).trim();

  let outcome: Outcome;
  if (a.length === 0 || b.length === 0) {
    outcome = { kind: "form", a, b, error: null };
  } else if (!UUID.test(a) || !UUID.test(b)) {
    outcome = {
      kind: "form",
      a,
      b,
      error: "Both values must be scan ids (the uuid in a report link).",
    };
  } else {
    outcome = await fetchComparison(a, b);
  }

  return (
    <main className="mx-auto flex max-w-content flex-col gap-5 px-4 py-10">
      <Card>
        <CardHeader
          as="h1"
          icon={GitCompare}
          title="Compare two scans"
          description="Paste the scan ids of a before and an after run. We only show a delta when the two runs used the same ruleset, profile and evidence schema."
        />
        <CardBody>
          <form method="get" action="/compare" className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Field
              label="Before — scan id"
              className="flex-1"
              error={outcome.kind === "form" ? outcome.error : null}
            >
              {(control) => (
                <Input
                  {...control}
                  mono
                  name="a"
                  defaultValue={a}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="00000000-0000-4000-8000-000000000000"
                />
              )}
            </Field>
            <Field label="After — scan id" className="flex-1">
              {(control) => (
                <Input
                  {...control}
                  mono
                  name="b"
                  defaultValue={b}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="00000000-0000-4000-8000-000000000000"
                />
              )}
            </Field>
            <Button type="submit" icon={GitCompare}>
              Compare
            </Button>
          </form>
        </CardBody>
      </Card>

      {outcome.kind === "error" ? (
        <Alert tone="critical" icon={PlugZap} title="No comparison to show">
          {outcome.message}
        </Alert>
      ) : null}

      {outcome.kind === "ok" ? (
        <CompareView comparison={outcome.comparison} />
      ) : null}
    </main>
  );
}
