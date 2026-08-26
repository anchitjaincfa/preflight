// src/lib/collectors/index.ts
//
// Public entrypoint for the collection layer. The job runner (A6) imports from
// here and nowhere else inside src/lib/collectors.

import { STEP_GRAPH } from "@/contracts/jobs";
import type { StepKey } from "@/contracts/jobs";
import { stepCapabilitiesUnavailable } from "./capabilities";
import { collectRoot } from "./capture-root";
import { collectDiscovery } from "./fetch-discovery";
import { collectPolicies } from "./fetch-policies";
import { collectLlm } from "./optional-llm";
import { collectPsi } from "./optional-psi";
import { collectLinksAndTrust } from "./probe-links-trust";
import { collectAssetSample } from "./sample-assets";
import { collectPageSample } from "./sample-pages";
import { enforcePartLimit } from "./assemble";
import type { Collector, CollectorContext, SnapshotPart, StepBudgetSpec } from "./types";
import { collectionError, makePart } from "./util";

export { assembleSnapshot, canonicalJson, snapshotHash, enforcePartLimit } from "./assemble";
export {
  ALL_CAPABILITIES,
  STEP_CAPABILITIES,
  deriveCapabilities,
  isAvailable,
} from "./capabilities";
export { parseHtml, DOM_CAPS, SPA_THRESHOLDS } from "./parse";
export { PART_SCHEMA_VERSION } from "./types";
export type {
  Clock,
  Collector,
  CollectorContext,
  CollectorSecrets,
  Inventory,
  InventoryAsset,
  InventoryUrl,
  JobDescriptor,
  PartStatus,
  ResourceSlot,
  SnapshotPart,
  StepBudgetSpec,
  TargetFacts,
} from "./types";
export {
  MAX_SUBRESOURCE_HOSTS,
  effectiveOrigin,
  partStatusFor,
  subresourceHostnames,
  sumPartBudgets,
  systemClock,
} from "./util";

export const COLLECTORS: Readonly<Partial<Record<StepKey, Collector>>> = {
  capture_root: collectRoot,
  fetch_policies: collectPolicies,
  fetch_discovery: collectDiscovery,
  sample_pages: collectPageSample,
  sample_assets: collectAssetSample,
  probe_links_trust: collectLinksAndTrust,
  optional_psi: collectPsi,
  optional_llm: collectLlm,
};

export function collectorFor(stepKey: StepKey): Collector | null {
  return COLLECTORS[stepKey] ?? null;
}

/** This step's request/byte allocation, straight from the frozen STEP_GRAPH. */
export function stepBudgetFor(stepKey: StepKey): StepBudgetSpec | null {
  const spec = STEP_GRAPH.find((entry) => entry.key === stepKey);
  return spec?.budget ?? null;
}

/**
 * Run a collection step. A collector must never propagate an exception into the
 * job runner: an internal failure becomes a `failed` part whose capabilities
 * are UNAVAILABLE, so dependent checks finish honestly as UNKNOWN
 * (COMMANDMENT 17). The part is also brought under `PART_BYTES_LIMIT` here, so
 * every caller gets a persistable part.
 */
export async function runCollector(ctx: CollectorContext): Promise<SnapshotPart> {
  const collector = collectorFor(ctx.stepKey);
  const startedAt = ctx.clock.nowIso();

  if (collector === null) {
    return makePart({
      stepKey: ctx.stepKey,
      status: "skipped",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: stepCapabilitiesUnavailable(ctx.stepKey, "NOT_COLLECTED", null),
      notes: [`no collector is registered for step ${ctx.stepKey}`],
    });
  }

  try {
    return enforcePartLimit(await collector(ctx));
  } catch (error) {
    const owned = stepCapabilitiesUnavailable(ctx.stepKey, "UPSTREAM_STEP_FAILED", null);
    const capability = owned[0]?.capability ?? "http.root";
    const err = collectionError({
      stepKey: ctx.stepKey,
      capability,
      cls: "INTERNAL",
      safeMessage: `collector threw: ${error instanceof Error ? error.name : "unknown"}`,
      url: null,
      retryable: true,
    });
    return makePart({
      stepKey: ctx.stepKey,
      status: "failed",
      startedAt,
      finishedAt: ctx.clock.nowIso(),
      capabilities: stepCapabilitiesUnavailable(
        ctx.stepKey,
        "UPSTREAM_STEP_FAILED",
        err.id,
      ),
      errors: [err],
      notes: ["collector failed internally; every capability it owns is UNAVAILABLE"],
    });
  }
}
