// src/components/scan/ScanRunner.tsx
//
// The pump. A Preflight scan runs as 14 leased steps; something has to ask the
// server to run the next one. That something is this component:
//
//   POST /api/scan/[id]/step   with x-run-token   -> runs exactly one step
//   GET  /api/scan/[id]/status                    -> the authoritative progress
//
// It pumps in a loop and polls status alongside, so the timeline stays truthful
// even when a second tab holds the lease. The run token lives in sessionStorage
// (see handoff.ts) so a refresh resumes rather than strands the job, and when
// nothing is pumping the reader is given a real control to start it again.

"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ExternalLink,
  KeyRound,
  OctagonAlert,
  Play,
  RotateCcw,
} from "lucide-react";
import type { ApiError, ScanProgress, StepResponse } from "@/contracts/api";
import { STEP_GRAPH, type JobStatus } from "@/contracts/jobs";
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  Field,
  Input,
  ProgressBar,
  cn,
} from "@/components/ui";
import { StepTimeline } from "./StepTimeline";
import { readHandoff, reportHref, storeHandoff, type ScanHandoff } from "./handoff";

const POLL_INTERVAL_MS = 1500;
const LEASE_BACKOFF_MS = 1500;
const MAX_PUMP_ITERATIONS = 80;
const MAX_CONSECUTIVE_ERRORS = 3;

const TERMINAL: readonly JobStatus[] = ["succeeded", "failed", "cancelled"];

function isTerminal(status: JobStatus): boolean {
  return TERMINAL.includes(status);
}

/** A pending timeline built from the frozen step graph, so the first paint is
 *  already the real 14 steps rather than a spinner. */
function initialProgress(jobId: string, requestedUrl: string): ScanProgress {
  return {
    jobId,
    status: "queued",
    requestedUrl,
    startedAt: null,
    finishedAt: null,
    completed: 0,
    total: STEP_GRAPH.length,
    steps: STEP_GRAPH.map((spec) => ({
      key: spec.key,
      title: spec.title,
      status: "pending" as const,
      durationMs: null,
      errorClass: null,
    })),
  };
}

async function readApiError(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    const envelope = body as Partial<ApiError>;
    if (envelope.error && typeof envelope.error.message === "string") {
      return envelope.error.message;
    }
  } catch {
    // Non-JSON body (a proxy error page, an empty 502). Fall through.
  }
  return `The server responded with ${response.status}.`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface ScanRunnerProps {
  jobId: string;
  /** Shown until the first status response arrives. */
  requestedUrl: string;
}

