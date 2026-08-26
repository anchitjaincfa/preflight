"use client";

import * as React from "react";
import { Eye, Save } from "lucide-react";

import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Field,
  Select,
  Textarea,
  cn,
} from "@/components/ui";
import { EVIDENCE_MODE_STYLES, PILLAR_ICONS, PILLAR_LABELS } from "@/contracts/design";
import { formatDateTime } from "@/lib/ops/format";
import type { ManualJobView, ManualTaskView } from "@/lib/ops/manual";
import {
  saveManualTaskAction,
  type ManualFormState,
} from "@/lib/ops/manual-actions";
import {
  MANUAL_STATUSES,
  MANUAL_STATUS_CLASSES,
  MANUAL_STATUS_LABELS,
  MAX_MANUAL_NOTE,
} from "@/lib/ops/vocabulary";

const STATUS_OPTIONS = MANUAL_STATUSES.map((status) => ({
  value: status,
  label: MANUAL_STATUS_LABELS[status],
}));

const INITIAL: ManualFormState = { ok: false, message: "", taskKey: null };

function ManualTaskRow({ jobId, task }: { jobId: string; task: ManualTaskView }) {
  const [state, formAction, pending] = React.useActionState(
    saveManualTaskAction,
    INITIAL,
  );
  const Icon = PILLAR_ICONS[task.pillar];

  return (
    <Card>
      <CardHeader
        as="h3"
        icon={Icon}
        title={task.title}
        description={PILLAR_LABELS[task.pillar]}
        actions={
          <span
            className={cn(
              "inline-flex h-6 items-center rounded-pill border px-2 text-xs font-medium",
              MANUAL_STATUS_CLASSES[task.status],
            )}
          >
            {MANUAL_STATUS_LABELS[task.status]}
          </span>
        }
      />
      <CardBody className="flex flex-col gap-4">
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <p className="text-xs font-medium tracking-wide text-ink-2 uppercase">
              What to do
            </p>
            <p className="mt-1 text-sm text-ink">{task.instructions}</p>
          </div>
          <div>
            <p className="text-xs font-medium tracking-wide text-ink-2 uppercase">
              What good looks like
            </p>
            <p className="mt-1 text-sm text-ink">{task.expected}</p>
          </div>
        </div>

        <form action={formAction} className="flex flex-col gap-3">
          <input type="hidden" name="jobId" value={jobId} />
          <input type="hidden" name="taskKey" value={task.key} />

          <div className="grid gap-3 md:grid-cols-[minmax(0,240px)_1fr]">
            <Field label="Outcome">
              {(control) => (
                <Select
                  {...control}
                  name="status"
                  options={STATUS_OPTIONS}
                  defaultValue={task.status}
                />
              )}
            </Field>
            <Field
              label="What you observed"
              hint={`Recorded as a human observation. Up to ${MAX_MANUAL_NOTE} characters.`}
            >
              {(control) => (
                <Textarea
                  {...control}
                  name="note"
                  rows={2}
                  maxLength={MAX_MANUAL_NOTE}
                  defaultValue={task.note ?? ""}
                  placeholder="Checked in Safari 18 on iPhone; the menu opens and traps focus correctly."
                />
              )}
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" size="sm" icon={Save} loading={pending}>
              Save observation
            </Button>
            <span className="text-xs text-ink-3">
              Last updated {formatDateTime(task.updatedAtIso)}
            </span>
          </div>

          {state.message !== "" && state.taskKey === task.key ? (
            <Alert tone={state.ok ? "pass" : "critical"} live>
              {state.message}
            </Alert>
          ) : null}
        </form>
      </CardBody>
    </Card>
  );
}

export function ManualChecklist({ view }: { view: ManualJobView }) {
  const style = EVIDENCE_MODE_STYLES.MANUAL_REVIEW;

  return (
    <div className="flex flex-col gap-5">
      <Alert tone="warning" title="Manual review sits alongside the automated evidence" icon={Eye}>
        {style.tooltip} Anything you record here is stored as a human observation on the manual
        checklist. It never overwrites, re-scores or silently alters an automated result — the{" "}
        {view.automated.PASS + view.automated.FAIL + view.automated.UNKNOWN +
          view.automated.NOT_APPLICABLE}{" "}
        automated results for this scan are untouched by this screen.
      </Alert>

      <div className="flex flex-wrap gap-2">
        <Badge state="PASS" size="sm">
          {view.automated.PASS} automated pass
        </Badge>
        <Badge state="FAIL" size="sm">
          {view.automated.FAIL} automated fail
        </Badge>
        <Badge state="UNKNOWN" size="sm">
          {view.automated.UNKNOWN} unknown
        </Badge>
        <Badge state="NOT_APPLICABLE" size="sm">
          {view.automated.NOT_APPLICABLE} not applicable
        </Badge>
      </div>

      {view.tasks.length === 0 ? (
        <EmptyState
          icon={Eye}
          title="No manual checks for this scan"
          description="Manual tasks are generated during the experience checks. This scan produced none."
        />
      ) : (
        <ul className="flex flex-col gap-4">
          {view.tasks.map((task) => (
            <li key={task.id}>
              <ManualTaskRow jobId={view.jobId} task={task} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
