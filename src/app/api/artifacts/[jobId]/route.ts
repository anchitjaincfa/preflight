// src/app/api/artifacts/[jobId]/route.ts
//
// GET /api/artifacts/[jobId] — the fix-kit manifest for one scan.
//
// Returns the manifest, the README that goes into the archive, and the artifact
// contents, so a client can assemble the ZIP without a second round trip. The
// archive itself is built in the browser (jszip) by the report's FixKit
// component; nothing here streams a binary.
//
// Auth matrix, in order of precedence — identical to GET /api/scan/[id]/report,
// and deliberately built from the same repo helpers rather than a wrapper of its
// own, so the two routes can never drift apart:
//   x-run-token     the person who started the scan
//   x-share-token   someone they shared it with
//   operator cookie an operator in the console
//
// A fix kit describes everything we found wrong with a site, so it is never
// cached by a shared proxy: `Cache-Control: private, no-store`.
import "server-only";

import type { NextRequest } from "next/server";

import type { ArtifactSummary } from "@/contracts/api";
import { getOperatorSession, unauthorized } from "@/lib/auth";
import {
  PRIVATE_CACHE_HEADERS,
  assertJobId,
  jsonResponse,
  loadArtifacts,
  requireJob,
  routeHandler,
  verifyRunToken,
  verifyShareToken,
} from "@/lib/repo";
import {
  archiveName,
  buildArtifactManifest,
  fixKitReadme,
  type ArtifactManifest,
} from "@/lib/artifacts";

export const runtime = "nodejs";

/** The payload of this route. Not a foundation contract — local to the fix kit. */
export interface ArtifactKitResponse {
  readonly jobId: string;
  readonly host: string;
  readonly demo: boolean;
  readonly archiveName: string;
  readonly manifest: ArtifactManifest;
  readonly readme: string;
  readonly artifacts: readonly ArtifactSummary[];
}

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/artifacts/[jobId]">,
) {
  return routeHandler(async () => {
    const params = await context.params;
    const jobId = assertJobId(params.jobId);
    const job = await requireJob(jobId);

    const authorized =
      verifyRunToken(job, request.headers.get("x-run-token")) ||
      verifyShareToken(job, request.headers.get("x-share-token")) ||
      (await getOperatorSession()) !== null;
    if (!authorized) {
      throw unauthorized(
        "This fix kit requires its run token, a share token, or an operator session.",
      );
    }

    const rows = await loadArtifacts(jobId);

    // Total, stable order — the manifest must not shuffle between two reads of
    // the same scan, or the ZIP the user downloads twice is not the same ZIP.
    const ordered = [...rows].sort((a, b) =>
      a.ordering === b.ordering ? a.filename.localeCompare(b.filename) : a.ordering - b.ordering,
    );

    const artifacts: readonly ArtifactSummary[] = ordered.map((row) => ({
      kind: row.kind,
      filename: row.filename,
      language: row.language,
      content: row.content,
      additive: row.additive,
      precheck: row.precheck,
      apply: row.apply,
      verify: row.verify,
      rollback: row.rollback,
      notes: row.notes,
    }));

    const payload: ArtifactKitResponse = {
      jobId: job.id,
      host: job.host,
      demo: job.demo,
      archiveName: archiveName(job.host),
      manifest: buildArtifactManifest({
        jobId: job.id,
        host: job.host,
        demo: job.demo,
        artifacts,
      }),
      readme: fixKitReadme(job.host, artifacts, job.demo),
      artifacts,
    };

    return jsonResponse(payload, { headers: PRIVATE_CACHE_HEADERS });
  });
}
