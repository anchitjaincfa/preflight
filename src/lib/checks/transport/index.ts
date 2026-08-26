// src/lib/checks/transport/index.ts
// Public entrypoint for the transport check group (A3): the root HTTP response,
// response headers, security headers, performance signals readable from markup,
// DNS, TLS and the bounded asset sample.
//
// Everything exported here is a pure, deterministic function of ScanSnapshot:
// no I/O, no clock, no randomness, and durationMs is always 0 because the runner
// overwrites it. The check registry (owned by the integrator) is the only thing
// that should import this module; nothing outside this folder may deep-import
// its files.

import type { CheckDefinition } from "@/contracts/scanner";
import { assetChecks } from "./assets";
import { dnsChecks } from "./dns";
import { httpChecks } from "./http";
import { perfChecks } from "./perf";
import { securityChecks } from "./security";
import { tlsChecks } from "./tls";

/**
 * Catalog id -> contract id. The catalog id also travels on every result, in the
 * evidence item labelled "Preflight catalog reference".
 *
 *   HTTP-001   infrastructure.http-reachable                 blocker
 *   HTTP-002   security.https-final-url                      critical
 *   HTTP-003   infrastructure.redirect-chain                 warning
 *   HTTP-004   infrastructure.html-content-type              critical
 *   HTML-001   infrastructure.html-substance                 info (weight 0)
 *   PERF-001   performance.scanner-ttfb                      warning
 *   PERF-002   performance.root-html-bytes                   warning
 *   PERF-003   performance.blocking-markup                   warning
 *   PERF-004   performance.image-markup                      warning
 *   PERF-005   performance.font-loading                      warning
 *   SEC-001    security.hsts                                 warning
 *   SEC-002    security.csp                                  warning
 *   SEC-003    security.framing                              warning
 *   SEC-004    security.nosniff                              warning
 *   SEC-005    security.referrer-policy                      warning
 *   SEC-006    security.permissions-policy                   info (weight 0)
 *   SEC-007    security.mixed-content                        critical
 *   SEC-008    security.cookie-flags                         warning
 *   SEC-009    security.inline-credential-signatures         critical
 *   DNS-001    infrastructure.dns-resolution                 info (weight 0)
 *   DNS-002    infrastructure.custom-domain                  warning
 *   DNS-003    infrastructure.apex-www-convergence           warning
 *   DNS-004    infrastructure.hosting-provider-hints         info (weight 0)
 *   TLS-001    infrastructure.tls-certificate                blocker
 *   TLS-002    infrastructure.tls-expiry                     warning
 *   TLS-003    infrastructure.tls-protocol                   warning
 *   ASSET-001  performance.asset-reachability                critical  (SAMPLED)
 *   ASSET-002  performance.asset-caching                     warning   (SAMPLED)
 *   ASSET-003  performance.asset-byte-budget                 warning   (SAMPLED)
 *   ASSET-004  performance.image-weight                      warning   (SAMPLED)
 *   ASSET-005  security.source-maps                          warning   (SAMPLED)
 *   ASSET-006  security.bundled-credential-signatures        critical  (SAMPLED)
 *   ASSET-007  security.client-config-inventory              info (weight 0)
 *
 * Only two of these are blockers — HTTP-001 and TLS-001 — and each fails only on
 * a condition we observed directly, because a CONFIRMED blocker caps the headline
 * score.
 */
export const transportChecks: readonly CheckDefinition[] = [
  ...httpChecks,
  ...perfChecks,
  ...securityChecks,
  ...dnsChecks,
  ...tlsChecks,
  ...assetChecks,
];

/** Catalog ids this group is responsible for, for coverage assertions. */
export const TRANSPORT_CATALOG_IDS: readonly string[] = [
  "HTTP-001", "HTTP-002", "HTTP-003", "HTTP-004",
  "HTML-001",
  "PERF-001", "PERF-002", "PERF-003", "PERF-004", "PERF-005",
  "SEC-001", "SEC-002", "SEC-003", "SEC-004", "SEC-005",
  "SEC-006", "SEC-007", "SEC-008", "SEC-009",
  "DNS-001", "DNS-002", "DNS-003", "DNS-004",
  "TLS-001", "TLS-002", "TLS-003",
  "ASSET-001", "ASSET-002", "ASSET-003", "ASSET-004",
  "ASSET-005", "ASSET-006", "ASSET-007",
];
