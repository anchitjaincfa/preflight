// src/components/scan/handoff.ts
//
// The handoff between the page that creates a scan and the live scan screen.
//
// POST /api/scan returns a CreateScanResponse whose runToken is the only
// credential that can pump the job. It must never live in the URL (a URL leaks
// through referrers, screenshots and chat previews), and it must survive a
// refresh — so it lives in sessionStorage, keyed by job id, alongside the share
// token and report URL from the same response.
//
// Whoever calls POST /api/scan writes this record before routing to
// /scan?job=<id>. The scan screen reads it, resumes pumping, and uses the
// report URL when the job finishes.

import type { CreateScanResponse } from "@/contracts/api";

export interface ScanHandoff {
  readonly runToken: string;
  readonly shareToken: string | null;
  readonly reportUrl: string | null;
}

const KEY_PREFIX = "preflight.scan.";

export function handoffKey(jobId: string): string {
  return `${KEY_PREFIX}${jobId}`;
}

/** Call this immediately after POST /api/scan, before routing to /scan. */
export function writeHandoff(created: CreateScanResponse): void {
  storeHandoff(created.jobId, {
    runToken: created.runToken,
    shareToken: created.shareToken,
    reportUrl: created.reportUrl,
  });
}

export function storeHandoff(jobId: string, handoff: ScanHandoff): void {
  try {
    window.sessionStorage.setItem(handoffKey(jobId), JSON.stringify(handoff));
  } catch {
    // Private mode, blocked storage, quota. The scan still runs; this tab just
    // cannot resume it after a refresh, and the UI says so.
  }
}

export function readHandoff(jobId: string): ScanHandoff | null {
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(handoffKey(jobId));
  } catch {
    return null;
  }
  if (raw === null) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    const runToken = record["runToken"];
    if (typeof runToken !== "string" || runToken.length === 0) return null;
    const shareToken = record["shareToken"];
    const reportUrl = record["reportUrl"];
    return {
      runToken,
      shareToken: typeof shareToken === "string" ? shareToken : null,
      reportUrl: typeof reportUrl === "string" ? reportUrl : null,
    };
  } catch {
    return null;
  }
}

export function clearHandoff(jobId: string): void {
  try {
    window.sessionStorage.removeItem(handoffKey(jobId));
  } catch {
    // Nothing to do — a stale record is harmless.
  }
}

/** Where this job's report lives, given whatever handoff we still hold. */
export function reportHref(jobId: string, handoff: ScanHandoff | null): string {
  if (handoff !== null) {
    if (handoff.reportUrl !== null && handoff.reportUrl.startsWith("/")) {
      return handoff.reportUrl;
    }
    if (handoff.shareToken !== null) return `/r/${handoff.shareToken}`;
  }
  return `/r/${jobId}`;
}
