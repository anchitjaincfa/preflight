// src/db/schema.ts — the Drizzle mirror of the live `preflight` Postgres schema.
//
// The tables do NOT live in `public`. They live in a dedicated Postgres schema
// called `preflight` (20 base tables, owned by `preflight_owner`, runtime role
// `preflight_app`), so every table is declared through `pgSchema("preflight")`.
//
// Introspected directly from the live database (Supabase project
// lhpwdandqrebncxablhe) via information_schema.columns, pg_constraint and
// pg_indexes. Column names, types, nullability and defaults match exactly.
//
// Enum-shaped `text` columns carry a `.$type<...>()` drawn from the foundation
// contracts so a DB CHECK constraint and its TypeScript union cannot drift.
// The CHECK constraints themselves stay enforced by the database and are
// deliberately not re-declared here.

import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  customType,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type {
  BuilderId,
  ManualTask,
  PackageId,
  StackFingerprint,
} from "@/contracts/api";
import type {
  EvaluationProfile,
  JobSource,
  JobStatus,
  StepKey,
  StepSpec,
  StepStatus,
} from "@/contracts/jobs";
import type { HeadlineStatus, PillarScore } from "@/contracts/ruleset";
import type {
  CheckState,
  EvidenceItem,
  EvidenceMode,
  FixPlan,
  Gate,
  JsonValue,
  Pillar,
  SamplingMetadata,
  Severity,
} from "@/contracts/scanner";

/**
 * Drizzle ships no `bytea` column type. postgres.js encodes and decodes bytea
 * as a Node Buffer in both directions, so the custom type is a straight
 * pass-through with the right DDL name.
 */
export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

/** Every table below is qualified with this schema. Never use bare pgTable. */
export const preflight = pgSchema("preflight");

/* -------------------------------------------------------------------------- */
/* Column unions that mirror DB CHECK constraints but have no contract type    */
/* -------------------------------------------------------------------------- */

export type StepKind = StepSpec["kind"];
export type CheckConfirmation = "CONFIRMED" | "INFERRED";
export type ManualTaskStatus = ManualTask["status"];
export type OrderStatus =
  | "intake"
  | "queued"
  | "in_progress"
  | "qa"
  | "delivered"
  | "cancelled";
export type LeadStatus =
  | "pending"
  | "invalid"
  | "scanning"
  | "scored"
  | "drafted"
  | "archived";
export type MonitorCadence = "daily" | "weekly" | "manual";
export type DomainVerificationMethod = "dns-txt" | "well-known";

/* -------------------------------------------------------------------------- */
/* scan_jobs                                                                   */
/* -------------------------------------------------------------------------- */

