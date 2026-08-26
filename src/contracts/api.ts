// src/contracts/api.ts — foundation-owned. Route payloads. Both the route handler
// and its client MUST import these. COMMANDMENT 7: never change a shape here.
import type { CheckState, EvidenceMode, Pillar, Severity } from "@/contracts/scanner";
import type { EvaluationProfile, JobSource, JobStatus, StepKey, StepStatus } from "@/contracts/jobs";
import type { HeadlineStatus, PillarScore } from "@/contracts/ruleset";

/** Every error response in the app uses exactly this envelope. */
export interface ApiError {
  readonly error: {
    readonly code: ApiErrorCode;
    readonly message: string;
    readonly detail?: string;
  };
}

export type ApiErrorCode =
  | "BAD_REQUEST"
  | "INVALID_URL"
  | "TARGET_NOT_ALLOWED"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "CONFLICT"
  | "DATABASE_UNAVAILABLE"
  | "INTERNAL";

export function apiError(code: ApiErrorCode, message: string, detail?: string): ApiError {
  return { error: detail === undefined ? { code, message } : { code, message, detail } };
}

/** POST /api/scan */
export interface CreateScanRequest {
  readonly url: string;
  readonly profile?: EvaluationProfile;
  readonly source?: JobSource;
}
export interface CreateScanResponse {
  readonly jobId: string;
  readonly runToken: string;
  readonly shareToken: string;
  readonly statusUrl: string;
  readonly stepUrl: string;
  readonly reportUrl: string;
}

/** POST /api/scan/[id]/step — the pump. Auth: x-run-token header. */
export interface StepResponse {
  readonly jobId: string;
  readonly status: JobStatus;
  readonly ranStep: StepKey | null;
  readonly stepStatus: StepStatus | null;
  readonly durationMs: number | null;
  readonly remaining: number;
  readonly done: boolean;
  readonly progress: ScanProgress;
}

/** GET /api/scan/[id]/status */
export interface ScanProgress {
  readonly jobId: string;
  readonly status: JobStatus;
  readonly requestedUrl: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly completed: number;
  readonly total: number;
  readonly steps: readonly {
    readonly key: StepKey;
    readonly title: string;
    readonly status: StepStatus;
    readonly durationMs: number | null;
    readonly errorClass: string | null;
  }[];
}

/** GET /api/scan/[id]/report — auth: run token, share token, or operator session. */
export interface ReportResponse {
  readonly job: {
    readonly id: string;
    readonly requestedUrl: string;
    readonly finalUrl: string | null;
    readonly host: string;
    readonly status: JobStatus;
    readonly profile: EvaluationProfile;
    readonly createdAt: string;
    readonly finishedAt: string | null;
    readonly demo: boolean;
  };
  readonly ruleset: {
    readonly id: string;
    readonly semver: string;
    readonly hash: string;
    readonly evidenceSchema: string;
    readonly scannerBuildSha: string;
  };
  readonly score: {
    readonly raw: number;
    readonly displayed: number;
    readonly coverage: number;
    readonly headlineStatus: HeadlineStatus;
    readonly confirmedBlockers: readonly string[];
    readonly pillars: readonly PillarScore[];
  } | null;
  readonly stack: StackFingerprint;
  readonly findings: readonly ReportFinding[];
  readonly manualTasks: readonly ManualTask[];
  readonly artifacts: readonly ArtifactSummary[];
  readonly fixPrompts: readonly FixPromptSummary[];
  readonly capabilities: Readonly<Record<string, string>>;
}

export interface ReportFinding {
  readonly checkId: string;
  readonly pillar: Pillar;
  readonly severity: Severity;
  readonly state: CheckState;
  readonly confirmation: "CONFIRMED" | "INFERRED" | null;
  readonly evidenceMode: EvidenceMode;
  readonly title: string;
  readonly summary: string;
  readonly whyItMatters: string;
  readonly evidence: readonly {
    readonly kind: string;
    readonly label: string;
    readonly observed: unknown;
    readonly expected: unknown;
    readonly locator: string | null;
    readonly excerpt: string | null;
  }[];
  readonly sampling: {
    readonly unit: string;
    readonly selected: number;
    readonly completed: number;
    readonly populationTotal: number | null;
    readonly truncated: boolean;
    readonly note: string;
  } | null;
  readonly gate: { readonly reason: string; readonly unmet: readonly string[] } | null;
  readonly notApplicableReason: string | null;
  readonly fix: {
    readonly summary: string;
    readonly effort: "XS" | "S" | "M" | "L";
    readonly precheck: readonly string[];
    readonly apply: readonly string[];
    readonly verify: readonly string[];
    readonly rollback: readonly string[];
    readonly artifactKinds: readonly string[];
  } | null;
}

