// src/lib/ops/scan-bridge.ts — the ONE place the console asks for a scan.
//
// Lead Radar and the monitors screen both need to create scan jobs, but the job
// runner belongs to agent A6. Rather than reach into another agent's internals,
// this calls the foundation-contracted `POST /api/scan` on our own origin using
// the `CreateScanRequest` / `CreateScanResponse` payloads from `@/contracts/api`.
// The target URL is never fetched here — only our own API is called, so
// COMMANDMENT 12 (only the SafeFetcher touches a scan target) still holds.
//
// If the integrator would rather call the runner directly, this file is the
// only thing that has to change.
import "server-only";

import type {
  ApiError,
  CreateScanRequest,
  CreateScanResponse,
} from "@/contracts/api";
import { publicEnv } from "@/contracts/env";
import type { EvaluationProfile, JobSource } from "@/contracts/jobs";
import { checkTargetUrl } from "@/lib/ops/url";

export interface ScanTicket {
  readonly ok: true;
  readonly jobId: string;
  /** The shareable report URL the API minted. Safe to paste to a prospect. */
  readonly reportUrl: string;
}
export interface ScanRefusal {
  readonly ok: false;
  readonly reason: string;
}
export type ScanEnqueueResult = ScanTicket | ScanRefusal;

/** Hard ceiling on how many scans one console action may create. */
export const MAX_SCANS_PER_ACTION = 25;

function isApiError(value: unknown): value is ApiError {
  return (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof (value as { error: unknown }).error === "object"
  );
}

/**
 * Enqueue one scan. Returns a refusal instead of throwing so a bad row in a
 * lead CSV degrades to a visible reason rather than failing the whole batch.
 * Never call this while holding a transaction (COMMANDMENT 15).
 */
export async function enqueueScan(input: {
  readonly url: string;
  readonly source: JobSource;
  readonly profile?: EvaluationProfile;
}): Promise<ScanEnqueueResult> {
  const checked = checkTargetUrl(input.url);
  if (!checked.ok) {
    return { ok: false, reason: checked.reason };
  }

  const payload: CreateScanRequest = {
    url: checked.url,
    source: input.source,
    ...(input.profile === undefined ? {} : { profile: input.profile }),
  };

  let response: Response;
  try {
    response = await fetch(new URL("/api/scan", publicEnv.appUrl), {
      method: "POST",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        // Same-origin marker: the scan route rejects cross-site mutations.
        origin: publicEnv.appUrl,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    return { ok: false, reason: "The scan service did not accept the request." };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const reason = isApiError(body)
      ? body.error.message
      : `The scan service returned ${response.status}.`;
    return { ok: false, reason };
  }

  const created = body as Partial<CreateScanResponse> | null;
  if (
    created === null ||
    typeof created.jobId !== "string" ||
    typeof created.reportUrl !== "string"
  ) {
    return { ok: false, reason: "The scan service returned an unexpected payload." };
  }

  return { ok: true, jobId: created.jobId, reportUrl: created.reportUrl };
}