export function ScanRunner({ jobId, requestedUrl }: ScanRunnerProps) {
  const router = useRouter();

  const [progress, setProgress] = React.useState<ScanProgress>(() =>
    initialProgress(jobId, requestedUrl),
  );
  const [handoff, setHandoff] = React.useState<ScanHandoff | null>(null);
  const [hydrated, setHydrated] = React.useState(false);
  const [pumping, setPumping] = React.useState(false);
  const [pumpError, setPumpError] = React.useState<string | null>(null);
  const [tokenRejected, setTokenRejected] = React.useState(false);
  const [tokenDraft, setTokenDraft] = React.useState("");
  const [navigating, setNavigating] = React.useState(false);

  const pumpingRef = React.useRef(false);
  const unmountedRef = React.useRef(false);
  const navigatedRef = React.useRef(false);

  React.useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const applyProgress = React.useCallback((next: ScanProgress) => {
    if (unmountedRef.current) return;
    setProgress((current) =>
      // Two writers (the pump and the poller) race; never let the timeline walk
      // backwards because a slow poll landed after a fast step.
      next.completed >= current.completed || isTerminal(next.status)
        ? next
        : current,
    );
  }, []);

  const goToReport = React.useCallback(
    (record: ScanHandoff | null) => {
      if (navigatedRef.current) return;
      navigatedRef.current = true;
      setNavigating(true);
      router.replace(reportHref(jobId, record));
    },
    [jobId, router],
  );

  /* ---------------------------------------------------------------------- */
  /* The pump                                                                */
  /* ---------------------------------------------------------------------- */

  const pump = React.useCallback(
    async (runToken: string, record: ScanHandoff | null) => {
      if (pumpingRef.current) return;
      pumpingRef.current = true;
      setPumping(true);
      setPumpError(null);

      let consecutiveErrors = 0;

      try {
        for (let i = 0; i < MAX_PUMP_ITERATIONS; i += 1) {
          if (unmountedRef.current) return;

          let response: Response;
          try {
            response = await fetch(`/api/scan/${jobId}/step`, {
              method: "POST",
              headers: { "x-run-token": runToken },
              cache: "no-store",
            });
          } catch {
            consecutiveErrors += 1;
            if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
              setPumpError(
                "We lost the connection to the scanner. Your scan is not lost — press Resume scan to pick it up from the last completed step.",
              );
              return;
            }
            await sleep(LEASE_BACKOFF_MS);
            continue;
          }

          if (response.status === 401 || response.status === 403) {
            setTokenRejected(true);
            setPumpError(await readApiError(response));
            return;
          }

          if (response.status === 409) {
            // Another tab or a cron worker holds the step lease. That is the
            // system working — wait for it rather than fighting for the lease.
            consecutiveErrors = 0;
            await sleep(LEASE_BACKOFF_MS);
            continue;
          }

          if (!response.ok) {
            consecutiveErrors += 1;
            const message = await readApiError(response);
            if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
              setPumpError(message);
              return;
            }
            await sleep(LEASE_BACKOFF_MS);
            continue;
          }

          consecutiveErrors = 0;

          let payload: StepResponse;
          try {
            payload = (await response.json()) as StepResponse;
          } catch {
            setPumpError("The scanner returned a response we could not read.");
            return;
          }

          applyProgress(payload.progress);

          if (payload.done || isTerminal(payload.status)) {
            if (payload.status === "succeeded") goToReport(record);
            return;
          }
        }

        setPumpError(
          "This scan has taken more steps than a scan should. It has been left where it is rather than looping forever — press Resume scan to continue, or open the report to see what we already observed.",
        );
      } finally {
        pumpingRef.current = false;
        if (!unmountedRef.current) setPumping(false);
      }
    },
    [applyProgress, goToReport, jobId],
  );

  /* ---------------------------------------------------------------------- */
  /* Resume on mount — a refresh must not strand the job                     */
  /* ---------------------------------------------------------------------- */

  React.useEffect(() => {
    const record = readHandoff(jobId);
    setHandoff(record);
    setHydrated(true);
    if (record !== null) void pump(record.runToken, record);
  }, [jobId, pump]);

  /* ---------------------------------------------------------------------- */
  /* Status poll — the authoritative view, even when we are not pumping      */
  /* ---------------------------------------------------------------------- */

  React.useEffect(() => {
    let stopped = false;

    async function poll() {
      while (!stopped && !unmountedRef.current) {
        try {
          const response = await fetch(`/api/scan/${jobId}/status`, {
            cache: "no-store",
          });
          if (response.ok) {
            const payload = (await response.json()) as ScanProgress;
            applyProgress(payload);
            if (isTerminal(payload.status)) {
              if (payload.status === "succeeded") goToReport(readHandoff(jobId));
              return;
            }
          }
        } catch {
          // Transient. The next tick tries again; the timeline just does not move.
        }
        await sleep(POLL_INTERVAL_MS);
      }
    }

    void poll();
    return () => {
      stopped = true;
    };
  }, [applyProgress, goToReport, jobId]);

  /* ---------------------------------------------------------------------- */
  /* Derived view state                                                      */
  /* ---------------------------------------------------------------------- */

  const finished = isTerminal(progress.status);
  const running = progress.steps.find((step) => step.status === "running");
  const failedSteps = progress.steps.filter((step) => step.status === "failed");
  const percent =
    progress.total === 0
      ? 0
      : Math.round((progress.completed / progress.total) * 100);

  const canResume =
    hydrated && !finished && !pumping && handoff !== null && !tokenRejected;
  const needsToken =
    hydrated && !finished && (handoff === null || tokenRejected);

  function onSubmitToken(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = tokenDraft.trim();
    if (token.length === 0) return;
    const record: ScanHandoff = {
      runToken: token,
      shareToken: handoff?.shareToken ?? null,
      reportUrl: handoff?.reportUrl ?? null,
    };
    storeHandoff(jobId, record);
    setHandoff(record);
    setTokenRejected(false);
    setTokenDraft("");
    void pump(record.runToken, record);
  }

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardHeader
          as="h1"
          title={
            finished
              ? progress.status === "succeeded"
                ? "Scan complete"
                : `Scan ${progress.status}`
              : running !== undefined
                ? running.title
                : "Preparing your scan"
          }
          description={
            <span className="font-mono text-xs break-all text-ink-2">
              {progress.requestedUrl}
            </span>
          }
        />
        <CardBody className="flex flex-col gap-4">
          <ProgressBar
            value={percent}
            label="Scan progress"
            valueText={`${progress.completed} of ${progress.total} steps complete`}
            indeterminate={!finished && progress.completed === 0 && pumping}
          />

          <p className="text-sm text-ink-2">
            {finished
              ? progress.status === "succeeded"
                ? navigating
                  ? "Opening your report…"
                  : "Every step reached a terminal state. Your report is ready."
                : "The scan stopped before it finished. Everything we did observe is still in the report, and every check we could not resolve is reported as UNKNOWN rather than guessed."
              : running !== undefined
                ? `Step ${progress.completed + 1} of ${progress.total}: ${running.title}.`
                : pumping
                  ? "Asking the scanner for the next step…"
                  : "Waiting for a worker to pick up the next step."}
          </p>

          {finished && progress.status === "succeeded" ? (
            <div>
              <Button
                icon={ExternalLink}
                onClick={() => {
                  navigatedRef.current = false;
                  goToReport(handoff);
                }}
              >
                Open the report
              </Button>
            </div>
          ) : null}

          {finished && progress.status !== "succeeded" ? (
            <div>
              <Button
                variant="secondary"
                icon={ExternalLink}
                onClick={() => {
                  navigatedRef.current = false;
                  goToReport(handoff);
                }}
              >
                See what we did observe
              </Button>
            </div>
          ) : null}

          {canResume ? (
            <Alert
              tone="warning"
              title="Nothing is pumping this scan right now"
              actions={
                <Button
                  size="sm"
                  icon={pumping ? undefined : RotateCcw}
                  loading={pumping}
                  onClick={() => {
                    if (handoff !== null) void pump(handoff.runToken, handoff);
                  }}
                >
                  Resume scan
                </Button>
              }
            >
              A Preflight scan only advances while a browser tab or a worker asks
              it to. This tab still holds the run token, so you can pick the job
              up exactly where it stopped — no work is repeated.
            </Alert>
          ) : null}

          {pumpError !== null ? (
            <Alert tone="critical" title="The scan stopped advancing" live>
              {pumpError}
            </Alert>
          ) : null}

          {needsToken ? (
            <Alert
              tone="warning"
              icon={KeyRound}
              title="This tab does not hold the run token"
            >
              <div className="flex flex-col gap-3">
                <p>
                  The run token is the only credential that can advance a scan,
                  and we deliberately keep it out of the URL — so it does not
                  travel with a link you paste somewhere. We are still following
                  this scan&rsquo;s progress below. To advance it from this tab,
                  paste the run token you were given when the scan started.
                </p>
                <form
                  onSubmit={onSubmitToken}
                  className="flex flex-col gap-2 sm:flex-row sm:items-end"
                >
                  <Field
                    label="Run token"
                    className="flex-1"
                    hint="Kept in this tab's session storage only."
                  >
                    {(control) => (
                      <Input
                        {...control}
                        mono
                        value={tokenDraft}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="Paste the run token"
                        onChange={(event) => setTokenDraft(event.target.value)}
                      />
                    )}
                  </Field>
                  <Button type="submit" icon={Play} disabled={tokenDraft.trim().length === 0}>
                    Resume scan
                  </Button>
                </form>
              </div>
            </Alert>
          ) : null}

          {failedSteps.length > 0 ? (
            <Alert
              tone="warning"
              icon={OctagonAlert}
              title={`${failedSteps.length} collection ${failedSteps.length === 1 ? "step" : "steps"} failed`}
            >
              A failed collector is not a failed scan. We will not invent a
              result for evidence we never gathered: every check that depended on{" "}
              {failedSteps.map((step) => step.title).join(", ")} will be reported
              as UNKNOWN, which lowers your coverage figure and leaves your score
              untouched.
            </Alert>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="What we are doing"
          description="Every step of the scan, with what it produced and how long it took."
        />
        <CardBody>
          <StepTimeline steps={progress.steps} />
        </CardBody>
      </Card>

      <p className={cn("text-xs text-ink-3")}>
        Preflight only reports what it can evidence. A single set of HTTP
        requests cannot prove page weight, colour contrast, focus order or
        whether a form actually submits — those arrive in your report as manual
        review tasks, never as invented failures.
      </p>
    </div>
  );
}
