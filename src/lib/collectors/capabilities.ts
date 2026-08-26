// src/lib/collectors/capabilities.ts
//
// The capability map is the honesty mechanism: it is what lets ~105 checks gate
// to UNKNOWN instead of inventing a FAIL. A step that failed, was skipped, ran
// out of budget, or never ran at all MUST yield UNAVAILABLE with the right
// reason. Nothing in this file can turn absence into success.

import { STEP_GRAPH } from "@/contracts/jobs";
import type { StepKey } from "@/contracts/jobs";
import type { Capability, CapabilityStatus } from "@/contracts/scanner";
import type { CapabilityEntry, SnapshotPart } from "./types";
import { compareStrings } from "./util";

export const ALL_CAPABILITIES: readonly Capability[] = [
  "target.normalized",
  "dns.public",
  "tls.observed",
  "http.root",
  "dom.raw",
  "html.meaningful",
  "dom.rendered",
  "robots",
  "sitemap",
  "llms",
  "manifest",
  "security_txt",
  "pages.sample",
  "assets.sample",
  "links.sample",
  "trust404",
  "psi",
  "llm",
];

/** Which collection step is responsible for declaring which capability. */
export const STEP_CAPABILITIES: Readonly<Record<string, readonly Capability[]>> = {
  capture_root: [
    "target.normalized",
    "dns.public",
    "tls.observed",
    "http.root",
    "dom.raw",
    "html.meaningful",
    "dom.rendered",
  ],
  fetch_policies: ["robots", "security_txt"],
  fetch_discovery: ["sitemap", "llms", "manifest"],
  sample_pages: ["pages.sample"],
  sample_assets: ["assets.sample"],
  probe_links_trust: ["links.sample", "trust404"],
  optional_psi: ["psi"],
  optional_llm: ["llm"],
};

export type UnavailableReason = Extract<
  CapabilityStatus,
  { state: "UNAVAILABLE" }
>["reason"];

export function available(
  sourceStep: StepKey,
  observationIds: readonly string[],
): CapabilityStatus {
  return {
    state: "AVAILABLE",
    sourceStep,
    observationIds: [...observationIds].sort(compareStrings),
  };
}

export function unavailable(
  sourceStep: StepKey | null,
  reason: UnavailableReason,
  errorId: string | null = null,
): CapabilityStatus {
  return { state: "UNAVAILABLE", sourceStep, reason, errorId };
}

export function notApplicable(reason: string): CapabilityStatus {
  return { state: "NOT_APPLICABLE", reason };
}

/**
 * Every capability a step owns, marked UNAVAILABLE for the same reason. Used
 * when a step throws, is skipped, or its upstream dependency never produced
 * what it needed.
 */
export function stepCapabilitiesUnavailable(
  stepKey: StepKey,
  reason: UnavailableReason,
  errorId: string | null = null,
): CapabilityEntry[] {
  const owned = STEP_CAPABILITIES[stepKey] ?? [];
  return owned
    .map((capability) => ({
      capability,
      status: unavailable(stepKey, reason, errorId),
    }))
    .sort((a, b) => compareStrings(a.capability, b.capability));
}

const STEP_ORDER: Readonly<Record<string, number>> = Object.fromEntries(
  STEP_GRAPH.map((spec) => [spec.key, spec.seq]),
);

/**
 * Fold every part's declarations into the complete, 18-key capability map.
 * Parts are applied in STEP_GRAPH order so the result does not depend on the
 * order the runner happens to hand them to us. Anything nobody declared is
 * NOT_COLLECTED — never silently AVAILABLE.
 */
export function deriveCapabilities(
  parts: readonly SnapshotPart[],
): Record<Capability, CapabilityStatus> {
  const out: Record<string, CapabilityStatus> = {};
  for (const capability of ALL_CAPABILITIES) {
    out[capability] = unavailable(null, "NOT_COLLECTED", null);
  }

  const ordered = [...parts].sort((a, b) => {
    const sa = STEP_ORDER[a.stepKey] ?? 0;
    const sb = STEP_ORDER[b.stepKey] ?? 0;
    if (sa !== sb) return sa - sb;
    return compareStrings(a.stepKey, b.stepKey);
  });

  for (const part of ordered) {
    // A part that failed or was skipped without declaring anything still has to
    // account for the capabilities it owns.
    const declared = new Set(part.capabilities.map((entry) => entry.capability));
    for (const entry of part.capabilities) {
      out[entry.capability] = entry.status;
    }
    if (part.status !== "succeeded") {
      const reason: UnavailableReason =
        part.status === "skipped" ? "NOT_COLLECTED" : "UPSTREAM_STEP_FAILED";
      for (const capability of STEP_CAPABILITIES[part.stepKey] ?? []) {
        if (declared.has(capability)) continue;
        out[capability] = unavailable(part.stepKey, reason, null);
      }
    }
  }

  return out as Record<Capability, CapabilityStatus>;
}

/** True when a capability is usable as a prerequisite. */
export function isAvailable(status: CapabilityStatus | null): boolean {
  return status !== null && status.state === "AVAILABLE";
}
