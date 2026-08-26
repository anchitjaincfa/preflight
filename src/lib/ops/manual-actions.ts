"use server";

// src/lib/ops/manual-actions.ts — server actions for the manual checklist.
// Every export is an async function, as the "use server" directive requires.
// Next's server-action transport already enforces a same-origin POST, and the
// operator session is re-checked here rather than trusted from the client.

import { revalidatePath } from "next/cache";

import { currentOperator } from "@/lib/ops/session";
import { updateManualTask } from "@/lib/ops/manual";
import { MAX_MANUAL_NOTE, parseManualStatus } from "@/lib/ops/vocabulary";
import { isUuid } from "@/lib/ops/url";

export interface ManualFormState {
  readonly ok: boolean;
  readonly message: string;
  readonly taskKey: string | null;
}

export async function saveManualTaskAction(
  _previous: ManualFormState,
  formData: FormData,
): Promise<ManualFormState> {
  const session = await currentOperator();
  if (session === null) {
    return { ok: false, message: "Your session expired. Sign in again.", taskKey: null };
  }

  const jobId = formData.get("jobId");
  const taskKey = formData.get("taskKey");
  const status = parseManualStatus(formData.get("status"));
  const noteRaw = formData.get("note");

  if (typeof jobId !== "string" || !isUuid(jobId)) {
    return { ok: false, message: "That scan does not exist.", taskKey: null };
  }
  if (typeof taskKey !== "string" || taskKey.length === 0 || taskKey.length > 120) {
    return { ok: false, message: "That checklist item does not exist.", taskKey: null };
  }
  if (status === null) {
    return { ok: false, message: "Pick an outcome for this check.", taskKey };
  }
  const note = typeof noteRaw === "string" ? noteRaw.slice(0, MAX_MANUAL_NOTE) : null;

  try {
    const result = await updateManualTask(jobId, taskKey, status, note);
    if (result.ok) revalidatePath(`/console/manual/${jobId}`);
    return { ok: result.ok, message: result.message, taskKey };
  } catch {
    return {
      ok: false,
      message: "That could not be saved. Nothing was changed.",
      taskKey,
    };
  }
}
