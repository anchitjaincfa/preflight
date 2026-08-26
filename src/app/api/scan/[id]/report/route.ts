// GET /api/scan/[id]/report — the report payload.
//
// Auth matrix, in order of precedence:
//   x-run-token    the person who started the scan
//   x-share-token  someone they shared it with
//   operator cookie an operator in the console
//
// A report contains everything we observed about a site, so it is never cached
// by a shared proxy: `Cache-Control: private, no-store`.
import "server-only";

import type { NextRequest } from "next/server";

import type { ReportResponse } from "@/contracts/api";
import { getOperatorSession, unauthorized } from "@/lib/auth";
import { buildSnapshot, describeCapabilities } from "@/lib/jobs";
import {
  PRIVATE_CACHE_HEADERS,
  assertJobId,
  buildReportResponse,
  jsonResponse,
  loadArtifacts,
  loadCheckResults,
  loadFixPrompts,
  loadManualTasks,
  loadSnapshotParts,
  requireJob,
  routeHandler,
  verifyRunToken,
  verifyShareToken,
} from "@/lib/repo";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/scan/[id]/report">,
) {
  return routeHandler(async () => {
    const params = await context.params;
    const jobId = assertJobId(params.id);
    const job = await requireJob(jobId);

    const authorized =
      verifyRunToken(job, request.headers.get("x-run-token")) ||
      verifyShareToken(job, request.headers.get("x-share-token")) ||
      (await getOperatorSession()) !== null;
    if (!authorized) {
      throw unauthorized("This report requires its run token, a share token, or an operator session.");
    }

    const [results, artifacts, fixPrompts, manualTasks, parts] = await Promise.all([
      loadCheckResults(jobId),
      loadArtifacts(jobId),
      loadFixPrompts(jobId),
      loadManualTasks(jobId),
      loadSnapshotParts(jobId),
    ]);

    // The capability map is what lets the report say what it could NOT see, so
    // it is rebuilt from the same parts the checks were evaluated against.
    const snapshot = buildSnapshot(
      {
        id: job.id,
        source: job.source,
        profile: job.profile,
        requestedUrl: job.requestedUrl,
        normalizedUrl: job.normalizedUrl,
        host: job.host,
        createdAt: job.createdAt,
        startedAt: job.startedAt,
        rulesetId: job.rulesetId,
        rulesetSemver: job.rulesetSemver,
        rulesetHash: job.rulesetHash,
        evidenceSchema: job.evidenceSchema,
        scannerBuildSha: job.scannerBuildSha,
      },
      parts,
    );

    const payload: ReportResponse = buildReportResponse({
      job,
      results,
      artifacts,
      fixPrompts,
      manualTasks,
      capabilities: describeCapabilities(snapshot),
      finalUrl: snapshot.target.finalUrl,
    });
    return jsonResponse(payload, { headers: PRIVATE_CACHE_HEADERS });
  });
}
