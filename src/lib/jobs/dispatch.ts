// src/lib/jobs/dispatch.ts — what a leased step actually does.
//
// Four kinds of work hang off one switch:
//   collect      -> @/lib/collectors (A2), handed a SafeFetcher we build here
//   evaluate     -> @/lib/checks/registry, pure functions of the snapshot
//   materialize  -> @/lib/artifacts (the fix kit) and the scoring engine
//
// Two invariants shape the code. Checks never do I/O, so they run with no
// fetcher and no clock. And nothing here converts an absence into a failure: a
// missing optional-provider key produces a truthful UNAVAILABLE capability,
// which the checks then gate on.
import "server-only";

import { SCAN_BUDGET } from "@/contracts/jobs";
import { serverEnv } from "@/contracts/env";
import type { CheckDefinition, CheckResult, JsonValue, ScanSnapshot } from "@/contracts/scanner";
import { fingerprintStack, generateManualTasks } from "@/lib/checks/experience";
import {
  MAX_SUBRESOURCE_HOSTS,
  PART_SCHEMA_VERSION,
  runCollector,
  stepBudgetFor,
  subresourceHostnames,
  sumPartBudgets,
  systemClock,
  type CollectorContext,
  type SnapshotPart,
} from "@/lib/collectors";
import { createSafeFetcher, createStepLedger } from "@/lib/fetcher";
import {
  loadCheckResults,
  persistCheckResults,
  persistDeliverables,
  toScorable,
  type DeliverableBundle,
} from "@/lib/repo";
import { computeScore, type ScoreDetail } from "@/lib/scoring";
import { checksForStep, resolveDeliverableBuilder } from "./adapters";
import { classifyThrown, safeMessage } from "./errors";
import type { LeasedStep } from "./lease";
import { toJobDescriptor, type SnapshotJobFacts } from "./snapshot";

export interface DispatchContext {
  readonly job: SnapshotJobFacts;
  readonly step: LeasedStep;
  readonly snapshot: ScanSnapshot;
  readonly parts: readonly SnapshotPart[];
  /** Absolute epoch-ms by which the step must have returned. */
  readonly deadlineMs: number;
}

export interface DispatchResult {
  readonly payload: JsonValue;
  readonly schemaVersion: string;
  /**
   * How the step should land. A collector that failed internally still returns
   * a part worth persisting, so "failed" here means "write the part, then mark
   * the step failed" — not "throw it away".
   */
  readonly status: "succeeded" | "failed" | "skipped";
  readonly errorClass?: "INTERNAL" | "OPTIONAL_PROVIDER";
  readonly message?: string;
  /** Populated by `finalize`, so the runner can write the job's score row. */
  readonly score?: ScoreDetail;
  readonly stack?: JsonValue;
  /** What a collection step actually spent, so the runner can persist it. */
  readonly budgetUsed?: { readonly requests: number; readonly decodedBytes: number };
}

const EVALUATION_SCHEMA = "evaluation-summary/1";
const DELIVERABLE_SCHEMA = "deliverable-summary/1";
const SCORE_SCHEMA = "score/1";

export async function dispatchStep(context: DispatchContext): Promise<DispatchResult> {
  switch (context.step.key) {
    case "finalize":
      return runFinalize(context);
    case "build_deliverables":
      return runBuildDeliverables(context);
    case "checks_transport":
    case "checks_discovery":
    case "checks_experience":
    case "checks_optional":
      return runEvaluation(context);
    default:
      return runCollection(context);
  }
}

/* -------------------------------------------------------------------------- */
/* Collection                                                                  */
/* -------------------------------------------------------------------------- */