export const scanJobs = preflight.table(
  "scan_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestedUrl: text("requested_url").notNull(),
    normalizedUrl: text("normalized_url").notNull(),
    host: text("host").notNull(),
    status: text("status").$type<JobStatus>().notNull().default("queued"),
    source: text("source").$type<JobSource>().notNull().default("public"),
    profile: text("profile").$type<EvaluationProfile>().notNull().default("core"),
    rulesetId: text("ruleset_id").notNull(),
    rulesetSemver: text("ruleset_semver").notNull(),
    rulesetHash: text("ruleset_hash").notNull(),
    evidenceSchema: text("evidence_schema").notNull(),
    scannerBuildSha: text("scanner_build_sha").notNull(),
    runTokenHash: bytea("run_token_hash"),
    shareTokenHash: bytea("share_token_hash"),
    scoreRaw: smallint("score_raw"),
    scoreDisplayed: smallint("score_displayed"),
    headlineStatus: text("headline_status").$type<HeadlineStatus>(),
    /** numeric(5,2) — drizzle surfaces numeric as a string; never parse lossily. */
    coverage: numeric("coverage", { precision: 5, scale: 2 }),
    pillarScores: jsonb("pillar_scores")
      .$type<readonly PillarScore[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    stack: jsonb("stack")
      .$type<StackFingerprint>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    psiLighthouseVersion: text("psi_lighthouse_version"),
    llmModel: text("llm_model"),
    llmPromptHash: text("llm_prompt_hash"),
    requestsUsed: integer("requests_used").notNull().default(0),
    decodedBytesUsed: integer("decoded_bytes_used").notNull().default(0),
    contactEmail: text("contact_email"),
    demo: boolean("demo").notNull().default(false),
    seedKey: text("seed_key"),
    errorClass: text("error_class"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("scan_jobs_created_idx").on(table.createdAt.desc()),
    index("scan_jobs_host_idx").on(table.host),
    uniqueIndex("scan_jobs_seed_key")
      .on(table.seedKey)
      .where(sql`${table.seedKey} is not null`),
    uniqueIndex("scan_jobs_share_token_key")
      .on(table.shareTokenHash)
      .where(sql`${table.shareTokenHash} is not null`),
  ],
);

/* -------------------------------------------------------------------------- */
/* scan_steps                                                                  */
/* -------------------------------------------------------------------------- */

export const scanSteps = preflight.table(
  "scan_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => scanJobs.id, { onDelete: "cascade" }),
    seq: smallint("seq").notNull(),
    key: text("key").$type<StepKey>().notNull(),
    title: text("title").notNull(),
    kind: text("kind").$type<StepKind>().notNull(),
    status: text("status").$type<StepStatus>().notNull().default("pending"),
    deps: text("deps")
      .array()
      .$type<StepKey[]>()
      .notNull()
      .default(sql`'{}'::text[]`),
    attempt: smallint("attempt").notNull().default(0),
    maxAttempts: smallint("max_attempts").notNull().default(3),
    /** Lease fence token. A worker may only persist while it still owns it. */
    fence: uuid("fence"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    attemptStartedAt: timestamp("attempt_started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    errorClass: text("error_class"),
    error: text("error"),
  },
  (table) => [
    uniqueIndex("scan_steps_job_key").on(table.jobId, table.key),
    uniqueIndex("scan_steps_job_seq").on(table.jobId, table.seq),
    index("scan_steps_lease_idx").on(table.status, table.leaseUntil),
  ],
);

/* -------------------------------------------------------------------------- */
/* snapshot_parts                                                              */
/* -------------------------------------------------------------------------- */

export const snapshotParts = preflight.table(
  "snapshot_parts",
  {
    jobId: uuid("job_id")
      .notNull()
      .references(() => scanJobs.id, { onDelete: "cascade" }),
    stepKey: text("step_key").$type<StepKey>().notNull(),
    schemaVersion: text("schema_version").notNull(),
    fence: uuid("fence").notNull(),
    payload: jsonb("payload").$type<JsonValue>().notNull(),
    /** DB CHECK: 0 <= payload_bytes <= 524288 (PART_BYTES_LIMIT). */
    payloadBytes: integer("payload_bytes").notNull(),
    payloadSha256: bytea("payload_sha256").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.jobId, table.stepKey], name: "snapshot_parts_pkey" }),
  ],
);

/* -------------------------------------------------------------------------- */
/* check_results                                                               */
/* -------------------------------------------------------------------------- */

export const checkResults = preflight.table(
  "check_results",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => scanJobs.id, { onDelete: "cascade" }),
    checkId: text("check_id").notNull(),
    checkVersion: smallint("check_version").notNull(),
    pillar: text("pillar").$type<Pillar>().notNull(),
    severity: text("severity").$type<Severity>().notNull(),
    weight: smallint("weight").notNull(),
    state: text("state").$type<CheckState>().notNull(),
    confirmation: text("confirmation").$type<CheckConfirmation>(),
    evidenceMode: text("evidence_mode").$type<EvidenceMode>().notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    whyItMatters: text("why_it_matters").notNull(),
    evidence: jsonb("evidence")
      .$type<readonly EvidenceItem[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    sampling: jsonb("sampling").$type<SamplingMetadata>(),
    gate: jsonb("gate").$type<Gate>(),
    fix: jsonb("fix").$type<FixPlan>(),
    notApplicableReason: text("not_applicable_reason"),
    durationMs: integer("duration_ms").notNull().default(0),
  },
  (table) => [
    uniqueIndex("check_results_job_check").on(table.jobId, table.checkId),
    index("check_results_job_pillar").on(table.jobId, table.pillar),
  ],
);

