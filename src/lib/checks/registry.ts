// src/lib/checks/registry.ts — foundation-owned. The single check registry.
// Agents contribute barrels; only this file composes them. COMMANDMENT 5.
import type { CheckDefinition } from "@/contracts/scanner";
import { transportChecks } from "@/lib/checks/transport";
import { discoveryChecks } from "@/lib/checks/discovery";
import { experienceChecks } from "@/lib/checks/experience";
import { optionalChecks } from "@/lib/checks/experience/optional";

/** Which evaluation step runs which group. Mirrors STEP_GRAPH. */
export const CHECK_GROUPS = {
  checks_transport: transportChecks,
  checks_discovery: discoveryChecks,
  checks_experience: experienceChecks,
  checks_optional: optionalChecks,
} as const satisfies Record<string, readonly CheckDefinition[]>;

export const allChecks: readonly CheckDefinition[] = [
  ...transportChecks,
  ...discoveryChecks,
  ...experienceChecks,
  ...optionalChecks,
];

/**
 * Fail fast on contract violations rather than silently producing a wrong score.
 * Duplicate IDs would make check_results' unique index throw mid-scan.
 */
function assertRegistryIsValid(checks: readonly CheckDefinition[]): void {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const invalid: string[] = [];

  for (const check of checks) {
    if (seen.has(check.id)) duplicates.push(check.id);
    seen.add(check.id);
    if (check.version < 1) invalid.push(`${check.id}: version must be >= 1`);
    if (check.weight < 0) invalid.push(`${check.id}: weight must be >= 0`);
    if (check.severity === "info" && check.weight !== 0) {
      invalid.push(`${check.id}: info checks must have weight 0`);
    }
    if (!check.id.includes(".")) {
      invalid.push(`${check.id}: id must be "<pillar>.<slug>"`);
    }
  }

  const problems = [
    ...duplicates.map((id) => `duplicate check id: ${id}`),
    ...invalid,
  ];
  if (problems.length > 0) {
    throw new Error(`Invalid check registry:\n  ${problems.join("\n  ")}`);
  }
}

assertRegistryIsValid(allChecks);

export function checksForStep(step: keyof typeof CHECK_GROUPS): readonly CheckDefinition[] {
  return CHECK_GROUPS[step];
}

export function checkById(id: string): CheckDefinition | undefined {
  return allChecks.find((check) => check.id === id);
}

export const CHECK_COUNT = allChecks.length;
