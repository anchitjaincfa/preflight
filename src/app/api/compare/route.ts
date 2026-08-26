// GET /api/compare?a=&b= — the delta between two scans, or an honest refusal.
//
// The refusal path matters more than the happy path. If the ruleset moved
// between two scans, the difference in their scores is OUR change, not the
// site's, and reporting it as progress would be a lie. Same for a profile
// change, a different evidence schema, an unfinished scan or two different
// hosts.
import "server-only";

import type { NextRequest } from "next/server";

import type { CompareResponse } from "@/contracts/api";
import type { PillarScore } from "@/contracts/ruleset";
import {
  badRequest,
  isUuid,
  jsonResponse,
  loadScorableResults,
  notFound,
  numericToNumber,
  requireJob,
  routeHandler,
} from "@/lib/repo";
import { compareScans, type ComparableScan } from "@/lib/scoring";

export const runtime = "nodejs";
export const maxDuration = 60;

async function loadSide(jobId: string): Promise<ComparableScan> {
  const job = await requireJob(jobId);
  return {
    jobId: job.id,
    url: job.requestedUrl,
    host: job.host,
    status: job.status,
    finishedAt: job.finishedAt === null ? null : job.finishedAt.toISOString(),
    rulesetHash: job.rulesetHash,
    profile: job.profile,
    evidenceSchema: job.evidenceSchema,
    score: job.scoreDisplayed,
    coverage: numericToNumber(job.coverage),
    headlineStatus: job.headlineStatus,
    pillars: job.pillarScores as readonly PillarScore[],
    results: await loadScorableResults(job.id),
  };
}

export async function GET(request: NextRequest) {
  return routeHandler(async () => {
    // Next 16: searchParams on NextRequest.nextUrl is synchronous.
    const a = request.nextUrl.searchParams.get("a");
    const b = request.nextUrl.searchParams.get("b");
    if (a === null || b === null) throw badRequest("Two scan ids are required: ?a=&b=");
    if (!isUuid(a) || !isUuid(b)) throw notFound("No such scan.");

    const [earlier, later] = await Promise.all([loadSide(a), loadSide(b)]);
    const payload: CompareResponse = compareScans(earlier, later);
    return jsonResponse(payload);
  });
}