/* -------------------------------------------------------------------------- */
/* artifacts                                                                   */
/* -------------------------------------------------------------------------- */

export const artifacts = preflight.table(
  "artifacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => scanJobs.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    filename: text("filename").notNull(),
    language: text("language").notNull(),
    content: text("content").notNull(),
    additive: boolean("additive").notNull().default(true),
    precheck: text("precheck").notNull(),
    apply: text("apply").notNull(),
    verify: text("verify").notNull(),
    rollback: text("rollback").notNull(),
    notes: text("notes"),
    ordering: smallint("ordering").notNull().default(0),
  },
  (table) => [uniqueIndex("artifacts_job_filename").on(table.jobId, table.filename)],
);

/* -------------------------------------------------------------------------- */
/* fix_prompts                                                                 */
/* -------------------------------------------------------------------------- */

export const fixPrompts = preflight.table(
  "fix_prompts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => scanJobs.id, { onDelete: "cascade" }),
    checkId: text("check_id").notNull(),
    builder: text("builder").$type<BuilderId>().notNull(),
    prompt: text("prompt").notNull(),
    ordering: smallint("ordering").notNull().default(0),
  },
  (table) => [index("fix_prompts_job_idx").on(table.jobId, table.ordering)],
);

/* -------------------------------------------------------------------------- */
/* manual_tasks                                                                */
/* -------------------------------------------------------------------------- */

export const manualTasks = preflight.table(
  "manual_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => scanJobs.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    pillar: text("pillar").$type<Pillar>().notNull(),
    title: text("title").notNull(),
    instructions: text("instructions").notNull(),
    expected: text("expected").notNull(),
    status: text("status").$type<ManualTaskStatus>().notNull().default("todo"),
    note: text("note"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("manual_tasks_job_key").on(table.jobId, table.key)],
);

/* -------------------------------------------------------------------------- */
/* orders                                                                      */
/* -------------------------------------------------------------------------- */

export const orders = preflight.table(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id").references(() => scanJobs.id, { onDelete: "set null" }),
    package: text("package").$type<PackageId>().notNull(),
    priceCents: integer("price_cents").notNull(),
    currency: char("currency", { length: 3 }).notNull().default("USD"),
    status: text("status").$type<OrderStatus>().notNull().default("intake"),
    siteUrl: text("site_url").notNull(),
    customerName: text("customer_name").notNull(),
    customerEmail: text("customer_email").notNull(),
    intake: jsonb("intake")
      .$type<JsonValue>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    portalTokenHash: bytea("portal_token_hash"),
    slaDueAt: timestamp("sla_due_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    demo: boolean("demo").notNull().default(false),
    seedKey: text("seed_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("orders_portal_token_key")
      .on(table.portalTokenHash)
      .where(sql`${table.portalTokenHash} is not null`),
    uniqueIndex("orders_seed_key")
      .on(table.seedKey)
      .where(sql`${table.seedKey} is not null`),
    index("orders_status_idx").on(table.status, table.slaDueAt),
  ],
);

/* -------------------------------------------------------------------------- */
/* order_events                                                                */
/* -------------------------------------------------------------------------- */

export const orderEvents = preflight.table(
  "order_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    note: text("note").notNull(),
    actor: text("actor").notNull().default("system"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("order_events_order_idx").on(table.orderId, table.createdAt)],
);

/* -------------------------------------------------------------------------- */
/* deliverables                                                                */
/* -------------------------------------------------------------------------- */

export const deliverables = preflight.table(
  "deliverables",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    label: text("label").notNull(),
    url: text("url"),
    checked: boolean("checked").notNull().default(false),
    ordering: smallint("ordering").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("deliverables_order_idx").on(table.orderId, table.ordering)],
);

