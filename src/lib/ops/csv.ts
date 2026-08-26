// src/lib/ops/csv.ts — Lead Radar's CSV reader.
//
// Client-safe on purpose: the paste box shows the operator exactly which rows
// will be scanned, which are held back by the batch cap and which are rejected,
// using the SAME parser the server uses. The preview and the result cannot
// disagree, and an invalid URL is visibly excluded before anything is created.

import { truncate } from "@/lib/ops/format";
import { checkTargetUrl } from "@/lib/ops/url";
import { MAX_CSV_BYTES, MAX_CSV_ROWS, MAX_SCANNED_ROWS } from "@/lib/ops/vocabulary";

export interface ParsedRow {
  readonly line: number;
  readonly raw: string;
  readonly url: string | null;
  readonly host: string | null;
  readonly label: string | null;
  readonly reason: string | null;
}

export interface ParsedCsv {
  readonly rows: readonly ParsedRow[];
  readonly truncatedAt: number | null;
  readonly totalLines: number;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === undefined) break;
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === "," || char === ";" || char === "\t") {
      out.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  out.push(current);
  return out.map((value) => value.trim());
}

/**
 * Accepts `url` or `url,label`, with or without a header row. Every rejected
 * row keeps its reason so the operator can see exactly what was thrown away.
 */
export function parseLeadCsv(input: string): ParsedCsv {
  const text = input.slice(0, MAX_CSV_BYTES);
  const lines = text.split(/\r?\n/);
  const rows: ParsedRow[] = [];
  let truncatedAt: number | null = null;
  let considered = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = (lines[index] ?? "").trim();
    if (line === "") continue;

    const cells = splitCsvLine(line);
    const first = cells[0] ?? "";
    if (index === 0 && /^(url|website|site|domain)$/i.test(first)) continue;

    considered += 1;
    if (rows.length >= MAX_CSV_ROWS) {
      truncatedAt = MAX_CSV_ROWS;
      continue;
    }

    const checked = checkTargetUrl(first);
    const label = (cells[1] ?? "").trim();
    rows.push({
      line: index + 1,
      raw: truncate(line, 200),
      url: checked.ok ? checked.url : null,
      host: checked.ok ? checked.host : null,
      label: label === "" ? null : truncate(label, 80),
      reason: checked.ok ? null : checked.reason,
    });
  }

  return { rows, truncatedAt, totalLines: considered };
}


export interface CsvSummary {
  readonly parsed: number;
  readonly valid: number;
  readonly duplicates: number;
  readonly invalid: readonly ParsedRow[];
  readonly willScan: number;
  readonly heldBack: number;
  readonly truncated: boolean;
}

/** What the operator is shown before they press create. Pure and bounded. */
export function summarizeCsv(input: string): CsvSummary {
  const parsed = parseLeadCsv(input);
  const seen = new Set<string>();
  const invalid: ParsedRow[] = [];
  let valid = 0;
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
    valid += 1;
  }

  return {
    parsed: parsed.rows.length,
    valid,
    duplicates,
    invalid,
    willScan: Math.min(valid, MAX_SCANNED_ROWS),
    heldBack: Math.max(0, valid - MAX_SCANNED_ROWS),
    truncated: parsed.truncatedAt !== null,
  };
}
