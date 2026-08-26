// POST /api/scan/[id]/email — attach a contact address to a scan.
//
// HONESTY NOTE: this deployment has no email provider configured, and inventing
// one would be exactly the kind of dead control the contract forbids. So this
// endpoint does the real thing it can do — it stores the address on the job so
// an operator sees it in the console — and says plainly that nothing was sent.
// The response never claims delivery.
import "server-only";

import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";

import { getOperatorSession, unauthorized } from "@/lib/auth";
import { getDb } from "@/db/client";
import { scanJobs } from "@/db/schema";
import {
  assertJobId,
  badRequest,
  clientIp,
  enforceRateLimit,
  jsonResponse,
  readJson,
  requireJob,
  routeHandler,
  verifyRunToken,
  verifyShareToken,
} from "@/lib/repo";

export const runtime = "nodejs";
export const maxDuration = 60;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface ScanEmailResponse {
  readonly jobId: string;
  readonly email: string;
  /** The address is on the job row and visible in the operator console. */
  readonly saved: true;
  /** No mail provider is configured in this deployment. We do not pretend. */
  readonly sent: false;
  readonly note: string;
}

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/scan/[id]/email">,
) {
  return routeHandler(async () => {
    const params = await context.params;
    const jobId = assertJobId(params.id);
    const job = await requireJob(jobId);

    const authorized =
      verifyRunToken(job, request.headers.get("x-run-token")) ||
      verifyShareToken(job, request.headers.get("x-share-token")) ||
      (await getOperatorSession()) !== null;
    if (!authorized) throw unauthorized("This scan requires its run token.");

    await enforceRateLimit(
      { bucket: `email:${clientIp(request)}`, limit: 10, windowMs: 60 * 60 * 1000 },
      "Too many requests. Try again shortly.",
    );

    const body = await readJson(request);
    const email = body["email"];
    if (typeof email !== "string" || email.length > 254 || !EMAIL_RE.test(email.trim())) {
      throw badRequest("That does not look like an email address.");
    }
    const normalized = email.trim().toLowerCase();

    const db = getDb();
    await db.update(scanJobs).set({ contactEmail: normalized }).where(eq(scanJobs.id, jobId));

    const payload: ScanEmailResponse = {
      jobId,
      email: normalized,
      saved: true,
      sent: false,
      note:
        "Saved to this scan. No mail provider is configured in this deployment, so nothing " +
        "has been emailed — keep the report link.",
    };
    return jsonResponse(payload);
  });
}
