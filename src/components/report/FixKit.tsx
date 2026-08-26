// src/components/report/FixKit.tsx
//
// The fix kit: every artifact the scan generated, with its content and its
// precheck / apply / verify / rollback, plus a real ZIP download built in the
// browser with jszip from the artifacts already in this report.
//
// Every artifact is additive. A generated CSP always ships as
// Content-Security-Policy-Report-Only — never as an enforcing header we cannot
// prove is safe for a site we only sampled.

"use client";

import * as React from "react";
import { Download, FileWarning, Package } from "lucide-react";
import type { ArtifactSummary } from "@/contracts/api";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CopyButton,
  EmptyState,
  cn,
} from "@/components/ui";

function readme(host: string, artifacts: readonly ArtifactSummary[]): string {
  const lines: string[] = [
    `Preflight fix kit — ${host}`,
    "",
    "Every file in this kit is additive: applying it adds behaviour, it does not",
    "remove any of yours. Each one carries a precheck, an apply, a verify and a",
    "rollback. Do them in that order, and rollback is always one step.",
    "",
  ];
  for (const artifact of artifacts) {
    lines.push(
      `── ${artifact.filename} (${artifact.kind})`,
      `PRECHECK: ${artifact.precheck}`,
      `APPLY:    ${artifact.apply}`,
      `VERIFY:   ${artifact.verify}`,
      `ROLLBACK: ${artifact.rollback}`,
    );
    if (artifact.notes !== null && artifact.notes.length > 0) {
      lines.push(`NOTES:    ${artifact.notes}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export interface FixKitProps {
  artifacts: readonly ArtifactSummary[];
  host: string;
  demo: boolean;
}

export function FixKit({ artifacts, host, demo }: FixKitProps) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    let url: string | null = null;
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      zip.file("README.txt", readme(host, artifacts));
      for (const artifact of artifacts) {
        // Filenames come from the generator and may carry a path (e.g.
        // ".well-known/security.txt"). jszip treats "/" as a folder, which is
        // exactly what we want.
        zip.file(artifact.filename, artifact.content);
      }
      const blob = await zip.generateAsync({ type: "blob" });
      url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `preflight-fix-kit-${host.replace(/[^a-z0-9.-]+/gi, "-")}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } catch {
      setError(
        "The ZIP could not be built in this browser. Every file is still on this page — copy them one at a time with the copy buttons below.",
      );
    } finally {
      const objectUrl = url;
      if (objectUrl !== null) {
        setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
      }
      setBusy(false);
    }
  }

  return (
    <section id="fix-kit" data-print-break="page" className="flex flex-col gap-4">
      <Card>
        <CardHeader
          as="h2"
          icon={Package}
          title="Fix kit"
          description="Generated from what we observed on your site. Every file is additive and reversible."
          actions={
            artifacts.length === 0 ? null : (
              <Button
                icon={Download}
                loading={busy}
                loadingLabel="Building the ZIP"
                onClick={() => {
                  void download();
                }}
                data-print="hide"
              >
                Download ZIP
              </Button>
            )
          }
        />
        <CardBody className="flex flex-col gap-4">
          {demo ? (
            <Alert tone="critical" title="These files are seeded demo data">
              Nothing in this kit was generated from a real site. Do not deploy
              it.
            </Alert>
          ) : null}

          {error !== null ? (
            <Alert tone="warning" title="The download did not start" live>
              {error}
            </Alert>
          ) : null}

          {artifacts.length === 0 ? (
            <EmptyState
              icon={FileWarning}
              title="No artifacts were generated"
              description="Either the deliverables step did not run, or nothing this scan found has a file-shaped fix. We have not put placeholder files here to fill the space."
            />
          ) : (
            <ul className="flex flex-col gap-4">
              {artifacts.map((artifact) => (
                <li
                  key={artifact.filename}
                  className="pf-finding overflow-hidden rounded-card border border-line"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-2 px-3 py-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <code className="font-mono text-sm font-semibold break-all text-ink">
                        {artifact.filename}
                      </code>
                      <Badge tone="neutral" icon={null}>
                        {artifact.kind}
                      </Badge>
                      {artifact.additive ? (
                        <Badge tone="pass" icon={null}>
                          Additive
                        </Badge>
                      ) : (
                        <Badge tone="warning" icon={null}>
                          Replaces existing content
                        </Badge>
                      )}
                    </div>
                    <CopyButton value={artifact.content} label="Copy file" />
                  </div>

                  <pre
                    data-evidence=""
                    className={cn(
                      "max-h-80 overflow-auto bg-surface px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink",
                    )}
                  >
                    <code>{artifact.content}</code>
                  </pre>

                  <dl className="grid gap-x-4 gap-y-1.5 border-t border-line bg-surface-2 px-3 py-2.5 text-xs sm:grid-cols-2">
                    <div>
                      <dt className="font-semibold text-ink-2">Precheck</dt>
                      <dd className="text-ink-2">{artifact.precheck}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-ink-2">Apply</dt>
                      <dd className="text-ink-2">{artifact.apply}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-ink-2">Verify</dt>
                      <dd className="text-ink-2">{artifact.verify}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-ink-2">Rollback</dt>
                      <dd className="text-ink-2">{artifact.rollback}</dd>
                    </div>
                    {artifact.notes !== null && artifact.notes.length > 0 ? (
                      <div className="sm:col-span-2">
                        <dt className="font-semibold text-ink-2">Notes</dt>
                        <dd className="text-ink-2">{artifact.notes}</dd>
                      </div>
                    ) : null}
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </section>
  );
}
