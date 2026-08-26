// scripts/seed.ts — seed the demo dataset.
//
//   node --experimental-strip-types scripts/seed.ts
//   npm run seed
//
// Idempotent. Every row it writes carries `demo = true` and a stable `seed_key`,
// and every write is an upsert keyed on that seed key (or a delete-then-insert
// of a parent's children), so running this a hundred times produces exactly the
// same hundred-and-something rows as running it once.
//
// It never writes a plaintext password or a usable token to the database: the
// operator password is bcrypt-hashed at cost 12 from OPERATOR_PASSWORD in the
// environment, and every capability token is stored only as the HMAC digest the
// foundation's hashToken produces.

import { readFileSync } from "node:fs";
import { register } from "node:module";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/* -------------------------------------------------------------------------- */
/* Module resolution                                                           */
/* -------------------------------------------------------------------------- */
//
// Node has no notion of the "@/*" path alias from tsconfig.json, and the
// `server-only` package throws from its default export condition — both of which
// the app's own modules rely on. Rather than add a build step or a dependency,
// the script installs a resolver hook for its own process before it imports
// anything from src/. Hooks must live in a separate module, so it is passed as a
// data: URL. Nothing outside this process is affected.

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolvePath(HERE, "..");
const SRC_URL = pathToFileURL(`${ROOT}/src/`).href;

const HOOKS = `
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SRC = ${JSON.stringify(SRC_URL)};

function firstFile(base) {
  const candidates = [base, base + ".ts", base + ".tsx", base + "/index.ts", base + "/index.tsx"];
  for (const candidate of candidates) {
    try {
      if (statSync(fileURLToPath(candidate)).isFile()) return candidate;
    } catch {}
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  // "server-only" resolves to a module that throws unless the react-server
  // condition is present. The seed IS server code, so the condition is correct.
  const conditions = context.conditions.includes("react-server")
    ? context.conditions
    : [...context.conditions, "react-server"];

  let base = null;
  if (specifier.startsWith("@/")) {
    base = new URL(specifier.slice(2), SRC).href;
  } else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL) {
    base = new URL(specifier, context.parentURL).href;
  }
  if (base !== null) {
    const found = firstFile(base);
    if (found !== null) return { url: found, shortCircuit: true };
  }
  return nextResolve(specifier, { ...context, conditions });
}
`;

register(`data:text/javascript,${encodeURIComponent(HOOKS)}`, import.meta.url);

/* -------------------------------------------------------------------------- */
/* Environment                                                                 */
/* -------------------------------------------------------------------------- */

