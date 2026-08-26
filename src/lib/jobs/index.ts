// src/lib/jobs/index.ts — public entrypoint for the durable job runner.
//
// Every producer of scan progress goes through `driveJob`. Nothing outside this
// folder may deep-import its files.
export { driveJob, driveJobSafely, abandonJob, type DriveOptions, type DriveResult, type RanStep } from "./runner";

export {
  completeStepWithPart,
  failStep,
  isEligible,
  leaseNextStep,
  nextEligible,
  persistPartWithStatus,
  reapExpiredLeases,
  skipStep,
  TERMINAL,
  type LeasedStep,
  type StepStateView,
} from "./lease";

export {
  ALL_CAPABILITIES,
  assertSnapshotWithinLimit,
  buildSnapshot,
  describeCapabilities,
  snapshotBytes,
  toJobDescriptor,
  type SnapshotJobFacts,
  type SnapshotPart,
} from "./snapshot";

export { STEP_COUNT, STEP_SPECS, graphIsSound, stepSpec, transitiveDeps } from "./graph";

export {
  StepFailure,
  backoffMs,
  classifyThrown,
  deadlineFailure,
  internalFailure,
  safeMessage,
  validationFailure,
  type StepErrorClass,
} from "./errors";

export { allChecks, checksForStep } from "./adapters";

export { dispatchStep, type DispatchContext, type DispatchResult } from "./dispatch";
