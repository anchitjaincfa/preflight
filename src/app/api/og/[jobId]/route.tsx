// src/app/api/og/[jobId]/route.tsx
//
// GET /api/og/<jobId> — the share image for a report.
//
// Uses `next/og`, which ships inside Next 16; no dependency is added. The image
// tells the same truth as the report: BLOCKED reads BLOCKED, an unscored scan
// says so, and low coverage is stated next to the figure rather than hidden.
//
// Satori has no Tailwind, so every colour here is a literal from the token set
// in globals.css. The image is rendered in the light palette on purpose — a
// social card has no theme to inherit.

import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { apiError } from "@/contracts/api";
import {
  BLOCKED_SCORE_CAP,
  COVERAGE_INSUFFICIENT,
  COVERAGE_PROVISIONAL,
} from "@/contracts/ruleset";
import { HEADLINE_STYLES } from "@/contracts/design";
import { loadReportByJobId } from "@/components/report/report-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SIZE = { width: 1200, height: 630 };

const INK = "#0b1220";
const INK_2 = "#46536b";
const INK_3 = "#8a93a6";
const SURFACE = "#ffffff";
const SURFACE_2 = "#f6f8fb";
const LINE = "#dde4ee";

const STATUS_COLOR: Readonly<Record<string, string>> = {
  BLOCKED: "#b4232b",
  NOT_READY: "#e1571b",
  NEARLY_READY: "#b7791f",
  LAUNCH_READY: "#0e8a6a",
  INSUFFICIENT_EVIDENCE: "#8a93a6",
};

export async function GET(
  _request: NextRequest,
  context: RouteContext<"/api/og/[jobId]">,
): Promise<Response> {
  const { jobId } = await context.params;
  const bundle = await loadReportByJobId(jobId);

  if (bundle === null) {
    return Response.json(
      apiError("NOT_FOUND", "No scan with that id."),
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const { report } = bundle;
  const status = report.score?.headlineStatus ?? "INSUFFICIENT_EVIDENCE";
  const style = HEADLINE_STYLES[status];
  const accent = STATUS_COLOR[status] ?? INK_3;
  const coverage = report.score?.coverage ?? null;

  const blocked = status === "BLOCKED";
  const insufficient =
    status === "INSUFFICIENT_EVIDENCE" ||
    report.score === null ||
    (coverage !== null && coverage < COVERAGE_INSUFFICIENT);
  const provisional =
    !insufficient &&
    coverage !== null &&
    coverage < COVERAGE_PROVISIONAL;

  const figure = blocked
    ? "BLOCKED"
    : insufficient
      ? "Not scored"
      : `${Math.round(report.score?.displayed ?? 0)}`;

  const caption = blocked
    ? `A confirmed blocker caps this score at ${BLOCKED_SCORE_CAP}/100`
    : insufficient
      ? "Not enough evidence to publish a score — we will not guess one"
      : provisional
        ? `${Math.round(report.score?.displayed ?? 0)} out of 100 · provisional at ${Math.round(coverage ?? 0)}% coverage`
        : `out of 100 · ${Math.round(coverage ?? 0)}% evidence coverage`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          backgroundColor: SURFACE,
          fontFamily: "sans-serif",
          padding: 64,
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div
            style={{
              display: "flex",
              width: 14,
              height: 44,
              backgroundColor: accent,
              borderRadius: 7,
            }}
          />
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 30, fontWeight: 700, color: INK }}>
              Preflight
            </span>
            <span style={{ fontSize: 20, color: INK_3 }}>
              Launch readiness report
            </span>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <span
            style={{
              fontSize: 30,
              color: INK_2,
              maxWidth: 1050,
              overflow: "hidden",
            }}
          >
            {report.job.host}
          </span>
          <span
            style={{
              fontSize: blocked || insufficient ? 96 : 150,
              fontWeight: 700,
              color: blocked ? accent : insufficient ? INK_3 : INK,
              lineHeight: 1,
            }}
          >
            {figure}
          </span>
          <span style={{ fontSize: 30, color: INK_2 }}>{caption}</span>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: `2px solid ${LINE}`,
            paddingTop: 24,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 14,
              backgroundColor: SURFACE_2,
              border: `2px solid ${accent}`,
              borderRadius: 999,
              padding: "10px 24px",
            }}
          >
            <span style={{ fontSize: 26, fontWeight: 600, color: accent }}>
              {style.label}
            </span>
          </div>
          <span style={{ fontSize: 22, color: INK_3 }}>
            {report.job.demo ? "DEMO DATA · " : ""}
            ruleset {report.ruleset.semver} ·{" "}
            {(report.job.finishedAt ?? report.job.createdAt).slice(0, 10)}
          </span>
        </div>
      </div>
    ),
    {
      ...SIZE,
      headers: {
        // A share image is derived from a private report reached by token.
        "Cache-Control": "private, no-store",
      },
    },
  );
}
