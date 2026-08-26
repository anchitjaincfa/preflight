// src/app/api/artifacts/[jobId]/route.ts
//
// GET /api/artifacts/[jobId] — the fix-kit manifest for one scan.
//
// Returns the manifest, the README that goes in the archive, and the artifact
// contents, so a client can assemble the ZIP without a second round trip. The
// archive itself is built in the browser (jszip) by the report's FixKit
// component; nothing here streams a binary.
//
// Auth is the same matrix as the report: the run token that created the scan,
// the share token that was handed out with it, or a signed-in operator. There is
// no unauthenticated path — a job id alone is not a capability.

import "server-only";

import { eq } from "drizzle-orm";

import { apiError, type ApiError, type ArtifactSummary } from "@/contracts/api";
import { db, hasDb, isDatabaseUnavailable } from "@/db/client";
import { artifacts as artifactsTable, scanJobs } from "@/db/schema";
import {
  archiveName,
  buildArtifactManifest,
  fixKitReadme,
  type ArtifactManifest,
} from "@/lib/artifacts";
// Shipped by the platform agent (A6). Resolves the run token header, the share
// token and the operator session cookie against this job, and returns null when
// none of them grants access. See the handoff note on this file.
import { authorizeJobAccess } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function fail(status: number, body: ApiError): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

export async function GET(
  request: Request,
  context: RouteContext<"/api/artifacts/[jobId]">,
): Promise<Response> {
  const { jobId } = await context.params;

  if (typeof jobId !== "string" || !UUID.test(jobId)) {
    return fail(400, apiError("BAD_REQUEST", "That is not a valid scan id."));
  }

  if (!hasDb()) {
    return fail(
      503,
      apiError("DATABASE_UNAVAILABLE", "The database is not configured for this deployment."),
    );
  }

  try {
    const grant = await authorizeJobAccess(request, jobId);
    if (grant === null) {
      return fail(
        401,
        apiError(
          "UNAUTHORIZED",
          "This fix kit needs the run token from the scan, its share link, or an operator session.",
        ),
      );
    }

    const jobs = await db
      .select({
        id: scanJobs.id,
        host: scanJobs.host,
        demo: scanJobs.demo,
      })
      .from(scanJobs)
      .where(eq(scanJobs.id, jobId))
      .limit(1);

    const job = jobs[0];
    if (job === undefined) {
      return fail(404, apiError("NOT_FOUND", "We have no scan with that id."));
    }

    const rows = await db
      .select()
      .from(artifactsTable)
      .where(eq(artifactsTable.jobId, jobId));

    // Total, stable order — the manifest must not shuffle between two reads of
    // the same scan, or the ZIP the user downloads twice is not the same ZIP.
    const ordered = [...rows].sort((a, b) =>
      a.ordering === b.ordering ? a.filename.localeCompare(b.filename) : a.ordering - b.ordering,
    );

    const summaries: readonly ArtifactSummary[] = ordered.map((row) => ({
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
        artifacts: summaries,
      }),
      readme: fixKitReadme(job.host, summaries, job.demo),
      artifacts: summaries,
    };

    return Response.json(payload, {
      status: 200,
      // A capability token in the URL or a header must never be cached by a
      // shared cache, and the kit changes whenever the scan is re-materialised.
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (isDatabaseUnavailable(error)) {
      return fail(503, error.payload);
    }
    // COMMANDMENT 17: a typed error, never a bare 500 with a stack trace.
    return fail(
      500,
      apiError("INTERNAL", "We could not assemble the fix kit for that scan."),
    );
  }
}
