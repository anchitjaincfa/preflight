// src/app/(marketing)/layout.tsx — the marketing shell. Owned by A8.
//
// The root layout owns the document, the fonts, the theme and the skip link,
// and deliberately renders no nav, no footer and no <main>. This group supplies
// all three, so #content resolves to a real landmark.

import type { ReactNode } from "react";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { SiteHeader } from "@/components/marketing/SiteHeader";

export default function MarketingLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <SiteHeader />
      <main className="flex-1">{children}</main>
      <SiteFooter />
    </div>
  );
}
