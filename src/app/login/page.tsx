// src/app/login — operator sign-in.
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Card, CardBody, CardHeader } from "@/components/ui";
import { LoginForm } from "@/components/console/LoginForm";
import { currentOperator } from "@/lib/ops/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Operator sign-in",
  robots: { index: false, follow: false },
};

function safeNext(value: string | string[] | undefined): string {
  // Only same-site console paths. Never redirect to an absolute URL.
  if (typeof value !== "string") return "/console";
  if (!value.startsWith("/console")) return "/console";
  if (value.startsWith("//")) return "/console";
  return value;
}

export default async function LoginPage(props: PageProps<"/login">) {
  const searchParams = await props.searchParams;
  const next = safeNext(searchParams["next"]);

  // `redirect()` throws a control-flow signal, so it must never sit inside the
  // try block that tolerates a database outage.
  let signedIn = false;
  try {
    signedIn = (await currentOperator()) !== null;
  } catch {
    // No database, or auth is not wired up yet: still render the form rather
    // than failing the whole route.
    signedIn = false;
  }
  if (signedIn) redirect(next);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-12">
      <Card tone="raised">
        <CardHeader
          as="h2"
          title="Preflight operator console"
          description="Sign in to run orders, leads and monitors."
        />
        <CardBody>
          <LoginForm next={next} />
        </CardBody>
      </Card>
      <p className="mt-4 text-center text-xs text-ink-3">
        This console is for the person delivering the service. Customers use the portal link they
        were given.
      </p>
    </main>
  );
}
