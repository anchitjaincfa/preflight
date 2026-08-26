// src/lib/ops/leads.ts — Lead Radar.
//
// HARD RULE, enforced by the absence of any code that could break it: this
// module DRAFTS outreach and nothing else. There is no mail transport, no
// webhook, no CRM client and no "send" path anywhere in the console. A draft is
// text the operator copies out and sends from their own account.
import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";

import { SEVERITY_STYLES } from "@/contracts/design";
import type { HeadlineStatus } from "@/contracts/ruleset";
import type { JsonValue, Severity } from "@/contracts/scanner";
import { db } from "@/db/client";
import {
  checkResults,
  leadBatches,
  leads,
  scanJobs,
  type LeadStatus,
} from "@/db/schema";
import { parseLeadCsv, type ParsedRow } from "@/lib/ops/csv";
import { enqueueScan } from "@/lib/ops/scan-bridge";
import { MAX_SCANNED_ROWS } from "@/lib/ops/vocabulary";

export {
  MAX_CSV_BYTES,
  MAX_CSV_ROWS,
  MAX_SCANNED_ROWS,
  NEVER_SENT_NOTICE,
} from "@/lib/ops/vocabulary";

export {
  parseLeadCsv,
  summarizeCsv,
  type ParsedCsv,
  type ParsedRow,
  type CsvSummary,
} from "@/lib/ops/csv";

/* -------------------------------------------------------------------------- */
/* Batch creation                                                              */
/* -------------------------------------------------------------------------- */

export interface BatchCreation {
  readonly batchId: string;
  readonly accepted: number;
  readonly scanned: number;
  readonly heldBack: number;
  readonly rejected: number;
  readonly duplicates: number;
  readonly truncated: boolean;
}

/** Invalid rows have no host, but the table's uniqueness needs one. */
function placeholderHost(line: number): string {
  return `!invalid-row-${line}`;
}

export function isPlaceholderHost(host: string): boolean {
  return host.startsWith("!invalid-row-");
}

export async function createLeadBatch(
  name: string,
  csv: string,
): Promise<BatchCreation> {
  const parsed = parseLeadCsv(csv);

  const seen = new Set<string>();
  const valid: ParsedRow[] = [];
  const invalid: ParsedRow[] = [];
  let duplicates = 0;

  for (const row of parsed.rows) {
    if (row.url === null || row.host === null) {
      invalid.push(row);
      continue;
    }
    if (seen.has(row.host)) {
      duplicates += 1;
      continue;
    }
    seen.add(row.host);
    valid.push(row);
  }

  const toScan = valid.slice(0, MAX_SCANNED_ROWS);
  const heldBack = valid.slice(MAX_SCANNED_ROWS);

  const insertedBatch = await db
    .insert(leadBatches)
    .values({
      name,
      source: "csv",
      total: parsed.rows.length,
      demo: false,
    })
    .returning({ id: leadBatches.id });

  const batch = insertedBatch[0];
  if (batch === undefined) {
    throw new Error("lead batch insert returned no row");
  }

  // Scans are created OUTSIDE any transaction (COMMANDMENT 15) and only for
  // rows that already passed validation — an invalid URL never reaches here.
  const scanned: {
    row: ParsedRow;
    jobId: string | null;
    reportUrl: string | null;
    reason: string | null;
  }[] = [];
  for (const row of toScan) {
    const ticket = await enqueueScan({ url: row.url ?? "", source: "lead" });
    scanned.push(
      ticket.ok
        ? { row, jobId: ticket.jobId, reportUrl: ticket.reportUrl, reason: null }
        : { row, jobId: null, reportUrl: null, reason: ticket.reason },
    );
  }

  const values = [
    ...scanned.map((entry) => ({
      batchId: batch.id,
      url: entry.row.url ?? entry.row.raw,
      host: entry.row.host ?? placeholderHost(entry.row.line),
      jobId: entry.jobId,
      status: (entry.jobId === null ? "pending" : "scanning") as LeadStatus,
      outreach: {
        label: entry.row.label ?? "",
        reportUrl: entry.reportUrl ?? "",
        reason: entry.reason ?? "",
      } as JsonValue,
      demo: false,
    })),
    ...heldBack.map((row) => ({
      batchId: batch.id,
      url: row.url ?? row.raw,
      host: row.host ?? placeholderHost(row.line),
      status: "pending" as LeadStatus,
      outreach: {
        label: row.label ?? "",
        reportUrl: "",
        reason: `Held back: this batch is capped at ${MAX_SCANNED_ROWS} scans.`,
      } as JsonValue,
      demo: false,
    })),
    ...invalid.map((row) => ({
      batchId: batch.id,
      url: row.raw,
      host: placeholderHost(row.line),
      status: "invalid" as LeadStatus,
      outreach: {
        label: row.label ?? "",
        reportUrl: "",
        reason: row.reason ?? "Rejected.",
      } as JsonValue,
      demo: false,
    })),
  ];

  if (values.length > 0) {
    await db.insert(leads).values(values).onConflictDoNothing();
  }

  return {
    batchId: batch.id,
    accepted: valid.length,
    scanned: scanned.filter((entry) => entry.jobId !== null).length,
    heldBack: heldBack.length,
    rejected: invalid.length,
    duplicates,
    truncated: parsed.truncatedAt !== null,
  };
}

