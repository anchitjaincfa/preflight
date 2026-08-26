// src/app/layout.tsx — the root layout. Server component.
//
// Next 16: themeColor and viewport live in the `viewport` export, never in
// `metadata`. Nav, footer and page chrome are owned by other agents — this file
// owns the document, the fonts, the theme and the skip link, and nothing else.

import type { Metadata, Viewport } from "next";
import { publicEnv } from "@/contracts/env";
import "./globals.css";

const APP_NAME = "Preflight";
const TAGLINE = "The 48-hour launch service for AI-built websites";
const DESCRIPTION =
  "Paste the URL of the site you built in Lovable, v0 or Bolt. Preflight runs around 100 evidence-backed checks, scores how ready it is to launch, and shows you the proof behind every finding.";

export const metadata: Metadata = {
  metadataBase: new URL(publicEnv.appUrl),
  title: {
    default: `${APP_NAME} — ${TAGLINE}`,
    template: `%s — ${APP_NAME}`,
  },
  description: DESCRIPTION,
  applicationName: APP_NAME,
  referrer: "strict-origin-when-cross-origin",
  formatDetection: { telephone: false, address: false, email: false },
  openGraph: {
    type: "website",
    siteName: APP_NAME,
    title: `${APP_NAME} — ${TAGLINE}`,
    description: DESCRIPTION,
    url: publicEnv.appUrl,
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: `${APP_NAME} — ${TAGLINE}`,
    description: DESCRIPTION,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large" },
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFFFF" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1220" },
  ],
};

/**
 * Applied before first paint so an explicit theme choice never flashes the
 * wrong palette. Anything can throw here (Safari private mode, blocked
 * storage), and a failure just means we fall back to the system preference.
 */
const NO_FLASH_THEME_SCRIPT = `
try {
  var t = localStorage.getItem("theme");
  if (t === "dark" || t === "light") {
    document.documentElement.setAttribute("data-theme", t);
  }
} catch (e) {}
`.trim();

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          // eslint-disable-next-line react/no-danger
          dangerouslySetInnerHTML={{ __html: NO_FLASH_THEME_SCRIPT }}
        />
      </head>
      <body className="min-h-dvh bg-surface font-sans text-base text-ink antialiased">
        <a href="#content" className="pf-skip-link">
          Skip to content
        </a>
        <div id="content">{children}</div>
      </body>
    </html>
  );
}
