// src/app/api/badge/[filename]/route.ts
//
// GET /api/badge/<uuid>.svg
//
// Routed on `[filename]` rather than `[jobId]` because a dynamic segment does
// not carry a file extension: `/api/badge/[jobId].svg` is a literal path, not a
// pattern. The uuid is parsed out of the filename here and validated.
//
// This endpoint fails closed. A job that is missing, unfinished, ineligible or
// unverified gets the neutral "not verified" badge — never a passing one.

import type { NextRequest } from "next/server";
import { apiError } from "@/contracts/api";
import { isBadgeEligible } from "@/components/report/badge-eligibility";
import { renderBadgeSvg } from "@/components/report/badge-svg";
import { loadReportByJobId } from "@/components/report/report-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FILENAME =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.svg$/i;

function svgResponse(body: string, verified: boolean): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      // The badge is meant to be embedded on the customer's public site.
      "Cache-Control": "public, max-age=300, s-maxage=300",
      "X-Preflight-Badge": verified ? "verified" : "not-verified",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(
  _request: NextRequest,
  context: RouteContext<"/api/badge/[filename]">,
): Promise<Response> {
  const { filename } = await context.params;
  const match = FILENAME.exec(filename);

  if (match === null) {
    return Response.json(
      apiError(
        "BAD_REQUEST",
        "A badge filename must be a scan id followed by .svg.",
        "Example: /api/badge/00000000-0000-4000-8000-000000000000.svg",
      ),
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const jobId = match[1];
  if (jobId === undefined) {
    return Response.json(apiError("BAD_REQUEST", "Malformed badge filename."), {
      status: 400,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  const bundle = await loadReportByJobId(jobId);
  if (bundle === null) {
    return Response.json(
      apiError("NOT_FOUND", "No scan with that id."),
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const verdict = isBadgeEligible(bundle);

  return svgResponse(
    renderBadgeSvg({
      verified: verdict.eligible,
      score: verdict.score,
      coverage: verdict.coverage,
      rulesetSemver: verdict.rulesetSemver,
      verifiedOn: verdict.verifiedOn,
      host: verdict.host,
    }),
    verdict.eligible,
  );
}
