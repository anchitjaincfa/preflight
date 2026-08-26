// src/lib/jobs/graph.ts — indexed views over the frozen STEP_GRAPH.
import { STEP_GRAPH, type StepKey, type StepSpec } from "@/contracts/jobs";

export const STEP_SPECS: ReadonlyMap<StepKey, StepSpec> = new Map(
  STEP_GRAPH.map((spec) => [spec.key, spec]),
);

export const STEP_COUNT = STEP_GRAPH.length;

export function stepSpec(key: StepKey): StepSpec | undefined {
  return STEP_SPECS.get(key);
}

/**
 * Every step that must reach a terminal state before `key` may be leased,
 * transitively. Used by integrity tests, not by the runner — the database
 * predicate is authoritative.
 */
export function transitiveDeps(key: StepKey): readonly StepKey[] {
  const seen = new Set<StepKey>();
  const walk = (current: StepKey): void => {
    const spec = STEP_SPECS.get(current);
    if (spec === undefined) return;
    for (const dep of spec.deps) {
      if (seen.has(dep)) continue;
      seen.add(dep);
      walk(dep);
    }
  };
  walk(key);
  return [...seen].sort();
}

/** A graph with a cycle or a dangling dependency can never drain. */
export function graphIsSound(): { sound: boolean; problems: readonly string[] } {
  const problems: string[] = [];
  for (const spec of STEP_GRAPH) {
    for (const dep of spec.deps) {
      const upstream = STEP_SPECS.get(dep);
      if (upstream === undefined) {
        problems.push(`${spec.key} depends on unknown step ${dep}`);
        continue;
      }
      if (upstream.seq >= spec.seq) {
        problems.push(`${spec.key} depends on ${dep}, which does not run earlier`);
      }
    }
  }
  return { sound: problems.length === 0, problems };
}