async function runCollection(context: DispatchContext): Promise<DispatchResult> {
  const { job, step, snapshot } = context;
  const stepBudget = stepBudgetFor(step.key);

  // What the OTHER steps have already spent. This step's own part is skipped on
  // purpose: a retry overwrites it (snapshot_parts is keyed on job_id+step_key),
  // so charging the failed attempt's spend here would make attempt 2 start with
  // less than its allocation and attempt 3 with none — a step that failed once
  // for any reason would then be guaranteed to fail again on BUDGET_EXHAUSTED.
  const spentElsewhere = sumPartBudgets(
    context.parts.filter((part) => part.stepKey !== step.key),
  );

  // The scan-wide ceiling minus that, with the step's own allocation nested
  // inside it. A step can therefore never spend another step's budget, and the
  // scan can never exceed SCAN_BUDGET.
  const remainingScan = {
    requests: Math.max(0, SCAN_BUDGET.requests - spentElsewhere.requests),
    decodedBytes: Math.max(0, SCAN_BUDGET.decodedBytes - spentElsewhere.decodedBytes),
  };
  const scanLedger = createStepLedger(remainingScan, null);
  const ledger = createStepLedger(
    stepBudget === null
      ? remainingScan
      : {
          requests: Math.min(stepBudget.requests, remainingScan.requests),
          decodedBytes: Math.min(stepBudget.decodedBytes, remainingScan.decodedBytes),
        },
    scanLedger,
  );

  const fetcher = createSafeFetcher({
    budget: ledger,
    allowedHostnames: allowedHostnamesFor(context),
  });

  const collectorContext: CollectorContext = {
    fetcher,
    job: toJobDescriptor(job),
    stepKey: step.key,
    prior: context.parts,
    budget: stepBudget,
    deadlineAtMs: context.deadlineMs,
    clock: systemClock,
    // Injected rather than read inside the collector, so collectors stay
    // importable from vitest without pulling in `server-only`.
    secrets: { psiApiKey: serverEnv.psiApiKey, aiGatewayApiKey: serverEnv.aiGatewayKey },
  };

  // `runCollector` never throws. A `failed` part is a first-class outcome that
  // carries UNAVAILABLE capabilities, and it must be persisted so dependent
  // checks can gate on it truthfully.
  const part: SnapshotPart = await runCollector(collectorContext);

  return {
    payload: part as unknown as JsonValue,
    schemaVersion: PART_SCHEMA_VERSION,
    status: part.status,
    budgetUsed: part.budgetUsed,
    ...(part.status === "failed"
      ? {
          errorClass: part.errors.some((error) => error.class === "OPTIONAL_PROVIDER")
            ? ("OPTIONAL_PROVIDER" as const)
            : ("INTERNAL" as const),
          message:
            part.errors[0]?.safeMessage ??
            part.notes[0] ??
            `Collection step ${step.key} did not complete.`,
        }
      : {}),
  };
}

/**
 * The hostnames a step may reach at all.
 *
 * This is a SCOPE control, not the SSRF control. Everything in
 * `src/lib/fetcher/**` — the IANA special-purpose classification, the
 * fail-closed mixed-answer rule, address pinning and the per-hop
 * re-validation — still applies to every single request, on every host named
 * here, and none of it is relaxed by anything below.
 *
 * For page-shaped steps the answer is just the target: a redirect must not be
 * able to walk the scan onto another site. `sample_assets` is different in kind.
 * Its whole job is subresources, and on most real sites those live on a CDN
 * (`cdn.prod.website-files.com`, `cdn.shopify.com`, `*.vercel-storage.com`,
 * font hosts). Restricting it to the page's own host does not make it safer —
 * the SSRF defences are what make it safe — it just makes asset sampling return
 * nothing on essentially every site with a CDN.
 *
 * So asset sampling additionally gets the hosts the SITE ITSELF told us it
 * loads subresources from, read out of the snapshot we have already collected,
 * deduplicated, deterministically ordered and capped at
 * `MAX_SUBRESOURCE_HOSTS`. Never `null`; never "allow everything".
 */
export function allowedHostnamesFor(context: DispatchContext): readonly string[] {
  const { job, step, snapshot, parts } = context;
  const host =
    snapshot.target.asciiHostname.length > 0 ? snapshot.target.asciiHostname : job.host;
  const base = [host];
  if (step.key !== "sample_assets") return base;
  return [...base, ...subresourceHostnames(parts, base, MAX_SUBRESOURCE_HOSTS)];
}

/* -------------------------------------------------------------------------- */
/* Evaluation                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * A check that throws is a bug in the check, not evidence about the site. It
 * becomes UNKNOWN with an AMBIGUOUS_EVIDENCE gate, which lowers coverage and
 * leaves the score untouched.
 */
function unknownFromThrow(definition: CheckDefinition, error: unknown): CheckResult {
  return {
    schemaVersion: "check-result/1",
    checkId: definition.id,
    checkVersion: definition.version,
    pillar: definition.pillar,
    severity: definition.severity,
    weight: definition.weight,
    title: definition.id,
    summary: "This check could not be evaluated.",
    whyItMatters:
      "We report what we could not determine rather than guessing, so this lowers coverage " +
      "and leaves the score untouched.",
    evidence: [],
    durationMs: 0,
    evidenceMode: "AUTOMATED",
    sampling: null,
    state: "UNKNOWN",
    confirmation: null,
    gate: {
      reason: "AMBIGUOUS_EVIDENCE",
      unmet: definition.requirements.map((requirement) => ({
        capability: requirement.capability,
        state: "UNAVAILABLE" as const,
        reason: safeMessage(classifyThrown(error).message),
      })),
    },
    notApplicableReason: null,
    fix: null,
  };
}

