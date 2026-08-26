// GET /api/v1/scan/[id] — poll a scan, and advance it while you are here.
//
// An API caller has no browser pump, so the poll IS the pump: `driveJob` is the
// same one executor the browser and the cron use, given a short budget. That is
// why an integrator who polls every few seconds sees a scan finish, and why one
// who never polls again still gets finished by the cron.
//
// snake_case, because this is the public REST surface documented on /docs/api.
import "server-only";

import type { NextRequest } from "next/server";

import { publicEnv } from "@/contracts/env";
import { PERSIST_RESERVE_MS } from "@/contracts/jobs";
import type { HeadlineStatus, PillarScore } from "@/contracts/ruleset";
import { requireApiKey } from "@/lib/auth";
import { driveJob, reapExpiredLeases } from "@/lib/jobs";
import {
  RATE_LIMITS,
  assertJobId,
  hitRateLimit,
  jsonResponse,
  loadCheckResults,
  rateLimitHeaders,
  requireJob,
  routeHandler,
  numericToNumber,
  tooManyRequests,
} from "@/lib/repo";

export const runtime = "nodejs";
export const maxDuration = 60;

const INVOCATION_BUDGET_MS = 45_000;

export interface V1ScanStatusResponse {
  readonly job_id: string;
  readonly status: string;
  readonly requested_url: string;
  readonly profile: string;
  readonly created_at: string;
  readonly finished_at: string | null;
  readonly done: boolean;
  readonly progress: {
    readonly completed: number;
    readonly total: number;
    readonly steps: readonly {
      readonly key: string;
      readonly status: string;
      readonly duration_ms: number | null;
      readonly error_class: string | null;
    }[];
  };
  readonly score: {
    readonly raw: number;
    readonly displayed: number;
    readonly coverage: number;
    readonly headline_status: HeadlineStatus;
    readonly confirmed_blockers: readonly string[];
    readonly pillars: readonly {
      readonly pillar: string;
      readonly score: number | null;
      readonly coverage: number | null;
    }[];
  } | null;
  readonly report_url: string;
  readonly ruleset: {
    readonly id: string;
    readonly semver: string;
    readonly hash: string;
    readonly evidence_schema: string;
  };
}

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/v1/scan/[id]">,
) {
  return routeHandler(async () => {
    const key = await requireApiKey(request, "scan:read");
    const params = await context.params;
    const jobId = assertJobId(params.id);

    const polls = await hitRateLimit({
      bucket: `v1:status:key:${key.id}`,
      limit: RATE_LIMITS.statusPollsPerHour.limit,
      windowMs: RATE_LIMITS.statusPollsPerHour.windowMs,
    });
    if (!polls.allowed) {
      throw tooManyRequests(
        `This key may poll ${RATE_LIMITS.statusPollsPerHour.limit} times per hour.`,
        polls.retryAfterSeconds,
      );
    }

    // Confirm the job exists before doing any work on it.
    await requireJob(jobId);
    await reapExpiredLeases(jobId);

    const deadline = Date.now() + INVOCATION_BUDGET_MS - PERSIST_RESERVE_MS;
    const driven = await driveJob(jobId, deadline, { skipReap: true });
    const job = await requireJob(jobId);

    // Read back from the canonical table rather than trusting a cached list:
    // the blockers are the reason the headline says BLOCKED.
    const results = await loadCheckResults(jobId);
    const confirmedBlockers = results
      .filter(
        (row) =>
          row.state === "FAIL" && row.severity === "blocker" && row.confirmation === "CONFIRMED",
      )
      .map((row) => row.checkId)
      .sort();

    const base = publicEnv.appUrl.replace(/\/+$/, "");
    const pillars = job.pillarScores as readonly PillarScore[];
    const score =
      job.scoreRaw === null || job.scoreDisplayed === null || job.headlineStatus === null
        ? null
        : {
            raw: job.scoreRaw,
            displayed: job.scoreDisplayed,
            coverage: numericToNumber(job.coverage) ?? 0,
            headline_status: job.headlineStatus,
            confirmed_blockers: confirmedBlockers,
            pillars: pillars.map((pillar) => ({
              pillar: pillar.pillar,
              score: pillar.score,
              coverage: pillar.coverage,
            })),
          };

    const payload: V1ScanStatusResponse = {
      job_id: job.id,
      status: job.status,
      requested_url: job.requestedUrl,
      profile: job.profile,
      created_at: job.createdAt.toISOString(),
      finished_at: job.finishedAt === null ? null : job.finishedAt.toISOString(),
      done: driven.done,
      progress: {
        completed: driven.progress.completed,
        total: driven.progress.total,
        steps: driven.progress.steps.map((step) => ({
          key: step.key,
          status: step.status,
          duration_ms: step.durationMs,
          error_class: step.errorClass,
        })),
      },
      score,
      report_url: `${base}/api/scan/${job.id}/report`,
      ruleset: {
        id: job.rulesetId,
        semver: job.rulesetSemver,
        hash: job.rulesetHash,
        evidence_schema: job.evidenceSchema,
      },
    };
    return jsonResponse(payload, { headers: rateLimitHeaders(polls) });
  });
}
