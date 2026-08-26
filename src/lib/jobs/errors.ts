// src/lib/jobs/errors.ts — classifying why a step failed.
//
// A step failure is data, not an exception. It is recorded with a class the
// report can reason about, and the job KEEPS GOING: dependent checks then gate
// themselves to UNKNOWN, which lowers coverage rather than the score. Nothing
// here ever fabricates a FAIL out of an infrastructure problem.
import type { CollectionError } from "@/contracts/scanner";

export type StepErrorClass = CollectionError["class"] | "DEADLINE" | "LEASE_EXPIRED";

export class StepFailure extends Error {
  readonly errorClass: StepErrorClass;
  readonly retryable: boolean;

  constructor(errorClass: StepErrorClass, message: string, retryable: boolean) {
    super(message);
    this.name = "StepFailure";
    this.errorClass = errorClass;
    this.retryable = retryable;
  }
}

export function validationFailure(message: string): StepFailure {
  // A malformed payload will be malformed again on retry.
  return new StepFailure("VALIDATION", message, false);
}

export function internalFailure(message: string): StepFailure {
  return new StepFailure("INTERNAL", message, true);
}

export function deadlineFailure(message: string): StepFailure {
  return new StepFailure("DEADLINE", message, true);
}

/**
 * Turn anything thrown by a collector, a check or the artifact builder into a
 * classified failure. The message is truncated and never includes a stack: it
 * is written to a column that ends up in an operator console.
 */
export function classifyThrown(error: unknown): StepFailure {
  if (error instanceof StepFailure) return error;
  if (error instanceof Error) {
    const name = error.name.toUpperCase();
    if (name.includes("ABORT") || name.includes("TIMEOUT")) {
      return new StepFailure("TOTAL_TIMEOUT", safeMessage(error.message), true);
    }
    return new StepFailure("INTERNAL", safeMessage(error.message), true);
  }
  return new StepFailure("INTERNAL", "Step failed for an unrecognised reason.", true);
}

export function safeMessage(message: string): string {
  const single = message.replace(/\s+/g, " ").trim();
  return single.length > 500 ? `${single.slice(0, 497)}...` : single;
}

/**
 * Exponential backoff with a hard ceiling. `attempt` is 1-based (the lease
 * statement increments before the work runs), so the first retry waits ~2s.
 */
export function backoffMs(attempt: number): number {
  const base = 2000 * 2 ** Math.max(0, attempt - 1);
  return Math.min(base, 30_000);
}
