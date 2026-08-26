// src/lib/demo/findings.ts — CheckResult -> ReportFinding, the same mapping the
// report route performs, so the seeded fix prompts are generated from exactly
// what the report will show.

import type { ReportFinding } from "@/contracts/api";
import type { CheckResult } from "@/contracts/scanner";

export function toReportFinding(result: CheckResult): ReportFinding {
  return {
    checkId: result.checkId,
    pillar: result.pillar,
    severity: result.severity,
    state: result.state,
    confirmation: result.confirmation,
    evidenceMode: result.evidenceMode,
    title: result.title,
    summary: result.summary,
    whyItMatters: result.whyItMatters,
    evidence: result.evidence.map((item) => ({
      kind: item.kind,
      label: item.label,
      observed: item.observed,
      expected: item.expected,
      locator: item.source.locator,
      excerpt: item.source.excerpt?.text ?? null,
    })),
    sampling:
      result.sampling === null
        ? null
        : {
            unit: result.sampling.unit,
            selected: result.sampling.selected,
            completed: result.sampling.completed,
            populationTotal: result.sampling.populationKnown ? result.sampling.populationTotal : null,
            truncated: result.sampling.truncated,
            note: result.sampling.selectionNote,
          },
    gate:
      result.gate === null
        ? null
        : {
            reason: result.gate.reason,
            unmet: result.gate.unmet.map(
              (item) => `${item.capability} — ${item.state.toLowerCase()}: ${item.reason}`,
            ),
          },
    notApplicableReason: result.notApplicableReason,
    fix: result.fix,
  };
}
