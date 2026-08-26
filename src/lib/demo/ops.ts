// src/lib/demo/ops.ts — brand settings, white-label settings and API keys.

import type { JsonValue } from "@/contracts/scanner";

export const DEMO_BRAND: JsonValue = {
  productName: "Preflight",
  tagline: "Find out what breaks before your launch does.",
  supportEmail: "hello@preflight.demo",
  accent: "#2F6FED",
  logoText: "Preflight",
  footerNote:
    "Preflight reports what it observed and says so when it could not tell. Nothing in a report is a guess dressed as a measurement.",
  demo: true,
};

export const DEMO_WHITELABEL: JsonValue = {
  enabled: false,
  agencyName: "Northlight Studio",
  agencyUrl: "https://northlight-studio.example/",
  reportFooter: "Prepared by Northlight Studio using Preflight.",
  hidePreflightBranding: false,
  note: "Seeded example of the white-label configuration. Disabled by default so the demo looks like the product, not like a reseller.",
  demo: true,
};

export interface DemoApiKey {
  readonly seedKey: string;
  readonly label: string;
  /** Display-only. Not a slice of any live key — see the note in the seed. */
  readonly prefix: string;
  readonly scopes: readonly string[];
  readonly rateLimit: number;
  readonly revoked: boolean;
  readonly lastUsedHoursAgo: number | null;
  readonly createdDaysAgo: number;
}

/**
 * Three keys, one of them revoked.
 *
 * The seed hashes a token it mints and then throws away, so no raw key that
 * matches any of these hashes exists anywhere — not in this repository, not in
 * the seed's output, not in anyone's clipboard. The prefixes below are display
 * strings for the console table, not fragments of a live credential.
 */
export const DEMO_API_KEYS: readonly DemoApiKey[] = [
  {
    seedKey: "apikey:agency-live",
    label: "Northlight Studio — production",
    prefix: "pf_nl7k2xq4",
    scopes: ["scan:read", "scan:create"],
    rateLimit: 60,
    revoked: false,
    lastUsedHoursAgo: 4,
    createdDaysAgo: 46,
  },
  {
    seedKey: "apikey:ci-readonly",
    label: "CI smoke check — read only",
    prefix: "pf_ci09vv31",
    scopes: ["scan:read"],
    rateLimit: 20,
    revoked: false,
    lastUsedHoursAgo: 26,
    createdDaysAgo: 12,
  },
  {
    seedKey: "apikey:revoked-laptop",
    label: "Old laptop — REVOKED",
    prefix: "pf_lp44dz80",
    scopes: ["scan:read", "scan:create"],
    rateLimit: 20,
    revoked: true,
    lastUsedHoursAgo: 900,
    createdDaysAgo: 120,
  },
];

/** The host that gets a verified domain-verification row. */
export const DEMO_VERIFIED_HOST = "shipfast.example" as const;
