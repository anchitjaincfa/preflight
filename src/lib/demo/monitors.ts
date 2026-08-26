// src/lib/demo/monitors.ts — three monitors with real run history.
//
// Deltas run both ways on purpose. A monitoring product that only ever shows
// improvement is a marketing asset, not a monitor; the useful screen is the one
// where the number went down and you find out why.

import { demoUuid } from "./ids";

export interface DemoMonitorRun {
  /** Days before "now" this run happened. */
  readonly daysAgo: number;
  readonly score: number | null;
  readonly delta: number | null;
  readonly comparable: boolean;
  readonly note: string | null;
  /** Seed key of the scan this run points at, when there is one. */
  readonly scanSeedKey: string | null;
}

export interface DemoMonitor {
  readonly seedKey: string;
  readonly id: string;
  readonly url: string;
  readonly host: string;
  readonly label: string;
  readonly cadence: "daily" | "weekly" | "manual";
  readonly active: boolean;
  readonly lastScanSeedKey: string | null;
  readonly runs: readonly DemoMonitorRun[];
}

export const DEMO_MONITORS: readonly DemoMonitor[] = [
  {
    seedKey: "monitor:orbitcrm",
    id: demoUuid("monitor:orbitcrm"),
    url: "https://orbitcrm.example/",
    host: "orbitcrm.example",
    label: "Orbit CRM — production",
    cadence: "daily",
    active: true,
    lastScanSeedKey: "scan:history-after",
    runs: [
      { daysAgo: 19, score: 63, delta: null, comparable: true, note: "First run. No previous scan to compare against.", scanSeedKey: "scan:history-before" },
      { daysAgo: 12, score: 68, delta: 5, comparable: true, note: "Security headers added.", scanSeedKey: null },
      { daysAgo: 8, score: 61, delta: -7, comparable: true, note: "REGRESSION: og:image and the canonical link disappeared after a deploy.", scanSeedKey: null },
      { daysAgo: 5, score: 89, delta: 28, comparable: true, note: "Metadata restored and structured data added.", scanSeedKey: null },
      { daysAgo: 3, score: 97, delta: 8, comparable: true, note: "Privacy and terms pages published.", scanSeedKey: "scan:history-after" },
      { daysAgo: 1, score: null, delta: null, comparable: false, note: "Not compared: the ruleset changed between these two scans, so a difference here would be our parser moving, not your site.", scanSeedKey: null },
    ],
  },
  {
    seedKey: "monitor:shipfast",
    id: demoUuid("monitor:shipfast"),
    url: "https://shipfast.example/",
    host: "shipfast.example",
    label: "ShipFast — badge holder",
    cadence: "daily",
    active: true,
    lastScanSeedKey: "scan:badge-verified",
    runs: [
      { daysAgo: 9, score: 96, delta: null, comparable: true, note: "First run after delivery.", scanSeedKey: null },
      { daysAgo: 6, score: 99, delta: 3, comparable: true, note: "Twitter card tags added.", scanSeedKey: null },
      { daysAgo: 4, score: 99, delta: 0, comparable: true, note: "No change.", scanSeedKey: null },
      { daysAgo: 2, score: 99, delta: 0, comparable: true, note: "No change. Badge remains valid.", scanSeedKey: "scan:badge-verified" },
    ],
  },
  {
    seedKey: "monitor:getluma",
    id: demoUuid("monitor:getluma"),
    url: "https://getluma.example/",
    host: "getluma.example",
    label: "Luma — pre-launch watch",
    cadence: "weekly",
    active: false,
    lastScanSeedKey: "scan:sample-report",
    runs: [
      { daysAgo: 13, score: 41, delta: null, comparable: true, note: "First run.", scanSeedKey: null },
      { daysAgo: 6, score: 38, delta: -3, comparable: true, note: "REGRESSION: time to first byte crossed the 800 ms threshold.", scanSeedKey: "scan:sample-report" },
      { daysAgo: 2, score: null, delta: null, comparable: true, note: "Run skipped: the monitor was paused while the launch package is being applied.", scanSeedKey: null },
    ],
  },
];