/* -------------------------------------------------------------------------- */
/* Ranking + drafting                                                          */
/* -------------------------------------------------------------------------- */

export interface LeadIssue {
  readonly checkId: string;
  readonly title: string;
  readonly severity: Severity;
  readonly summary: string;
}

export interface OutreachDraft {
  readonly subject: string;
  readonly body: string;
}

export interface LeadView {
  readonly id: string;
  readonly url: string;
  readonly host: string;
  readonly displayHost: string;
  readonly label: string | null;
  readonly status: LeadStatus;
  readonly jobId: string | null;
  readonly jobStatus: string | null;
  readonly score: number | null;
  readonly headlineStatus: HeadlineStatus | null;
  readonly issues: readonly LeadIssue[];
  readonly reportUrl: string | null;
  readonly reason: string | null;
  readonly draft: OutreachDraft | null;
  readonly demo: boolean;
}

export interface BatchView {
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly total: number;
  readonly demo: boolean;
  readonly createdAtIso: string;
  readonly leads: readonly LeadView[];
  readonly counts: Readonly<Record<LeadStatus, number>>;
}

function outreachField(value: JsonValue | null, key: string): string | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const found = (value as Record<string, JsonValue>)[key];
    if (typeof found === "string" && found.trim().length > 0) return found;
  }
  return null;
}

/**
 * "How broken is it" — lower score first, then more blockers, then more
 * criticals. Deterministic: ties break on host so the list never reshuffles.
 */
function brokennessRank(lead: LeadView): number {
  const base = lead.score === null ? 101 : lead.score;
  const blockerPenalty = lead.issues.filter((i) => i.severity === "blocker").length * 5;
  const criticalPenalty = lead.issues.filter((i) => i.severity === "critical").length * 2;
  return base - blockerPenalty - criticalPenalty;
}

export function buildDraft(
  host: string,
  label: string | null,
  issues: readonly LeadIssue[],
  reportUrl: string | null,
): OutreachDraft | null {
  if (issues.length === 0) return null;
  const who = label ?? host;
  const top = issues.slice(0, 3);
  const bullets = top
    .map(
      (issue) =>
        `- ${SEVERITY_STYLES[issue.severity].label}: ${issue.title} — ${issue.summary}`,
    )
    .join("\n");

  const link =
    reportUrl === null
      ? "(attach the report link before you send this)"
      : reportUrl;

  return {
    subject: `${host}: ${top.length} launch issues we can show you`,
    body: [
      `Hi ${who},`,
      "",
      `I ran ${host} through Preflight, an automated launch-readiness check. Three things stood out, each with the evidence behind it:`,
      "",
      bullets,
      "",
      `The full mini-report, including what we could not verify, is here: ${link}`,
      "",
      "Every finding links to the raw evidence, and anything a single request cannot prove is marked unknown rather than guessed.",
      "",
      "If it is useful, our 48-hour launch package fixes all of it and proves it with a rescan.",
      "",
      "— Preflight",
    ].join("\n"),
  };
}