function loadEnvFile(name: string): void {
  let contents: string;
  try {
    contents = readFileSync(resolvePath(ROOT, name), "utf8");
  } catch {
    return;
  }
  for (const rawLine of contents.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) continue;
    const equals = line.indexOf("=");
    if (equals === -1) continue;
    const key = line.slice(0, equals).trim();
    if (key.length === 0 || process.env[key] !== undefined) continue;
    let value = line.slice(equals + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadEnvFile(".env.local");
loadEnvFile(".env");

/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  const { eq, sql } = await import("drizzle-orm");
  const bcrypt = (await import("bcryptjs")).default;

  const { serverEnv, publicEnv } = await import("@/contracts/env");
  const { hashToken, mintToken, apiKeyPrefix } = await import("@/contracts/tokens");
  const { db } = await import("@/db/client");
  const schema = await import("@/db/schema");
  const demo = await import("@/lib/demo");

  const pepper = serverEnv.tokenPepper;
  const operatorEmail = serverEnv.operatorEmail;
  const operatorPassword = process.env["OPERATOR_PASSWORD"];
  if (operatorPassword === undefined || operatorPassword.length < 8) {
    throw new Error(
      "OPERATOR_PASSWORD must be set to at least 8 characters before seeding. It is never written to the database in plaintext and never committed.",
    );
  }

  const now = Date.now();
  const at = (hoursAgo: number): Date => new Date(now - hoursAgo * 3_600_000);
  const days = (daysAgo: number): Date => new Date(now - daysAgo * 86_400_000);

  /* ---------------------------------------------------------------------- */
  /* Operator                                                               */
  /* ---------------------------------------------------------------------- */

  const passwordHash = await bcrypt.hash(operatorPassword, 12);
  const existingOperator = await db
    .select({ id: schema.operators.id })
    .from(schema.operators)
    .where(sql`lower(${schema.operators.email}) = lower(${operatorEmail})`)
    .limit(1);

  if (existingOperator[0] === undefined) {
    await db.insert(schema.operators).values({
      id: demo.demoUuid(`operator:${operatorEmail.toLowerCase()}`),
      email: operatorEmail,
      passwordHash,
      displayName: "Demo Operator",
    });
  } else {
    await db
      .update(schema.operators)
      .set({ passwordHash, displayName: "Demo Operator" })
      .where(eq(schema.operators.id, existingOperator[0].id));
  }

  /* ---------------------------------------------------------------------- */
  /* Scans and every child row                                              */
  /* ---------------------------------------------------------------------- */

  for (const scan of demo.DEMO_SCANS) {
    const jobValues = {
      id: scan.jobId,
      requestedUrl: scan.requestedUrl,
      normalizedUrl: scan.normalizedUrl,
      host: scan.host,
      status: scan.status,
      source: scan.source,
      profile: scan.profile,
      rulesetId: demo.DEMO_RULESET.id,
      rulesetSemver: demo.DEMO_RULESET.semver,
      rulesetHash: scan.rulesetHash,
      evidenceSchema: demo.DEMO_RULESET.evidenceSchema,
      scannerBuildSha: demo.DEMO_RULESET.scannerBuildSha,
      runTokenHash: hashToken(scan.runToken, pepper, "run"),
      shareTokenHash: hashToken(scan.shareToken, pepper, "share"),
      scoreRaw: scan.score?.rawScore ?? null,
      scoreDisplayed: scan.score?.displayedScore ?? null,
      headlineStatus: scan.score?.headlineStatus ?? null,
      coverage: scan.score?.coverage ?? null,
      pillarScores: scan.score?.pillars ?? [],
      stack: scan.stack,
      psiLighthouseVersion: scan.snapshot.optional.psi?.lighthouseVersion ?? null,
      llmModel: null,
      llmPromptHash: null,
      requestsUsed: scan.requestsUsed,
      decodedBytesUsed: scan.decodedBytesUsed,
      contactEmail: scan.contactEmail,
      demo: true,
      seedKey: scan.seedKey,
      errorClass: scan.errorClass,
      error: scan.error,
      createdAt: scan.createdAt,
      startedAt: scan.startedAt,
      finishedAt: scan.finishedAt,
    };

    await db
      .insert(schema.scanJobs)
      .values(jobValues)
      .onConflictDoUpdate({
        target: schema.scanJobs.seedKey,
        targetWhere: sql`seed_key is not null`,
        set: { ...jobValues, id: undefined },
      });

    // Children are replaced wholesale. Every one of these tables is keyed by
    // job_id, so a delete-then-insert is the simplest idempotent write there is
    // and it cannot leave a stale row behind from an earlier catalog.
    await db.delete(schema.scanSteps).where(eq(schema.scanSteps.jobId, scan.jobId));
    await db.delete(schema.snapshotParts).where(eq(schema.snapshotParts.jobId, scan.jobId));
    await db.delete(schema.checkResults).where(eq(schema.checkResults.jobId, scan.jobId));
    await db.delete(schema.artifacts).where(eq(schema.artifacts.jobId, scan.jobId));
    await db.delete(schema.fixPrompts).where(eq(schema.fixPrompts.jobId, scan.jobId));
    await db.delete(schema.manualTasks).where(eq(schema.manualTasks.jobId, scan.jobId));

    if (scan.steps.length > 0) {
      await db.insert(schema.scanSteps).values(
        scan.steps.map((step) => ({
          id: demo.demoUuid(`${scan.seedKey}:step:${step.key}`),
          jobId: scan.jobId,
          seq: step.seq,
          key: step.key,
          title: step.title,
          kind: step.kind,
          status: step.status,
          deps: [...step.deps],
          attempt: step.status === "pending" ? 0 : 1,
          maxAttempts: 3,
          fence: step.status === "pending" ? null : demo.demoFence(`${scan.seedKey}:${step.key}`),
          leaseUntil: null,
          availableAt: scan.createdAt,
          startedAt: step.status === "pending" ? null : scan.startedAt,
          attemptStartedAt: step.status === "pending" ? null : scan.startedAt,
          finishedAt: step.durationMs === null ? null : scan.finishedAt,
          durationMs: step.durationMs,
          errorClass: step.errorClass,
          error: step.error,
        })),
      );
    }

    if (scan.parts.length > 0) {
      await db.insert(schema.snapshotParts).values(
        scan.parts.map((part) => ({
          jobId: scan.jobId,
          stepKey: part.stepKey,
          schemaVersion: part.schemaVersion,
          fence: part.fence,
          payload: part.payload,
          payloadBytes: part.payloadBytes,
          payloadSha256: part.payloadSha256,
          createdAt: scan.startedAt ?? scan.createdAt,
        })),
      );
    }

    if (scan.results.length > 0) {
      await db.insert(schema.checkResults).values(
        scan.results.map((result) => ({
          id: demo.demoUuid(`${scan.seedKey}:check:${result.checkId}`),
          jobId: scan.jobId,
          checkId: result.checkId,
          checkVersion: result.checkVersion,
          pillar: result.pillar,
          severity: result.severity,
          weight: result.weight,
          state: result.state,
          confirmation: result.confirmation,
          evidenceMode: result.evidenceMode,
          title: result.title,
          summary: result.summary,
          whyItMatters: result.whyItMatters,
          evidence: result.evidence,
          sampling: result.sampling,
          gate: result.gate,
          fix: result.fix,
          notApplicableReason: result.notApplicableReason,
          durationMs: result.durationMs,
        })),
      );
    }

    if (scan.artifacts.length > 0) {
      await db.insert(schema.artifacts).values(
        scan.artifacts.map((artifact) => ({
          id: demo.demoUuid(`${scan.seedKey}:artifact:${artifact.filename}`),
          jobId: scan.jobId,
          kind: artifact.kind,
          filename: artifact.filename,
          language: artifact.language,
          content: artifact.content,
          additive: artifact.additive,
          precheck: artifact.precheck,
          apply: artifact.apply,
          verify: artifact.verify,
          rollback: artifact.rollback,
          notes: artifact.notes,
          ordering: artifact.ordering,
        })),
      );
    }

    if (scan.fixPrompts.length > 0) {
      await db.insert(schema.fixPrompts).values(
        scan.fixPrompts.map((prompt, index) => ({
          id: demo.demoUuid(`${scan.seedKey}:prompt:${prompt.checkId}`),
          jobId: scan.jobId,
          checkId: prompt.checkId,
          builder: prompt.builder,
          prompt: prompt.prompt,
          ordering: index,
        })),
      );
    }

    if (scan.manualTasks.length > 0) {
      await db.insert(schema.manualTasks).values(
        scan.manualTasks.map((task) => ({
          id: demo.demoUuid(`${scan.seedKey}:manual:${task.key}`),
          jobId: scan.jobId,
          key: task.key,
          pillar: task.pillar,
          title: task.title,
          instructions: task.instructions,
          expected: task.expected,
          status: task.status,
          note: task.note,
          updatedAt: scan.finishedAt ?? scan.createdAt,
        })),
      );
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Domain verification — what stands behind the badge                     */
  /* ---------------------------------------------------------------------- */

  const badgeScan = demo.DEMO_SCAN_BY_SEED_KEY.get(demo.BADGE_SCAN_SEED_KEY);
  const verificationToken = badgeScan?.domainVerificationToken ?? null;
  if (verificationToken !== null) {
    const verification = {
      id: demo.demoUuid(`verify:${demo.DEMO_VERIFIED_HOST}`),
      host: demo.DEMO_VERIFIED_HOST,
      method: "well-known" as const,
      token: verificationToken,
      verifiedAt: at(50),
      createdAt: at(52),
      demo: true,
    };
    await db
      .insert(schema.domainVerifications)
      .values(verification)
      .onConflictDoUpdate({
        target: schema.domainVerifications.host,
        set: { ...verification, id: undefined },
      });
  }

  /* ---------------------------------------------------------------------- */
  /* Orders, their events and their deliverables                            */
  /* ---------------------------------------------------------------------- */

  for (const order of demo.DEMO_ORDERS) {
    const linkedScan =
      order.scanSeedKey === null ? null : (demo.DEMO_SCAN_BY_SEED_KEY.get(order.scanSeedKey) ?? null);
    const createdAt = at(order.createdHoursAgo);
    const slaDueAt =
      order.slaHours === null ? null : new Date(createdAt.getTime() + order.slaHours * 3_600_000);
    const deliveredAt =
      order.deliveredAfterHours === null
        ? null
        : new Date(createdAt.getTime() + order.deliveredAfterHours * 3_600_000);

    const orderValues = {
      id: order.id,
      jobId: linkedScan?.jobId ?? null,
      package: order.package,
      priceCents: order.priceCents,
      currency: "USD",
      status: order.status,
      siteUrl: order.siteUrl,
      customerName: order.customerName,
      customerEmail: order.customerEmail,
      intake: order.intake,
      portalTokenHash: hashToken(order.portalToken, pepper, "portal"),
      slaDueAt,
      deliveredAt,
      demo: true,
      seedKey: order.seedKey,
      createdAt,
    };

    await db
      .insert(schema.orders)
      .values(orderValues)
      .onConflictDoUpdate({
        target: schema.orders.seedKey,
        targetWhere: sql`seed_key is not null`,
        set: { ...orderValues, id: undefined },
      });

    await db.delete(schema.orderEvents).where(eq(schema.orderEvents.orderId, order.id));
    await db.delete(schema.deliverables).where(eq(schema.deliverables.orderId, order.id));

    await db.insert(schema.orderEvents).values(
      order.events.map((event, index) => ({
        id: demo.demoUuid(`${order.seedKey}:event:${String(index)}`),
        orderId: order.id,
        kind: event.kind,
        note: event.note,
        actor: event.actor,
        createdAt: new Date(createdAt.getTime() + event.hoursAfterCreated * 3_600_000),
      })),
    );

    await db.insert(schema.deliverables).values(
      order.deliverables.map((deliverable) => ({
        id: demo.demoUuid(`${order.seedKey}:deliverable:${deliverable.kind}:${String(deliverable.ordering)}`),
        orderId: order.id,
        kind: deliverable.kind,
        label: deliverable.label,
        url: deliverable.url,
        checked: deliverable.checked,
        ordering: deliverable.ordering,
        createdAt,
      })),
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Leads                                                                  */
  /* ---------------------------------------------------------------------- */

  const batchValues = {
    id: demo.DEMO_LEAD_BATCH.id,
    name: demo.DEMO_LEAD_BATCH.name,
    source: demo.DEMO_LEAD_BATCH.source,
    total: demo.DEMO_LEADS.length,
    demo: true,
    seedKey: demo.DEMO_LEAD_BATCH.seedKey,
    createdAt: days(4),
  };
  await db
    .insert(schema.leadBatches)
    .values(batchValues)
    .onConflictDoUpdate({
      target: schema.leadBatches.seedKey,
      targetWhere: sql`seed_key is not null`,
      set: { ...batchValues, id: undefined },
    });

  await db.delete(schema.leads).where(eq(schema.leads.batchId, demo.DEMO_LEAD_BATCH.id));
  await db.insert(schema.leads).values(
    demo.DEMO_LEADS.map((lead) => {
      const linked = lead.scanSeedKey === null ? null : (demo.DEMO_SCAN_BY_SEED_KEY.get(lead.scanSeedKey) ?? null);
      return {
        id: demo.demoUuid(`${demo.DEMO_LEAD_BATCH.seedKey}:lead:${lead.host}`),
        batchId: demo.DEMO_LEAD_BATCH.id,
        url: lead.url,
        host: lead.host,
        jobId: linked?.jobId ?? null,
        score: lead.score,
        headlineStatus: lead.headlineStatus,
        topIssues: lead.topIssues,
        status: lead.status,
        outreach: lead.outreach,
        demo: true,
        createdAt: days(4),
      };
    }),
  );

  /* ---------------------------------------------------------------------- */
  /* Monitors and their run history                                         */
  /* ---------------------------------------------------------------------- */

  for (const monitor of demo.DEMO_MONITORS) {
    const lastScan =
      monitor.lastScanSeedKey === null
        ? null
        : (demo.DEMO_SCAN_BY_SEED_KEY.get(monitor.lastScanSeedKey) ?? null);
    const lastRun = monitor.runs[monitor.runs.length - 1];

    const monitorValues = {
      id: monitor.id,
      url: monitor.url,
      host: monitor.host,
      label: monitor.label,
      cadence: monitor.cadence,
      active: monitor.active,
      lastJobId: lastScan?.jobId ?? null,
      lastScore: lastScan?.score?.displayedScore ?? null,
      lastRunAt: lastRun === undefined ? null : days(lastRun.daysAgo),
      demo: true,
      seedKey: monitor.seedKey,
      createdAt: days(20),
    };

    await db
      .insert(schema.monitors)
      .values(monitorValues)
      .onConflictDoUpdate({
        target: schema.monitors.seedKey,
        targetWhere: sql`seed_key is not null`,
        set: { ...monitorValues, id: undefined },
      });

    await db.delete(schema.monitorRuns).where(eq(schema.monitorRuns.monitorId, monitor.id));
    await db.insert(schema.monitorRuns).values(
      monitor.runs.map((run, index) => {
        const runScan = run.scanSeedKey === null ? null : (demo.DEMO_SCAN_BY_SEED_KEY.get(run.scanSeedKey) ?? null);
        return {
          id: demo.demoUuid(`${monitor.seedKey}:run:${String(index)}`),
          monitorId: monitor.id,
          jobId: runScan?.jobId ?? null,
          score: run.score,
          delta: run.delta,
          comparable: run.comparable,
          note: run.note,
          demo: true,
          createdAt: days(run.daysAgo),
        };
      }),
    );
  }

  /* ---------------------------------------------------------------------- */
  /* API keys — hashes with no matching key anywhere                        */
  /* ---------------------------------------------------------------------- */

  for (const key of demo.DEMO_API_KEYS) {
    // Mint, hash, discard. The raw value never leaves this scope, is never
    // printed and is never stored, so none of these rows is a usable credential.
    const throwaway = mintToken();
    const keyValues = {
      id: demo.demoUuid(key.seedKey),
      label: key.label,
      keyHash: hashToken(throwaway, pepper, "api"),
      // Display only. Deliberately NOT apiKeyPrefix(throwaway): showing a real
      // prefix of a real hash would leak eight characters of a live credential
      // shape for no benefit in a demo.
      prefix: key.prefix,
      scopes: [...key.scopes],
      rateLimit: key.rateLimit,
      lastUsedAt: key.lastUsedHoursAgo === null ? null : at(key.lastUsedHoursAgo),
      revokedAt: key.revoked ? days(2) : null,
      demo: true,
      seedKey: key.seedKey,
      createdAt: days(key.createdDaysAgo),
    };
    void apiKeyPrefix;
    await db
      .insert(schema.apiKeys)
      .values(keyValues)
      .onConflictDoUpdate({
        target: schema.apiKeys.seedKey,
        targetWhere: sql`seed_key is not null`,
        set: { ...keyValues, id: undefined },
      });
  }

  /* ---------------------------------------------------------------------- */
  /* Brand and white-label settings (singleton row)                         */
  /* ---------------------------------------------------------------------- */

  await db
    .insert(schema.settings)
    .values({ id: true, brand: demo.DEMO_BRAND, whitelabel: demo.DEMO_WHITELABEL, updatedAt: new Date(now) })
    .onConflictDoUpdate({
      target: schema.settings.id,
      set: { brand: demo.DEMO_BRAND, whitelabel: demo.DEMO_WHITELABEL, updatedAt: new Date(now) },
    });

  /* ---------------------------------------------------------------------- */
  /* Report                                                                 */
  /* ---------------------------------------------------------------------- */

  const appUrl = publicEnv.appUrl.replace(/\/$/u, "");
  const completed = demo.DEMO_SCANS.filter((scan) => scan.status === "succeeded");
  const revenue = demo.demoRevenueCents();
  const sample = demo.DEMO_SCAN_BY_SEED_KEY.get(demo.SAMPLE_REPORT_SEED_KEY);
  const portalOrder = demo.DEMO_ORDERS.find((order) => order.seedKey === demo.PORTAL_ORDER_SEED_KEY);

  const lines = [
    "",
    "Preflight demo seed complete.",
    "",
    `  scans                ${String(demo.DEMO_SCANS.length)} (${String(completed.length)} completed, 1 running, 1 failed)`,
    `  check results        ${String(demo.DEMO_SCANS.reduce((total, scan) => total + scan.results.length, 0))}`,
    `  artifacts            ${String(demo.DEMO_SCANS.reduce((total, scan) => total + scan.artifacts.length, 0))}`,
    `  fix prompts          ${String(demo.DEMO_SCANS.reduce((total, scan) => total + scan.fixPrompts.length, 0))}`,
    `  manual tasks         ${String(demo.DEMO_SCANS.reduce((total, scan) => total + scan.manualTasks.length, 0))}`,
    `  orders               ${String(demo.DEMO_ORDERS.length)}  (revenue derived from these rows: $${(revenue / 100).toFixed(2)})`,
    `  leads                ${String(demo.DEMO_LEADS.length)} in 1 batch, outreach DRAFTED and never sent`,
    `  monitors             ${String(demo.DEMO_MONITORS.length)} with ${String(demo.DEMO_MONITORS.reduce((total, monitor) => total + monitor.runs.length, 0))} runs`,
    `  api keys             ${String(demo.DEMO_API_KEYS.length)} (1 revoked; no raw key exists for any of them)`,
    "",
    "Every row above carries demo = true and a stable seed_key. Re-running this",
    "script updates those same rows; it never creates a second copy.",
    "",
    "  Operator login       " + `${appUrl}/login`,
    "  Email                " + operatorEmail,
    "  Password             the value of OPERATOR_PASSWORD in your environment",
    "                       (bcrypt cost 12 in the database; not printed here so it",
    "                        cannot end up in a CI log)",
    "",
    "  Sample report        " + `${appUrl}${demo.SAMPLE_REPORT_PATH}`,
    "  Same report by id    " + `${appUrl}/r/${demo.SAMPLE_REPORT_JOB_ID}`,
    sample === undefined ? "" : `                       ${sample.host} — score ${String(sample.score?.displayedScore ?? 0)}, coverage ${sample.score?.coverage ?? "0"}%`,
    "",
    "  Customer portal      " + `${appUrl}${demo.PORTAL_PATH}`,
    portalOrder === undefined ? "" : `                       ${portalOrder.customerName} — ${portalOrder.package}, ${portalOrder.status}`,
    "",
    "  Compare (comparable) " + `${appUrl}/compare?a=${demo.COMPARE_BEFORE_JOB_ID}&b=${demo.COMPARE_AFTER_JOB_ID}`,
    "  Compare (refuses)    " + `${appUrl}/compare?a=${demo.COMPARE_INCOMPATIBLE_JOB_ID}&b=${demo.COMPARE_AFTER_JOB_ID}`,
    "  Badge                " + `${appUrl}/badge/${demo.BADGE_SCAN_JOB_ID}`,
    "",
    "Only token digests are stored. The share and portal tokens above are derived",
    "demo values for a demo dataset — do not reuse this scheme for real customers.",
    "",
  ];

  for (const line of lines) console.log(line);
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((error: unknown) => {
    console.error("\nSeed failed.\n");
    console.error(error);
    process.exit(1);
  });
