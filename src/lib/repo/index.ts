// src/lib/repo/index.ts — public entrypoint for persistence.
export {
  NO_STORE_HEADERS,
  PRIVATE_CACHE_HEADERS,
  RouteError,
  badRequest,
  clientIp,
  conflict,
  errorResponse,
  invalidUrl,
  jsonResponse,
  notFound,
  readJson,
  routeHandler,
  targetNotAllowed,
  toErrorResponse,
  tooManyRequests,
} from "./http";

export { acceptTarget, type AcceptedTarget } from "./url";

export {
  RATE_LIMITS,
  countInFlightScans,
  enforceRateLimit,
  hitRateLimit,
  pruneRateLimitWindows,
  rateLimitHeaders,
  registerInFlightScan,
  type RateLimitDecision,
  type RateLimitOptions,
} from "./rate-limit";

export {
  assertJobId,
  buildProgress,
  createScanJob,
  findAbandonedJobs,
  findJobByShareToken,
  isUuid,
  loadJob,
  loadSteps,
  markJobRunning,
  markJobTerminal,
  numericToNumber,
  refreshJobBudgetUsage,
  requireJob,
  scanResponseUrls,
  tallySteps,
  verifyRunToken,
  verifyShareToken,
  type CreateJobInput,
  type CreatedJob,
  type StepTally,
} from "./jobs";

export { deleteSnapshotParts, loadSnapshotParts, loadStepSummaries } from "./parts";

export {
  loadArtifacts,
  loadCheckResults,
  loadFixPrompts,
  loadManualTasks,
  loadScorableResults,
  persistCheckResults,
  persistDeliverables,
  toScorable,
  type DeliverableBundle,
} from "./results";

export { buildReportResponse, toReportFinding, type ReportBundle } from "./report";

export {
  claimDueMonitors,
  latestMonitorRun,
  recordMonitorRun,
  type DueMonitor,
} from "./monitors";
