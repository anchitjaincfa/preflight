// tests/platform/helpers.ts — fixtures for the platform suite.
// Deterministic by construction: no clock, no randomness, no network, no DB.
import type { CheckDefinition, CheckResult, Pillar, ScanSnapshot, Severity } from "@/contracts/scanner";
import type { ScorableResult } from "@/lib/scoring";

let counter = 0;

/** A scorable result. `weight` defaults to the severity weight, as the ruleset does. */
export function result(init: {
  readonly pillar: Pillar;
  readonly state: ScorableResult["state"];
  readonly severity?: Severity;
  readonly weight?: number;
  readonly confirmation?: "CONFIRMED" | "INFERRED" | null;
  readonly checkId?: string;
}): ScorableResult {
  const severity = init.severity ?? "critical";
  const weights: Record<Severity, number> = { blocker: 8, critical: 5, warning: 2, info: 0 };
  counter += 1;
  return {
    checkId: init.checkId ?? `${init.pillar}.check-${counter}`,
    pillar: init.pillar,
    severity,
    weight: init.weight ?? weights[severity],
    state: init.state,
    confirmation: init.confirmation ?? (init.state === "FAIL" ? "CONFIRMED" : null),
  };
}

export function resetCounter(): void {
  counter = 0;
}

/** A minimal CheckDefinition, used only for ruleset-hash tests. */
export function definition(init: {
  readonly id: `${Pillar}.${string}`;
  readonly pillar: Pillar;
  readonly severity?: Severity;
  readonly weight?: number;
  readonly version?: number;
  readonly requirements?: CheckDefinition["requirements"];
}): CheckDefinition {
  return {
    id: init.id,
    version: init.version ?? 1,
    pillar: init.pillar,
    severity: init.severity ?? "critical",
    weight: init.weight ?? 5,
    requirements: init.requirements ?? [],
    evaluate: (_snapshot: Readonly<ScanSnapshot>): CheckResult => {
      throw new Error("not used in these tests");
    },
  };
}
