// src/lib/demo/commerce.ts — seeded orders, their event trails and deliverables.
//
// Prices come from PACKAGES in @/contracts/api. Nothing here invents a number:
// the revenue the console shows is the sum of these rows, so a package price
// change moves the dashboard automatically instead of leaving it lying.
//
// Timestamps are relative to the moment the seed runs, so "overdue" is genuinely
// overdue and "delivered yesterday" reads as yesterday however long the demo has
// been deployed. Everything else about these rows is fixed.

import { PACKAGES, type PackageId } from "@/contracts/api";
import type { JsonValue } from "@/contracts/scanner";

import { PORTAL_ORDER_SEED_KEY } from "./constants";
import { demoToken, demoUuid } from "./ids";

export type DemoOrderStatus =
  | "intake"
  | "queued"
  | "in_progress"
  | "qa"
  | "delivered"
  | "cancelled";

export interface DemoOrderEvent {
  readonly kind: string;
  readonly note: string;
  readonly actor: string;
  readonly hoursAfterCreated: number;
}

export interface DemoDeliverable {
  readonly kind: string;
  readonly label: string;
  readonly url: string | null;
  readonly checked: boolean;
  readonly ordering: number;
}

export interface DemoOrder {
  readonly seedKey: string;
  readonly id: string;
  readonly package: PackageId;
  readonly priceCents: number;
  readonly status: DemoOrderStatus;
  readonly siteUrl: string;
  readonly customerName: string;
  readonly customerEmail: string;
  readonly intake: JsonValue;
  readonly portalToken: string;
  /** Hours before "now" the order was created. */
  readonly createdHoursAgo: number;
  /** Hours from creation until the SLA expires; null for monitoring. */
  readonly slaHours: number | null;
  /** Hours after creation the order was delivered; null when it is not. */
  readonly deliveredAfterHours: number | null;
  /** Seed key of the scan this order came from, if any. */
  readonly scanSeedKey: string | null;
  readonly events: readonly DemoOrderEvent[];
  readonly deliverables: readonly DemoDeliverable[];
  /** True when this row exists to demonstrate a breached SLA. */
  readonly overdue: boolean;
}

function order(input: Omit<DemoOrder, "id" | "priceCents" | "portalToken">): DemoOrder {
  return {
    ...input,
    id: demoUuid(input.seedKey),
    priceCents: PACKAGES[input.package].priceCents,
    portalToken: demoToken(input.seedKey),
  };
}

const AUDIT_DELIVERABLES: readonly DemoDeliverable[] = [
  { kind: "report", label: "Full launch readiness report", url: null, checked: true, ordering: 10 },
  { kind: "fix-kit", label: "Fix kit ZIP", url: null, checked: true, ordering: 20 },
  { kind: "prompts", label: "Copy-paste fix prompts for your builder", url: null, checked: true, ordering: 30 },
  { kind: "checklist", label: "Manual review checklist", url: null, checked: false, ordering: 40 },
];

const LAUNCH_DELIVERABLES: readonly DemoDeliverable[] = [
  ...AUDIT_DELIVERABLES,
  { kind: "applied", label: "Every fix applied for you", url: null, checked: false, ordering: 50 },
  { kind: "dns", label: "Custom domain, redirects and SSL verified", url: null, checked: false, ordering: 60 },
  { kind: "analytics", label: "Analytics and Search Console wired up", url: null, checked: false, ordering: 70 },
  { kind: "rescan", label: "Before/after rescan proof", url: null, checked: false, ordering: 80 },
];