export async function getBatchView(
  batchId: string,
): Promise<BatchView | null> {
  const batchRows = await db
    .select()
    .from(leadBatches)
    .where(eq(leadBatches.id, batchId))
    .limit(1);
  const batch = batchRows[0];
  if (batch === undefined) return null;

  const leadRows = await db
    .select()
    .from(leads)
    .where(eq(leads.batchId, batchId))
    .orderBy(leads.host);

  const jobIds = leadRows
    .map((row) => row.jobId)
    .filter((value): value is string => value !== null);

  const jobs =
    jobIds.length === 0
      ? []
      : await db
          .select({
            id: scanJobs.id,
            status: scanJobs.status,
            score: scanJobs.scoreDisplayed,
            headlineStatus: scanJobs.headlineStatus,
          })
          .from(scanJobs)
          .where(inArray(scanJobs.id, jobIds));
  const jobById = new Map(jobs.map((job) => [job.id, job]));

  const failures =
    jobIds.length === 0
      ? []
      : await db
          .select({
            jobId: checkResults.jobId,
            checkId: checkResults.checkId,
            title: checkResults.title,
            summary: checkResults.summary,
            severity: checkResults.severity,
            weight: checkResults.weight,
          })
          .from(checkResults)
          .where(
            and(inArray(checkResults.jobId, jobIds), eq(checkResults.state, "FAIL")),
          );

  const issuesByJob = new Map<string, LeadIssue[]>();
  for (const row of failures) {
    const bucket = issuesByJob.get(row.jobId) ?? [];
    bucket.push({
      checkId: row.checkId,
      title: row.title,
      severity: row.severity,
      summary: row.summary,
    });
    issuesByJob.set(row.jobId, bucket);
  }
  for (const bucket of issuesByJob.values()) {
    bucket.sort((a, b) => {
      const rank = SEVERITY_STYLES[a.severity].rank - SEVERITY_STYLES[b.severity].rank;
      return rank !== 0 ? rank : a.checkId.localeCompare(b.checkId);
    });
  }

  const counts: Record<LeadStatus, number> = {
    pending: 0,
    invalid: 0,
    scanning: 0,
    scored: 0,
    drafted: 0,
    archived: 0,
  };

  const views: LeadView[] = leadRows.map((row) => {
    const job = row.jobId === null ? undefined : jobById.get(row.jobId);
    const liveIssues = row.jobId === null ? [] : (issuesByJob.get(row.jobId) ?? []);
    const storedIssues = Array.isArray(row.topIssues)
      ? row.topIssues
          .map((item) => item as Record<string, JsonValue>)
          .filter(
            (item): item is Record<string, JsonValue> =>
              typeof item === "object" && item !== null,
          )
          .map((item) => ({
            checkId: String(item["checkId"] ?? ""),
            title: String(item["title"] ?? ""),
            severity: (String(item["severity"] ?? "warning") as Severity),
            summary: String(item["summary"] ?? ""),
          }))
      : [];
    const issues = (liveIssues.length > 0 ? liveIssues : storedIssues).slice(0, 3);

    const label = outreachField(row.outreach, "label");
    const reportUrl = outreachField(row.outreach, "reportUrl");
    const reason = outreachField(row.outreach, "reason");
    const savedSubject = outreachField(row.outreach, "subject");
    const savedBody = outreachField(row.outreach, "body");

    const score = job?.score ?? row.score ?? null;
    const draft =
      savedSubject !== null && savedBody !== null
        ? { subject: savedSubject, body: savedBody }
        : buildDraft(row.host, label, issues, reportUrl);

    counts[row.status] += 1;

    return {
      id: row.id,
      url: row.url,
      host: row.host,
      displayHost: isPlaceholderHost(row.host) ? "—" : row.host,
      label,
      status: row.status,
      jobId: row.jobId,
      jobStatus: job?.status ?? null,
      score,
      headlineStatus: job?.headlineStatus ?? row.headlineStatus ?? null,
      issues,
      reportUrl,
      reason,
      draft,
      demo: row.demo,
    };
  });

  views.sort((a, b) => {
    const rank = brokennessRank(a) - brokennessRank(b);
    return rank !== 0 ? rank : a.host.localeCompare(b.host);
  });

  return {
    id: batch.id,
    name: batch.name,
    source: batch.source,
    total: batch.total,
    demo: batch.demo,
    createdAtIso: batch.createdAt.toISOString(),
    leads: views,
    counts,
  };
}

export interface BatchSummary {
  readonly id: string;
  readonly name: string;
  readonly total: number;
  readonly demo: boolean;
  readonly createdAtIso: string;
}

export async function listBatches(limit = 50): Promise<BatchSummary[]> {
  const rows = await db
    .select()
    .from(leadBatches)
    .orderBy(desc(leadBatches.createdAt))
    .limit(limit);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    total: row.total,
    demo: row.demo,
    createdAtIso: row.createdAt.toISOString(),
  }));
}

/**
 * Freeze what is currently on screen onto the lead rows. Writes score, the
 * three worst issues and the draft text. Sends nothing, because there is
 * nothing in this codebase that could.
 */
export async function saveBatchDrafts(batchId: string): Promise<number> {
  const view = await getBatchView(batchId);
  if (view === null) return 0;

  let saved = 0;
  for (const lead of view.leads) {
    if (lead.status === "invalid" || lead.status === "archived") continue;
    if (lead.draft === null) continue;

    await db
      .update(leads)
      .set({
        score: lead.score,
        headlineStatus: lead.headlineStatus,
        topIssues: lead.issues.map((issue) => ({
          checkId: issue.checkId,
          title: issue.title,
          severity: issue.severity,
          summary: issue.summary,
        })),
        outreach: {
          label: lead.label ?? "",
          reportUrl: lead.reportUrl ?? "",
          reason: lead.reason ?? "",
          subject: lead.draft.subject,
          body: lead.draft.body,
          // Stated in the row: a draft is never a sent message.
          delivery: "drafted-only-never-sent",
        },
        status: "drafted",
      })
      .where(eq(leads.id, lead.id));
    saved += 1;
  }
  return saved;
}

export async function archiveBatch(batchId: string): Promise<number> {
  const updated = await db
    .update(leads)
    .set({ status: "archived" })
    .where(eq(leads.batchId, batchId))
    .returning({ id: leads.id });
  return updated.length;
}
