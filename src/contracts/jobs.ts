// src/contracts/jobs.ts — foundation-owned. Step graph + job state machine.
export const STEP_KEYS = [
  "capture_root",
  "fetch_policies",
  "fetch_discovery",
  "sample_pages",
  "sample_assets",
  "probe_links_trust",
  "optional_psi",
  "optional_llm",
  "checks_transport",
  "checks_discovery",
  "checks_experience",
  "checks_optional",
  "build_deliverables",
  "finalize",
] as const;

export type StepKey = (typeof STEP_KEYS)[number];

export type StepStatus =
  | "pending"
  | "running"
  | "succeeded"
  | "failed"
  | "skipped";

/** A dependency is satisfied when the upstream step reaches ANY terminal state. */
export const TERMINAL_STEP_STATUSES: readonly StepStatus[] = [
  "succeeded",
  "failed",
  "skipped",
];

export type JobStatus =
  | "queued"
  | "running"
  | "paused"
  | "succeeded"
  | "failed"
  | "cancelled";

export type JobSource = "public" | "api" | "lead" | "monitor" | "demo";
export type EvaluationProfile = "core" | "extended-psi";

export interface StepSpec {
  readonly key: StepKey;
  readonly seq: number;
  readonly title: string;
  readonly deps: readonly StepKey[];
  readonly kind: "collect" | "evaluate" | "materialize";
  /** Outbound request + decoded byte allocation for collection steps. */
  readonly budget: { readonly requests: number; readonly decodedBytes: number } | null;
}

const MiB = 1024 * 1024;

export const STEP_GRAPH: readonly StepSpec[] = [
  { key: "capture_root", seq: 10, title: "Fetching the page", deps: [], kind: "collect", budget: { requests: 6, decodedBytes: 2 * MiB } },
  { key: "fetch_policies", seq: 20, title: "Reading robots & policies", deps: ["capture_root"], kind: "collect", budget: { requests: 3, decodedBytes: 256 * 1024 } },
  { key: "fetch_discovery", seq: 30, title: "Sitemap, llms.txt & manifest", deps: ["capture_root", "fetch_policies"], kind: "collect", budget: { requests: 5, decodedBytes: 1 * MiB } },
  { key: "sample_pages", seq: 40, title: "Sampling internal pages", deps: ["fetch_discovery"], kind: "collect", budget: { requests: 12, decodedBytes: 2 * MiB } },
  { key: "sample_assets", seq: 50, title: "Sampling assets", deps: ["capture_root", "fetch_policies"], kind: "collect", budget: { requests: 8, decodedBytes: 1 * MiB } },
  { key: "probe_links_trust", seq: 60, title: "Probing links & 404 behaviour", deps: ["fetch_discovery", "fetch_policies"], kind: "collect", budget: { requests: 7, decodedBytes: 1536 * 1024 } },
  { key: "optional_psi", seq: 70, title: "PageSpeed Insights (optional)", deps: ["capture_root"], kind: "collect", budget: { requests: 1, decodedBytes: 1 * MiB } },
  { key: "optional_llm", seq: 80, title: "AI content review (optional)", deps: ["capture_root", "sample_pages"], kind: "collect", budget: null },
  { key: "checks_transport", seq: 100, title: "Transport & security checks", deps: ["capture_root", "fetch_policies", "fetch_discovery", "sample_pages", "sample_assets", "probe_links_trust", "optional_psi", "optional_llm"], kind: "evaluate", budget: null },
  { key: "checks_discovery", seq: 110, title: "SEO, AEO & metadata checks", deps: ["capture_root", "fetch_policies", "fetch_discovery", "sample_pages", "sample_assets", "probe_links_trust", "optional_psi", "optional_llm"], kind: "evaluate", budget: null },
  { key: "checks_experience", seq: 120, title: "Accessibility, trust & CRO checks", deps: ["capture_root", "fetch_policies", "fetch_discovery", "sample_pages", "sample_assets", "probe_links_trust", "optional_psi", "optional_llm"], kind: "evaluate", budget: null },
  { key: "checks_optional", seq: 130, title: "Optional-provider checks", deps: ["optional_psi", "optional_llm"], kind: "evaluate", budget: null },
  { key: "build_deliverables", seq: 140, title: "Building the fix kit", deps: ["checks_transport", "checks_discovery", "checks_experience", "checks_optional"], kind: "materialize", budget: null },
  { key: "finalize", seq: 150, title: "Scoring", deps: ["checks_transport", "checks_discovery", "checks_experience", "checks_optional", "build_deliverables"], kind: "materialize", budget: null },
];

/** Global ceilings. Per-step budgets sum below these on purpose. */
export const SCAN_BUDGET = { requests: 42, decodedBytes: 8 * MiB } as const;

/**
 * Timing margins. The lease MUST outlive the work deadline, or two workers
 * run the same step at the boundary.
 */
export const WORK_DEADLINE_MS = 35_000;
export const PERSIST_RESERVE_MS = 5_000;
export const LEASE_SECONDS = 70;
export const MAX_ATTEMPTS = 3;

export const PART_BYTES_LIMIT = 512 * 1024;
export const SNAPSHOT_BYTES_LIMIT = 1536 * 1024;
export const EVIDENCE_ITEM_BYTES_LIMIT = 2048;
export const EVIDENCE_PER_CHECK_BYTES_LIMIT = 8192;
export const EXCERPT_BYTES_LIMIT = 1024;