/* -------------------------------------------------------------------------- */
/* lead_batches                                                                */
/* -------------------------------------------------------------------------- */

export const leadBatches = preflight.table(
  "lead_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    source: text("source").notNull().default("csv"),
    total: integer("total").notNull().default(0),
    demo: boolean("demo").notNull().default(false),
    seedKey: text("seed_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("lead_batches_seed_key")
      .on(table.seedKey)
      .where(sql`${table.seedKey} is not null`),
  ],
);

/* -------------------------------------------------------------------------- */
/* leads                                                                       */
/* -------------------------------------------------------------------------- */

export const leads = preflight.table(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => leadBatches.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    host: text("host").notNull(),
    jobId: uuid("job_id").references(() => scanJobs.id, { onDelete: "set null" }),
    score: smallint("score"),
    headlineStatus: text("headline_status").$type<HeadlineStatus>(),
    topIssues: jsonb("top_issues")
      .$type<readonly JsonValue[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    status: text("status").$type<LeadStatus>().notNull().default("pending"),
    outreach: jsonb("outreach").$type<JsonValue>(),
    demo: boolean("demo").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("leads_batch_host").on(table.batchId, table.host)],
);

/* -------------------------------------------------------------------------- */
/* monitors                                                                    */
/* -------------------------------------------------------------------------- */

export const monitors = preflight.table(
  "monitors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    url: text("url").notNull(),
    host: text("host").notNull(),
    label: text("label").notNull(),
    cadence: text("cadence").$type<MonitorCadence>().notNull().default("daily"),
    active: boolean("active").notNull().default(true),
    lastJobId: uuid("last_job_id").references(() => scanJobs.id, { onDelete: "set null" }),
    lastScore: smallint("last_score"),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    demo: boolean("demo").notNull().default(false),
    seedKey: text("seed_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("monitors_seed_key")
      .on(table.seedKey)
      .where(sql`${table.seedKey} is not null`),
  ],
);

/* -------------------------------------------------------------------------- */
/* monitor_runs                                                                */
/* -------------------------------------------------------------------------- */

export const monitorRuns = preflight.table(
  "monitor_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").references(() => scanJobs.id, { onDelete: "set null" }),
    score: smallint("score"),
    delta: smallint("delta"),
    comparable: boolean("comparable").notNull().default(true),
    note: text("note"),
    demo: boolean("demo").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("monitor_runs_monitor_idx").on(table.monitorId, table.createdAt.desc())],
);

/* -------------------------------------------------------------------------- */
/* api_keys                                                                    */
/* -------------------------------------------------------------------------- */

export const apiKeys = preflight.table(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    label: text("label").notNull(),
    keyHash: bytea("key_hash").notNull(),
    prefix: text("prefix").notNull(),
    scopes: text("scopes")
      .array()
      .notNull()
      .default(sql`'{scan:read}'::text[]`),
    rateLimit: integer("rate_limit").notNull().default(20),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    demo: boolean("demo").notNull().default(false),
    seedKey: text("seed_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("api_keys_key_hash").on(table.keyHash),
    uniqueIndex("api_keys_seed_key")
      .on(table.seedKey)
      .where(sql`${table.seedKey} is not null`),
  ],
);

/* -------------------------------------------------------------------------- */
/* operators                                                                   */
/* -------------------------------------------------------------------------- */

export const operators = preflight.table(
  "operators",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    displayName: text("display_name").notNull().default("Operator"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("operators_email_key").on(sql`lower(${table.email})`)],
);

/* -------------------------------------------------------------------------- */
/* sessions                                                                    */
/* -------------------------------------------------------------------------- */

