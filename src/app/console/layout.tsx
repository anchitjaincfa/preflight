// src/app/console — every screen below this layout requires an operator session.
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { ConsoleNav } from "@/components/console/ConsoleNav";
import { requireConsoleOperator } from "@/lib/ops/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Console", template: "%s — Preflight console" },
  robots: { index: false, follow: false },
};

export default async function ConsoleLayout({ children }: LayoutProps<"/console">) {
  try {
    await requireConsoleOperator();
  } catch (error) {
    // `requireOperator()` may itself redirect. Next signals that by throwing,
    // so re-throw anything that is a framework control-flow signal rather than
    // swallowing it and redirecting twice.
    if (
      typeof error === "object" &&
      error !== null &&
      typeof (error as { digest?: unknown }).digest === "string" &&
      (error as { digest: string }).digest.startsWith("NEXT_")
    ) {
      throw error;
    }
    redirect("/login?next=/console");
  }

  return (
    <div className="min-h-dvh bg-surface-2">
      <ConsoleNav />
      <main className="mx-auto flex max-w-content flex-col gap-6 px-4 py-8">{children}</main>
    </div>
  );
}
