// src/lib/jobs/adapters.ts — the seams between the runner and the step owners.
//
// The runner is the ONE executor for every producer, so it calls into three
// modules owned by other agents: collectors (A2), the check registry
// (integrator) and the artifact builder (A10).
//
// This file previously probed for export names at runtime, because the registry
// and the artifact builder had not landed when it was written. All three have
// now landed, so the seams are direct, fully typed calls — the probing was
// silently wrong (it looked for CHECKS/ALL_CHECKS/checkRegistry/registry and
// buildDeliverables/buildFixKit/build; the real exports are `allChecks` and
// `generateArtifacts`) and turned every scan into an opaque INTERNAL.
import "server-only";

import type { StepKey } from "@/contracts/jobs";
import type { BuilderId, FixPromptSummary, ArtifactSummary } from "@/contracts/api";
import type { CheckDefinition, CheckResult, ScanSnapshot } from "@/contracts/scanner";
import {
  allChecks as registeredChecks,
  checksForStep as registryChecksForStep,
  type CHECK_GROUPS,
} from "@/lib/checks/registry";
import { generateArtifacts } from "@/lib/artifacts";
import { buildFixPrompts, builderForStack } from "@/lib/prompts";
import { fingerprintStack } from "@/lib/checks/experience";
import { toReportFinding, type DeliverableBundle } from "@/lib/repo";
import type { SnapshotJobFacts } from "./snapshot";

/* -------------------------------------------------------------------------- */
/* Check registry                                                              */
/* -------------------------------------------------------------------------- */

export function allChecks(): readonly CheckDefinition[] {
  return registeredChecks;
}

/** Evaluation steps map 1:1 onto the registry's groups. */
const EVALUATION_STEPS = new Set<string>([
  "checks_transport",
  "checks_discovery",
  "checks_experience",
  "checks_optional",
]);

export function checksForStep(step: StepKey): readonly CheckDefinition[] {
  if (!EVALUATION_STEPS.has(step)) return [];
  return registryChecksForStep(step as keyof typeof CHECK_GROUPS);
}

/* -------------------------------------------------------------------------- */
/* Artifacts / fix kit                                                         */
/* -------------------------------------------------------------------------- */

export interface DeliverableInput {
  readonly job: SnapshotJobFacts;
  readonly snapshot: ScanSnapshot;
  readonly results: readonly CheckResult[];
}

type DeliverableFn = (
  input: DeliverableInput,
) => Promise<Partial<DeliverableBundle>> | Partial<DeliverableBundle>;

/**
 * Build the fix kit for one job.
 *
 * `GeneratedArtifact extends ArtifactSummary`, so artifacts pass straight
 * through. Fix prompts need report-shaped findings, and the mapping from a
 * stored check result to a `ReportFinding` already exists in the repo layer —
 * reusing it keeps the prompt text identical to what the report renders.
 *
 * The builder dialect is chosen from the stack fingerprint, which only tailors
 * at HIGH confidence and otherwise returns `generic`. Guessing "this is a
 * Lovable site" and being wrong produces a prompt the reader cannot act on.
 */
export function resolveDeliverableBuilder(): DeliverableFn {
  return ({ snapshot, results }) => {
    const artifacts: readonly ArtifactSummary[] = generateArtifacts(snapshot, results);

    const findings = results.map((result) =>
      toReportFinding(result as unknown as Parameters<typeof toReportFinding>[0]),
    );
    const builder: BuilderId = builderForStack(fingerprintStack(snapshot));
    const fixPrompts: readonly FixPromptSummary[] = buildFixPrompts(findings, builder);

    return { artifacts, fixPrompts };
  };
}