export const sessions = preflight.table(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    operatorId: uuid("operator_id")
      .notNull()
      .references(() => operators.id, { onDelete: "cascade" }),
    tokenHash: bytea("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("sessions_token_hash_key").on(table.tokenHash)],
);

/* -------------------------------------------------------------------------- */
/* domain_verifications                                                        */
/* -------------------------------------------------------------------------- */

export const domainVerifications = preflight.table(
  "domain_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    host: text("host").notNull(),
    method: text("method").$type<DomainVerificationMethod>().notNull(),
    token: text("token").notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    demo: boolean("demo").notNull().default(false),
  },
  (table) => [uniqueIndex("domain_verifications_host_key").on(table.host)],
);

/* -------------------------------------------------------------------------- */
/* rate_limit_windows                                                          */
/* -------------------------------------------------------------------------- */

export const rateLimitWindows = preflight.table(
  "rate_limit_windows",
  {
    bucket: text("bucket").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (table) => [
    primaryKey({
      columns: [table.bucket, table.windowStart],
      name: "rate_limit_windows_pkey",
    }),
  ],
);

/* -------------------------------------------------------------------------- */
/* settings — singleton row, DB CHECK (id) forces id = true                    */
/* -------------------------------------------------------------------------- */

export const settings = preflight.table("settings", {
  id: boolean("id").primaryKey().default(true),
  brand: jsonb("brand")
    .$type<JsonValue>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  whitelabel: jsonb("whitelabel")
    .$type<JsonValue>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/* -------------------------------------------------------------------------- */
/* Inferred row types — one Select + one Insert per table                      */
/* -------------------------------------------------------------------------- */

export type ScanJob = typeof scanJobs.$inferSelect;
export type NewScanJob = typeof scanJobs.$inferInsert;

export type ScanStep = typeof scanSteps.$inferSelect;
export type NewScanStep = typeof scanSteps.$inferInsert;

export type SnapshotPart = typeof snapshotParts.$inferSelect;
export type NewSnapshotPart = typeof snapshotParts.$inferInsert;

export type CheckResultRow = typeof checkResults.$inferSelect;
export type NewCheckResultRow = typeof checkResults.$inferInsert;

export type ArtifactRow = typeof artifacts.$inferSelect;
export type NewArtifactRow = typeof artifacts.$inferInsert;

export type FixPromptRow = typeof fixPrompts.$inferSelect;
export type NewFixPromptRow = typeof fixPrompts.$inferInsert;

export type ManualTaskRow = typeof manualTasks.$inferSelect;
export type NewManualTaskRow = typeof manualTasks.$inferInsert;

export type Order = typeof orders.$inferSelect;
export type NewOrder = typeof orders.$inferInsert;

export type OrderEvent = typeof orderEvents.$inferSelect;
export type NewOrderEvent = typeof orderEvents.$inferInsert;

export type Deliverable = typeof deliverables.$inferSelect;
export type NewDeliverable = typeof deliverables.$inferInsert;

export type LeadBatch = typeof leadBatches.$inferSelect;
export type NewLeadBatch = typeof leadBatches.$inferInsert;

export type Lead = typeof leads.$inferSelect;
export type NewLead = typeof leads.$inferInsert;

export type Monitor = typeof monitors.$inferSelect;
export type NewMonitor = typeof monitors.$inferInsert;

export type MonitorRun = typeof monitorRuns.$inferSelect;
export type NewMonitorRun = typeof monitorRuns.$inferInsert;

export type ApiKey = typeof apiKeys.$inferSelect;
export type NewApiKey = typeof apiKeys.$inferInsert;

export type Operator = typeof operators.$inferSelect;
export type NewOperator = typeof operators.$inferInsert;

export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;

export type DomainVerification = typeof domainVerifications.$inferSelect;
export type NewDomainVerification = typeof domainVerifications.$inferInsert;

export type RateLimitWindow = typeof rateLimitWindows.$inferSelect;
export type NewRateLimitWindow = typeof rateLimitWindows.$inferInsert;

export type Settings = typeof settings.$inferSelect;
export type NewSettings = typeof settings.$inferInsert;