export const DEMO_ORDERS: readonly DemoOrder[] = [
  order({
    seedKey: "order:intake-audit",
    package: "audit",
    status: "intake",
    siteUrl: "https://juno-portfolio.example/",
    customerName: "Juno Adeyemi",
    customerEmail: "juno@juno-portfolio.example",
    intake: {
      goal: "Launching to a design newsletter on Friday and want to know what breaks first.",
      builder: "framer",
      deadline: "Friday",
      access: "Not yet shared",
    },
    createdHoursAgo: 3,
    slaHours: PACKAGES.audit.slaHours,
    deliveredAfterHours: null,
    scanSeedKey: "scan:framer-portfolio",
    overdue: false,
    events: [
      { kind: "created", note: "Order placed from the report page.", actor: "customer", hoursAfterCreated: 0 },
      { kind: "intake", note: "Intake form completed. No repository access needed for an audit.", actor: "customer", hoursAfterCreated: 0.2 },
    ],
    deliverables: AUDIT_DELIVERABLES.map((item) => ({ ...item, checked: false })),
  }),
  order({
    seedKey: "order:queued-audit",
    package: "audit",
    status: "queued",
    siteUrl: "https://northlight-studio.example/",
    customerName: "Priya Raman",
    customerEmail: "priya@northlight-studio.example",
    intake: {
      goal: "Client handover next week. Need something I can show them.",
      builder: "webflow",
      deadline: "Next Tuesday",
      access: "Webflow collaborator invite sent",
    },
    createdHoursAgo: 9,
    slaHours: PACKAGES.audit.slaHours,
    deliveredAfterHours: null,
    scanSeedKey: "scan:webflow-studio",
    overdue: false,
    events: [
      { kind: "created", note: "Order placed.", actor: "customer", hoursAfterCreated: 0 },
      { kind: "queued", note: "Queued behind one other audit. SLA is 24 hours from now.", actor: "system", hoursAfterCreated: 0.5 },
    ],
    deliverables: AUDIT_DELIVERABLES.map((item) => ({ ...item, checked: false })),
  }),
  order({
    seedKey: PORTAL_ORDER_SEED_KEY,
    package: "launch",
    status: "in_progress",
    siteUrl: "https://getluma.example/",
    customerName: "Sam Okonkwo",
    customerEmail: "founder@getluma.example",
    intake: {
      goal: "Product Hunt launch in 48 hours. Built it in Lovable, never touched SEO.",
      builder: "lovable",
      deadline: "48 hours",
      access: "Lovable project shared, Vercel collaborator added",
    },
    createdHoursAgo: 14,
    slaHours: PACKAGES.launch.slaHours,
    deliveredAfterHours: null,
    scanSeedKey: "scan:sample-report",
    overdue: false,
    events: [
      { kind: "created", note: "Order placed from the sample report.", actor: "customer", hoursAfterCreated: 0 },
      { kind: "intake", note: "Lovable project and Vercel access received.", actor: "customer", hoursAfterCreated: 1 },
      { kind: "started", note: "Applying the fix kit: robots, sitemap, metadata and the security headers.", actor: "operator", hoursAfterCreated: 2 },
      { kind: "note", note: "Soft 404 traced to a catch-all route in the Lovable app, not to a missing page.", actor: "operator", hoursAfterCreated: 6 },
    ],
    deliverables: LAUNCH_DELIVERABLES.map((item, index) => ({ ...item, checked: index < 4 })),
  }),
  order({
    seedKey: "order:qa-pro",
    package: "pro",
    status: "qa",
    siteUrl: "https://orbitcrm.example/",
    customerName: "Elena Fischer",
    customerEmail: "elena@orbitcrm.example",
    intake: {
      goal: "We rank for nothing and ChatGPT has never heard of us.",
      builder: "cursor",
      deadline: "End of month",
      access: "GitHub repo access granted",
    },
    createdHoursAgo: 30,
    slaHours: PACKAGES.pro.slaHours,
    deliveredAfterHours: null,
    scanSeedKey: "scan:history-after",
    overdue: false,
    events: [
      { kind: "created", note: "Order placed.", actor: "customer", hoursAfterCreated: 0 },
      { kind: "started", note: "Fixes applied. Structured data added for Organization, WebSite and Product.", actor: "operator", hoursAfterCreated: 4 },
      { kind: "rescan", note: "Rescan complete: 63 to 97, same ruleset hash so the comparison is valid.", actor: "system", hoursAfterCreated: 26 },
      { kind: "qa", note: "In QA. Waiting on the customer to confirm the pricing copy in the Product schema.", actor: "operator", hoursAfterCreated: 28 },
    ],
    deliverables: LAUNCH_DELIVERABLES.map((item, index) => ({ ...item, checked: index < 7 })),
  }),
  order({
    seedKey: "order:overdue-launch",
    package: "launch",
    status: "in_progress",
    siteUrl: "https://halfbuilt.example/",
    customerName: "Marco Bianchi",
    customerEmail: "marco@halfbuilt.example",
    intake: {
      goal: "Investor demo. Needs to not look broken.",
      builder: "bolt",
      deadline: "Yesterday",
      access: "Waiting on hosting access",
    },
    createdHoursAgo: 96,
    slaHours: PACKAGES.launch.slaHours,
    deliveredAfterHours: null,
    scanSeedKey: "scan:provisional-coverage",
    overdue: true,
    events: [
      { kind: "created", note: "Order placed.", actor: "customer", hoursAfterCreated: 0 },
      { kind: "started", note: "Report delivered. Applying fixes needs hosting access.", actor: "operator", hoursAfterCreated: 3 },
      { kind: "blocked", note: "SLA BREACHED. Blocked for 45 hours waiting on hosting access; chased twice.", actor: "operator", hoursAfterCreated: 50 },
    ],
    deliverables: LAUNCH_DELIVERABLES.map((item, index) => ({ ...item, checked: index < 3 })),
  }),
  order({
    seedKey: "order:delivered-launch",
    package: "launch",
    status: "delivered",
    siteUrl: "https://shipfast.example/",
    customerName: "Dana Whitcombe",
    customerEmail: "ops@shipfast.example",
    intake: {
      goal: "Public launch. Wanted the badge.",
      builder: "cursor",
      deadline: "Two days",
      access: "Repo and Vercel access granted",
    },
    createdHoursAgo: 74,
    slaHours: PACKAGES.launch.slaHours,
    deliveredAfterHours: 41,
    scanSeedKey: "scan:badge-verified",
    overdue: false,
    events: [
      { kind: "created", note: "Order placed.", actor: "customer", hoursAfterCreated: 0 },
      { kind: "started", note: "Fixes applied across headers, metadata and structured data.", actor: "operator", hoursAfterCreated: 5 },
      { kind: "rescan", note: "Rescan: 99 with 89% coverage, zero blockers, zero criticals.", actor: "system", hoursAfterCreated: 38 },
      { kind: "verified", note: "Domain control verified via .well-known/preflight-verification. Badge issued.", actor: "system", hoursAfterCreated: 40 },
      { kind: "delivered", note: "Delivered inside the 48-hour SLA.", actor: "operator", hoursAfterCreated: 41 },
    ],
    deliverables: LAUNCH_DELIVERABLES.map((item) => ({ ...item, checked: true })),
  }),
  order({
    seedKey: "order:delivered-audit",
    package: "audit",
    status: "delivered",
    siteUrl: "https://heavyhero.example/",
    customerName: "Tobias Lund",
    customerEmail: "tobias@heavyhero.example",
    intake: {
      goal: "Pages feel slow on mobile and I do not know why.",
      builder: "v0",
      deadline: "No rush",
      access: "Public site only",
    },
    createdHoursAgo: 140,
    slaHours: PACKAGES.audit.slaHours,
    deliveredAfterHours: 19,
    scanSeedKey: "scan:extended-psi",
    overdue: false,
    events: [
      { kind: "created", note: "Order placed.", actor: "customer", hoursAfterCreated: 0 },
      { kind: "started", note: "Ran the extended profile so PageSpeed lab data was available.", actor: "operator", hoursAfterCreated: 2 },
      { kind: "delivered", note: "Delivered. Lab LCP 4.3 s traced to an unpreloaded hero video poster.", actor: "operator", hoursAfterCreated: 19 },
    ],
    deliverables: AUDIT_DELIVERABLES,
  }),
  order({
    seedKey: "order:monitoring-active",
    package: "monitoring",
    status: "delivered",
    siteUrl: "https://orbitcrm.example/",
    customerName: "Elena Fischer",
    customerEmail: "elena@orbitcrm.example",
    intake: { goal: "Tell me when something regresses.", builder: "cursor", cadence: "daily" },
    createdHoursAgo: 500,
    slaHours: PACKAGES.monitoring.slaHours,
    deliveredAfterHours: 1,
    scanSeedKey: "scan:history-after",
    overdue: false,
    events: [
      { kind: "created", note: "Monitoring subscription started.", actor: "customer", hoursAfterCreated: 0 },
      { kind: "delivered", note: "Daily monitor active on orbitcrm.example.", actor: "system", hoursAfterCreated: 1 },
    ],
    deliverables: [
      { kind: "monitor", label: "Daily rescans", url: null, checked: true, ordering: 10 },
      { kind: "alerts", label: "Regression alerts with the delta", url: null, checked: true, ordering: 20 },
      { kind: "history", label: "Score history", url: null, checked: true, ordering: 30 },
    ],
  }),
];

/** The revenue figure the console shows, derived from the rows above. */
export function demoRevenueCents(orders: readonly DemoOrder[] = DEMO_ORDERS): number {
  return orders
    .filter((entry) => entry.status !== "cancelled")
    .reduce((total, entry) => total + entry.priceCents, 0);
}