async function runEvaluation(context: DispatchContext): Promise<DispatchResult> {
  const definitions = checksForStep(context.step.key);
  const results: CheckResult[] = [];

  for (const definition of definitions) {
    const startedAt = Date.now();
    let result: CheckResult;
    try {
      result = definition.evaluate(context.snapshot);
    } catch (error) {
      result = unknownFromThrow(definition, error);
    }
    // The check reports what it found; the runner reports how long it took.
    results.push({ ...result, durationMs: Date.now() - startedAt } as CheckResult);
  }

  // Persisted before the fence is claimed. Checks are deterministic functions
  // of the snapshot and the rows are keyed on (job_id, check_id), so a losing
  // worker writes exactly what the winner would have written.
  await persistCheckResults(context.job.id, results);

  const summary = {
    step: context.step.key,
    evaluated: results.length,
    checkIds: results.map((result) => result.checkId).sort(),
    counts: countStates(results),
  };
  return {
    payload: summary as unknown as JsonValue,
    schemaVersion: EVALUATION_SCHEMA,
    status: "succeeded",
  };
}

function countStates(results: readonly CheckResult[]): Record<string, number> {
  const counts: Record<string, number> = { PASS: 0, FAIL: 0, UNKNOWN: 0, NOT_APPLICABLE: 0 };
  for (const result of results) counts[result.state] = (counts[result.state] ?? 0) + 1;
  return counts;
}

/* -------------------------------------------------------------------------- */
/* Deliverables                                                                */
/* -------------------------------------------------------------------------- */

async function runBuildDeliverables(context: DispatchContext): Promise<DispatchResult> {
  const rows = await loadCheckResults(context.job.id);
  const results = rows as unknown as readonly CheckResult[];

  const build = resolveDeliverableBuilder();
  const produced = await build({ job: context.job, snapshot: context.snapshot, results });

  // The manual checklist is generated from the snapshot by the experience check
  // group. It is merged in here rather than left to the artifact builder, so a
  // report always carries the browser-only tasks we cannot automate.
  const generated = generateManualTasks(context.snapshot);
  const byKey = new Map<string, (typeof generated)[number]>();
  for (const task of generated) byKey.set(task.key, task);
  for (const task of produced.manualTasks ?? []) byKey.set(task.key, task);

  const bundle: DeliverableBundle = {
    artifacts: produced.artifacts ?? [],
    fixPrompts: produced.fixPrompts ?? [],
    manualTasks: [...byKey.values()].sort((a, b) => (a.key < b.key ? -1 : 1)),
  };
  await persistDeliverables(context.job.id, bundle);

  const summary = {
    artifacts: bundle.artifacts.map((artifact) => artifact.filename).sort(),
    fixPrompts: bundle.fixPrompts.length,
    manualTasks: bundle.manualTasks.map((task) => task.key),
  };
  return {
    payload: summary as unknown as JsonValue,
    schemaVersion: DELIVERABLE_SCHEMA,
    status: "succeeded",
  };
}

/* -------------------------------------------------------------------------- */
/* Finalize                                                                    */
/* -------------------------------------------------------------------------- */

async function runFinalize(context: DispatchContext): Promise<DispatchResult> {
  const rows = await loadCheckResults(context.job.id);
  const score = computeScore(toScorable(rows), {
    rulesetId: context.job.rulesetId,
    rulesetSemver: context.job.rulesetSemver,
    rulesetHash: context.job.rulesetHash,
    evidenceSchema: context.job.evidenceSchema,
  });
  const stack = fingerprintStack(context.snapshot);

  const payload = {
    rawScore: score.rawScore,
    displayedScore: score.displayedScore,
    coverage: score.coverage,
    headlineStatus: score.headlineStatus,
    confirmedBlockers: [...score.confirmedBlockers],
    inferredBlockers: [...score.inferredBlockers],
    pillars: score.pillars.map((pillar) => ({
      pillar: pillar.pillar,
      score: pillar.score,
      coverage: pillar.coverage,
    })),
    resultsScored: rows.length,
  };

  return {
    payload: payload as unknown as JsonValue,
    schemaVersion: SCORE_SCHEMA,
    status: "succeeded",
    score,
    stack: stack as unknown as JsonValue,
  };
}