export interface ManualTask {
  readonly key: string;
  readonly pillar: Pillar;
  readonly title: string;
  readonly instructions: string;
  readonly expected: string;
  readonly status: "todo" | "pass" | "fail" | "skipped";
  readonly note: string | null;
}

export interface ArtifactSummary {
  readonly kind: string;
  readonly filename: string;
  readonly language: string;
  readonly content: string;
  readonly additive: boolean;
  readonly precheck: string;
  readonly apply: string;
  readonly verify: string;
  readonly rollback: string;
  readonly notes: string | null;
}

export interface FixPromptSummary {
  readonly checkId: string;
  readonly builder: BuilderId;
  readonly prompt: string;
}

export type BuilderId =
  | "lovable" | "v0" | "bolt" | "replit" | "framer"
  | "webflow" | "base44" | "cursor" | "generic";

export interface StackFingerprint {
  readonly builder: BuilderId | null;
  readonly confidence: "high" | "medium" | "low" | "none";
  readonly signals: readonly string[];
  readonly host: "vercel" | "netlify" | "cloudflare" | "aws" | "other" | "unknown";
}

/** GET /api/compare?a=&b= */
export interface CompareResponse {
  readonly comparable: boolean;
  readonly reason: string | null;
  readonly a: CompareSide;
  readonly b: CompareSide;
  readonly deltas: readonly {
    readonly pillar: Pillar;
    readonly from: number | null;
    readonly to: number | null;
    readonly delta: number | null;
  }[];
  readonly resolved: readonly string[];
  readonly regressed: readonly string[];
}
export interface CompareSide {
  readonly jobId: string;
  readonly url: string;
  readonly score: number | null;
  readonly coverage: number | null;
  readonly headlineStatus: HeadlineStatus | null;
  readonly finishedAt: string | null;
}

/** POST /api/orders */
export type PackageId = "audit" | "launch" | "pro" | "monitoring";

export const PACKAGES: Readonly<Record<PackageId, {
  readonly id: PackageId;
  readonly name: string;
  readonly priceCents: number;
  readonly cadence: "once" | "monthly";
  readonly slaHours: number | null;
  readonly summary: string;
  readonly includes: readonly string[];
}>> = {
  audit: {
    id: "audit", name: "Launch Audit", priceCents: 19700, cadence: "once", slaHours: 24,
    summary: "The full report, the fix plan and the fix kit. You apply the fixes.",
    includes: [
      "Full launch readiness report",
      "Prioritised fix plan with evidence",
      "Fix kit: robots, sitemap, llms.txt, schema, headers, meta",
      "Copy-paste fix prompts for your builder",
      "Manual review checklist",
    ],
  },
  launch: {
    id: "launch", name: "48-Hour Launch Package", priceCents: 49700, cadence: "once", slaHours: 48,
    summary: "Everything in the audit, applied for you, verified by a second scan.",
    includes: [
      "Everything in Launch Audit",
      "We apply every fix for you",
      "Custom domain, redirects and SSL verified",
      "Analytics and Search Console wired up",
      "Before/after rescan proof",
      "Launch Ready badge once verified",
    ],
  },
  pro: {
    id: "pro", name: "Launch Pro", priceCents: 99700, cadence: "once", slaHours: 48,
    summary: "The launch package plus conversion and AEO work on your top pages.",
    includes: [
      "Everything in the 48-Hour Launch Package",
      "AEO/GEO optimisation for AI answer engines",
      "Structured data for your key entities",
      "Conversion review of your top 3 pages",
      "30 days of monitoring included",
    ],
  },
  monitoring: {
    id: "monitoring", name: "Monitoring", priceCents: 9700, cadence: "monthly", slaHours: null,
    summary: "We keep scanning after launch and tell you when something regresses.",
    includes: [
      "Scheduled rescans",
      "Regression alerts with the delta",
      "Score history",
      "Badge stays current",
    ],
  },
};

export interface CreateOrderRequest {
  readonly package: PackageId;
  readonly siteUrl: string;
  readonly customerName: string;
  readonly customerEmail: string;
  readonly notes?: string;
  readonly jobId?: string;
}
export interface CreateOrderResponse {
  readonly orderId: string;
  readonly portalToken: string;
  readonly portalUrl: string;
  readonly slaDueAt: string;
  readonly demo: true;
}
