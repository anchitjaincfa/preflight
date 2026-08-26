// src/lib/jobs/adapters.ts — the seams between the runner and the step owners.
//
// The runner is the ONE executor for every producer, so it calls into three
// modules owned by other agents: collectors (A2), the check registry
// (integrator) and the artifact builder (A10). All three are imported by path,
// as the brief requires, and none is stubbed here.
//
// A2 has landed, so collection is a direct, fully typed call. The registry and
// the artifact builder have not, so those two are read through a narrow
// structural view with a little runtime probing — when a sibling's entrypoint
// names an export slightly differently, the failure should be a legible message
// on one step rather than a compile error that takes down the application.
import "server-only";

import * as registryModule from "@/lib/checks/registry";
import * as artifactsModule from "@/lib/artifacts";

import type { StepKey } from "@/contracts/jobs";
import type { CheckDefinition, CheckResult, ScanSnapshot } from "@/contracts/scanner";
import type { DeliverableBundle } from "@/lib/repo";
import { internalFailure } from "./errors";
import type { SnapshotJobFacts } from "./snapshot";

/* -------------------------------------------------------------------------- */
/* Check registry                                                              */
/* -------------------------------------------------------------------------- */

const REGISTRY_LIST_EXPORTS = ["CHECKS", "ALL_CHECKS", "checkRegistry", "registry"] as const;
const REGISTRY_BY_STEP_EXPORTS = ["checksForStep", "getChecksForStep"] as const;

/**
 * Which pillars each evaluation step owns. Used only when the registry does not
 * publish its own step mapping; it mirrors the step titles in `jobs.ts` —
 * transport & security, SEO/AEO/metadata, accessibility/trust/CRO, optional.
 */
const PILLARS_BY_STEP: Readonly<Record<string, readonly string[]>> = {
  checks_transport: ["security", "infrastructure"],
  checks_discovery: ["seo", "metadata", "aeo"],
  checks_experience: ["a11y", "mobile", "cro", "trust", "analytics", "stack"],
  checks_optional: ["performance"],
};

export function allChecks(): readonly CheckDefinition[] {
  const module = registryModule as unknown as Record<string, unknown>;
  for (const name of REGISTRY_LIST_EXPORTS) {
    const candidate = module[name];
    if (Array.isArray(candidate)) return candidate as readonly CheckDefinition[];
  }
  throw internalFailure(
    `@/lib/checks/registry exports none of: ${REGISTRY_LIST_EXPORTS.join(", ")}.`,
  );
}

export function checksForStep(step: StepKey): readonly CheckDefinition[] {
  const module = registryModule as unknown as Record<string, unknown>;
  for (const name of REGISTRY_BY_STEP_EXPORTS) {
    const candidate = module[name];
    if (typeof candidate === "function") {
      const result = (candidate as (key: StepKey) => unknown)(step);
      if (Array.isArray(result)) return result as readonly CheckDefinition[];
    }
  }
  const pillars = PILLARS_BY_STEP[step];
  if (pillars === undefined) return [];
  return allChecks().filter((check) => pillars.includes(check.pillar));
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

const ARTIFACT_EXPORTS = ["buildDeliverables", "buildFixKit", "build"] as const;

export function resolveDeliverableBuilder(): DeliverableFn {
  const module = artifactsModule as unknown as Record<string, unknown>;
  for (const name of ARTIFACT_EXPORTS) {
    const candidate = module[name];
    if (typeof candidate === "function") return candidate as DeliverableFn;
  }
  throw internalFailure(`@/lib/artifacts exports none of: ${ARTIFACT_EXPORTS.join(", ")}.`);
}
