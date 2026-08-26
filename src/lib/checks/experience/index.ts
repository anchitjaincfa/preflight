// src/lib/checks/experience/index.ts
// Public entrypoint for the experience check group (A5): accessibility, mobile,
// conversion, trust, the stack fingerprint, the optional-provider checks and the
// manual review checklist.
//
// Everything exported here is a pure, deterministic function of ScanSnapshot.
// The check registry (owned by the integrator) is the only thing that should
// import this module; nothing outside this folder may deep-import its files.

import type { CheckDefinition } from "@/contracts/scanner";
import { a11yChecks } from "./a11y";
import { croChecks } from "./cro";
import { mobileChecks } from "./mobile";
import { stackChecks } from "./stack";
import { trustChecks } from "./trust";

/**
 * Catalog coverage:
 *   A11Y-001..006  accessibility facts readable from served HTML
 *   MOB-001        viewport meta
 *   CRO-001..003   call to action, contact path, offer language
 *   TRUST-001..004 privacy link, terms link, business identity, copyright
 *   TRUST-404      a missing URL returns a real 404
 *   STACK-001      builder fingerprint (diagnostic, weight 0)
 */
export const experienceChecks: readonly CheckDefinition[] = [
  ...a11yChecks,
  ...mobileChecks,
  ...croChecks,
  ...trustChecks,
  ...stackChecks,
];

/** PSI-001..011 and LLM-001..005. UNKNOWN whenever the provider did not run. */
export { optionalChecks } from "./optional";

/** The browser-only checklist, generated conditionally from the snapshot. */
export { generateManualTasks } from "./manual";

/** Populates `StackFingerprint` on the report payload. Diagnostic only. */
export { fingerprintStack } from "./stack";
