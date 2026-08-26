// src/lib/jobs/snapshot.ts — the runner's view of snapshot assembly.
//
// Assembly itself belongs to A2: `assembleSnapshot` lives in `@/lib/collectors`
// because the parts are its output format, and it alone knows how to rehydrate
// them (DOM anchor rebasing, deduplication, capability derivation). This module
// only supplies the job-side identity that parts cannot carry — the ruleset and
// build identity — and the size guards the contract states in `jobs.ts`.
import "server-only";

import { SNAPSHOT_BYTES_LIMIT } from "@/contracts/jobs";
import type { EvaluationProfile, JobSource } from "@/contracts/jobs";
import type { Capability, ScanSnapshot } from "@/contracts/scanner";
import {
  ALL_CAPABILITIES,
  assembleSnapshot as assembleFromParts,
  canonicalJson,
  type JobDescriptor,
  type SnapshotPart,
} from "@/lib/collectors";
import { utf8Bytes } from "@/lib/scoring";
import { validationFailure } from "./errors";

export { ALL_CAPABILITIES };
export type { SnapshotPart };

/**
 * Everything about a job that the snapshot needs and the parts cannot supply.
 * Read straight off the `scan_jobs` row.
 */
export interface SnapshotJobFacts {
  readonly id: string;
  readonly source: JobSource;
  readonly profile: EvaluationProfile;
  readonly requestedUrl: string;
  readonly normalizedUrl: string;
  readonly host: string;
  readonly createdAt: Date;
  readonly startedAt: Date | null;
  readonly rulesetId: string;
  readonly rulesetSemver: string;
  readonly rulesetHash: string;
  readonly evidenceSchema: string;
  readonly scannerBuildSha: string;
}

/** The collector-side job descriptor. Dates become ISO strings at this seam. */
export function toJobDescriptor(job: SnapshotJobFacts): JobDescriptor {
  return {
    id: job.id,
    source: job.source,
    profile: job.profile,
    requestedUrl: job.requestedUrl,
    createdAt: job.createdAt.toISOString(),
    startedAt: (job.startedAt ?? job.createdAt).toISOString(),
  };
}

/**
 * Rehydrate the snapshot every check reads. A serverless scan keeps nothing in
 * memory between invocations, so this runs on every pump from the persisted
 * parts — which is exactly why the acceptance suite can assert that rehydrated
 * and in-process assembly produce the same canonical bytes.
 */
export function buildSnapshot(
  job: SnapshotJobFacts,
  parts: readonly SnapshotPart[],
): ScanSnapshot {
  return assembleFromParts({
    job: toJobDescriptor(job),
    ruleset: { id: job.rulesetId, semver: job.rulesetSemver, hash: job.rulesetHash },
    scannerBuildSha: job.scannerBuildSha,
    parts,
  });
}

export function snapshotBytes(snapshot: ScanSnapshot): number {
  return utf8Bytes(canonicalJson(snapshot));
}

export function assertSnapshotWithinLimit(snapshot: ScanSnapshot): void {
  const bytes = snapshotBytes(snapshot);
  if (bytes > SNAPSHOT_BYTES_LIMIT) {
    throw validationFailure(
      `Assembled snapshot is ${bytes} bytes, over the ${SNAPSHOT_BYTES_LIMIT}-byte limit.`,
    );
  }
}

/**
 * The capability map the report exposes: capability -> readable state. The
 * report is where a user learns what we could NOT see, so an UNAVAILABLE keeps
 * its reason rather than collapsing to a boolean.
 */
export function describeCapabilities(
  snapshot: ScanSnapshot,
): Readonly<Record<string, string>> {
  const described: Record<string, string> = {};
  for (const capability of ALL_CAPABILITIES as readonly Capability[]) {
    const status = snapshot.capabilities[capability];
    if (status === undefined) continue;
    described[capability] =
      status.state === "AVAILABLE"
        ? "AVAILABLE"
        : status.state === "NOT_APPLICABLE"
          ? `NOT_APPLICABLE: ${status.reason}`
          : `UNAVAILABLE: ${status.reason}`;
  }
  return described;
}
