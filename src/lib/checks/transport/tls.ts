// src/lib/checks/transport/tls.ts
// Catalog TLS-001..003.
//
// TLS-001 is a blocker, and blockers cap the headline score, so it only ever
// fails on something we watched happen: a handshake the runtime refused to trust,
// or a certificate whose names do not include the host we asked for. There is no
// insecure fallback — a site that speaks no TLS at all is HTTP-002's business,
// not ours.
//
// Every "how long until expiry" figure is measured against the timestamp stored in
// the snapshot, never against the wall clock, so re-running a check over the same
// snapshot gives the same answer forever.

import { resolveWeight } from "@/contracts/ruleset";
import type {
  CheckDefinition,
  CheckResult,
  EvidenceItem,
  FixPlan,
  JsonValue,
  ScanSnapshot,
} from "@/contracts/scanner";
import {
  TLS_REQUIREMENTS,
  ambiguousGate,
  certNameMatches,
  daysBetween,
  evidenceItem,
  failResult,
  gatedResult,
  isHttps,
  listOffenders,
  notApplicableResult,
  observationAnchor,
  passResult,
  plural,
  pointerAnchor,
  primaryTls,
  requirementOutcome,
  tlsProtocolRank,
  unknownResult,
  unmetCapability,
} from "./shared";

const EXPIRY_WARNING_DAYS = 14;
const MIN_TLS_RANK = 12; // TLS 1.2

/** Shared preamble: no TLS observation at all means UNKNOWN, never FAIL. */
type TlsGate =
  | { readonly ok: true; readonly observation: NonNullable<ReturnType<typeof primaryTls>>["observation"]; readonly index: number }
  | { readonly ok: false; readonly result: CheckResult };

function tlsGate(
  snapshot: Readonly<ScanSnapshot>,
  shared: {
    readonly id: `${"infrastructure"}.${string}`;
    readonly catalogId: string;
    readonly pillar: "infrastructure";
    readonly severity: "blocker" | "warning";
    readonly title: string;
    readonly whyItMatters: string;
  },
  gatedSummary: string,
): TlsGate {
  const outcome = requirementOutcome(snapshot, TLS_REQUIREMENTS);
  if (outcome.kind !== "OK") {
    return {
      ok: false,
      result: gatedResult(snapshot, { ...shared, evidence: [], gatedSummary }, outcome),
    };
  }

  const finalUrl = snapshot.target.finalUrl ?? snapshot.root?.http.finalUrl ?? null;
  if (finalUrl !== null && !isHttps(finalUrl)) {
    return {
      ok: false,
      result: notApplicableResult(snapshot, {
        ...shared,
        summary:
          "The page we landed on is not served over HTTPS, so there is no certificate for us to inspect. Getting the site onto HTTPS is the finding to act on, and it is reported separately.",
        notApplicableReason: "The site was not served over HTTPS, so no certificate applies.",
        evidence: [
          evidenceItem(
            "url",
            "Scheme of the URL we ended on",
            { finalUrl },
            "https",
            pointerAnchor(snapshot, "/target/finalUrl", finalUrl),
          ),
        ],
      }),
    };
  }

  const primary = primaryTls(snapshot);
  if (primary === null) {
    return {
      ok: false,
      result: unknownResult(snapshot, {
        ...shared,
        summary:
          "We have no record of a TLS handshake for this scan, so we cannot describe your certificate. That is a gap in our evidence, not a finding about your site.",
        evidence: [],
        gate: ambiguousGate([
          unmetCapability(snapshot, "tls.observed", "no TLS handshake was recorded for this scan"),
        ]),
      }),
    };
  }

  return { ok: true, observation: primary.observation, index: primary.index };
}

/* ------------------------------------------------------------------ *
 * TLS-001 — infrastructure.tls-certificate (blocker)
 * ------------------------------------------------------------------ */

const CERTIFICATE_FIX: FixPlan = {
  summary:
    "Get a valid certificate issued for the exact hostname visitors use, so browsers stop showing a warning page.",
  effort: "M",
  precheck: [
    "Open the site in a browser and read the warning screen. It names the specific problem — expired, wrong name, or an issuer the browser does not trust — and that determines which step below applies.",
    "In your hosting dashboard, look at the domain's certificate status. On Vercel, Netlify, Cloudflare Pages, Webflow and Framer this is issued automatically and the dashboard will say why issuance failed.",
    "Confirm the domain's DNS points at that host. Automatic issuance fails when it does not, and that is by far the most common cause.",
    "Note the exact hostname on the warning: a certificate for example.com does not cover www.example.com unless www is listed on it too.",
  ],
  apply: [
    "If DNS is wrong, correct the record first and wait for it to propagate; issuance usually completes on its own within minutes afterwards.",
    "If the certificate is simply missing or expired, use the host's 'renew' or 'reissue' control rather than installing one by hand.",
    "If the hostname is not covered, add that exact hostname to the domain list in your host so the reissued certificate includes it.",
    "If you manage certificates yourself, reissue and install the full chain — a missing intermediate certificate produces exactly this symptom on some devices and not others.",
  ],
  verify: [
    "Load the site in a private window on a device that has never visited it and confirm there is no warning.",
    "Check both the apex and the www hostname, and check on a phone as well as a laptop.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "There is nothing to roll back: installing a valid certificate is strictly additive, and the previous state was a warning screen.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateCertificate(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "infrastructure.tls-certificate",
    catalogId: "TLS-001",
    pillar: "infrastructure",
    severity: "blocker",
    title: "The certificate is trusted and matches your address",
    whyItMatters:
      "When a certificate is untrusted or made out to the wrong name, the browser does not show your site at all — it shows a full-page red warning telling people the connection is not private. Almost nobody clicks through that. This is one of only two findings we allow to cap your score, and only when we watched the handshake fail.",
  } as const;

  const gate = tlsGate(snapshot, shared, "We did not complete a TLS handshake with your site.");
  if (!gate.ok) return gate.result;

  const { observation, index } = gate;
  const anchor = observationAnchor(
    `tls:${observation.hostname}`,
    `/network/tls/${index}`,
    observation.hostname,
  );
  const wanted = snapshot.target.asciiHostname;
  const nameMatch =
    observation.sanNames.length === 0
      ? null
      : observation.sanNames.some((name) => certNameMatches(wanted, name));

  const observed: JsonValue = {
    hostname: observation.hostname,
    address: observation.address,
    authorized: observation.authorized,
    authorizationError: observation.authorizationError,
    subject: observation.subject,
    issuer: observation.issuer,
    validFrom: observation.validFrom,
    validTo: observation.validTo,
    sanNames: observation.sanNames.slice(0, 10),
    sanNameCount: observation.sanNames.length,
    hostnameCoveredBySan: nameMatch,
  };

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "tls",
      "Certificate presented for your hostname",
      observed,
      "A certificate the runtime trusts, covering the hostname we requested",
      anchor,
    ),
  ];

  const scopeNote = `We checked one endpoint (${observation.address}) for ${observation.hostname}. A site served from several addresses could present a different certificate on another one.`;

  if (!observation.authorized) {
    return failResult(snapshot, {
      ...shared,
      summary: `The TLS handshake with ${observation.hostname} was not trusted${observation.authorizationError === null ? "" : `: ${observation.authorizationError}`}. Visitors will see a full-page browser warning instead of your site. We observed this directly. ${scopeNote}`,
      confirmation: "CONFIRMED",
      fix: CERTIFICATE_FIX,
      evidence,
    });
  }

  if (nameMatch === false) {
    return failResult(snapshot, {
      ...shared,
      summary: `The handshake succeeded, but the certificate does not list ${wanted} among the names it covers (it covers ${listOffenders(observation.sanNames)}). Browsers reject a certificate made out to a different name, so visitors on this address see a warning. ${scopeNote}`,
      confirmation: "CONFIRMED",
      fix: CERTIFICATE_FIX,
      evidence,
    });
  }

  if (nameMatch === null) {
    return unknownResult(snapshot, {
      ...shared,
      summary: `The handshake with ${observation.hostname} was trusted by the runtime, but we did not capture the list of names on the certificate, so we cannot confirm the hostname match ourselves. A trusted handshake is a strong signal that it is fine. ${scopeNote}`,
      evidence,
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "tls.observed",
          "the handshake was trusted but no certificate subject-alternative names were captured",
        ),
      ]),
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The certificate for ${observation.hostname} was trusted and covers the hostname we requested${observation.issuer === null ? "" : `, issued by ${observation.issuer}`}. ${scopeNote}`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * TLS-002 — infrastructure.tls-expiry (warning)
 * ------------------------------------------------------------------ */

const EXPIRY_FIX: FixPlan = {
  summary: "Confirm renewal is automatic, and renew by hand only if it is not.",
  effort: "S",
  precheck: [
    "Check your hosting dashboard first. On Vercel, Netlify, Cloudflare, Webflow, Framer and most modern hosts, certificates renew themselves about thirty days before expiry and a short remaining life is completely normal.",
    "If it renews automatically, confirm the dashboard shows the next renewal date and stop here — there is nothing to do.",
    "If you install certificates yourself, find the renewal command or the provider account and check whether the renewal job is still running.",
  ],
  apply: [
    "If renewal is automatic, no action is needed. Set a calendar reminder for a few days before expiry so you find out if it silently stops working.",
    "If it is manual, renew now rather than close to the date, and install the full certificate chain.",
    "If a renewal job exists but has stopped, fix the job rather than renewing by hand — the same failure will happen next cycle otherwise.",
  ],
  verify: [
    "After renewal, reload the site and check the certificate's new expiry date in the browser's certificate viewer.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Renewing a certificate is additive and reversible in the sense that matters: the previous certificate stays valid until its own expiry date, so nothing breaks if the new one is wrong.",
  ],
  artifactKinds: ["fix_prompt", "checklist"],
};

function evaluateExpiry(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "infrastructure.tls-expiry",
    catalogId: "TLS-002",
    pillar: "infrastructure",
    severity: "warning",
    title: "The certificate is not about to expire",
    whyItMatters:
      "An expired certificate takes a site down as completely as a crashed server, and it does it on a schedule you were told about in advance. Most hosts renew automatically, so this is usually a reassurance rather than a task — but the sites where it is not are the ones that go dark on a Saturday.",
  } as const;

  const gate = tlsGate(snapshot, shared, "We did not complete a TLS handshake with your site.");
  if (!gate.ok) return gate.result;

  const { observation, index } = gate;
  const anchor = observationAnchor(
    `tls:${observation.hostname}`,
    `/network/tls/${index}`,
    observation.hostname,
  );
  const reference = snapshot.job.startedAt;
  const daysLeft =
    observation.validTo === null ? null : daysBetween(reference, observation.validTo);

  const observed: JsonValue = {
    validFrom: observation.validFrom,
    validTo: observation.validTo,
    measuredFrom: reference,
    daysRemainingAtScanTime: daysLeft,
    issuer: observation.issuer,
  };

  const evidence: EvidenceItem[] = [
    evidenceItem(
      "tls",
      "Certificate validity window",
      observed,
      `More than ${EXPIRY_WARNING_DAYS} days remaining when the scan ran`,
      anchor,
    ),
  ];

  if (daysLeft === null) {
    return unknownResult(snapshot, {
      ...shared,
      summary:
        "We did not capture a usable expiry date for the certificate, so we cannot tell you how long it has left.",
      evidence,
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "tls.observed",
          "the certificate's expiry date was missing or unreadable",
        ),
      ]),
    });
  }

  const measuredNote = `Measured against the moment this scan started (${reference}), not against the time you are reading this.`;

  if (daysLeft < 0) {
    return failResult(snapshot, {
      ...shared,
      summary: `The certificate expired ${Math.abs(daysLeft)} ${plural(Math.abs(daysLeft), "day")} before this scan ran. Visitors are seeing a browser warning instead of your site. ${measuredNote}`,
      confirmation: "CONFIRMED",
      fix: EXPIRY_FIX,
      evidence,
    });
  }

  if (daysLeft <= EXPIRY_WARNING_DAYS) {
    return failResult(snapshot, {
      ...shared,
      summary: `The certificate had ${daysLeft} ${plural(daysLeft, "day")} left when we looked, inside the ${EXPIRY_WARNING_DAYS}-day window we flag. If your host renews automatically this is normal and you can mark it accepted after confirming the next renewal date in the dashboard. ${measuredNote}`,
      confirmation: "CONFIRMED",
      fix: EXPIRY_FIX,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The certificate had ${daysLeft} ${plural(daysLeft, "day")} left when we looked${observation.issuer === null ? "" : `, issued by ${observation.issuer}`}. ${measuredNote} We cannot see whether renewal is automatic, so this is not a promise that it will be renewed.`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * TLS-003 — infrastructure.tls-protocol (warning)
 * ------------------------------------------------------------------ */

const PROTOCOL_FIX: FixPlan = {
  summary: "Turn off the old TLS versions at whatever sits in front of your site.",
  effort: "S",
  precheck: [
    "Find what terminates TLS for you: your host, a CDN such as Cloudflare, or a load balancer. That is where the setting lives, not in your application code.",
    "Check the setting's current minimum version and write it down.",
    "Consider who your visitors are. Disabling TLS 1.0 and 1.1 cuts off browsers from roughly a decade ago; for almost every product that is nobody, but it is worth a moment's thought if you sell into locked-down enterprise environments.",
  ],
  apply: [
    "Set the minimum TLS version to 1.2 in that dashboard.",
    "Leave TLS 1.3 enabled — it is the current version and needs no special handling.",
    "Change nothing else while you are in there.",
  ],
  verify: [
    "Load the site in a current browser and confirm it still works.",
    "Check the connection details in the browser and confirm the negotiated protocol is TLS 1.2 or 1.3.",
    "Re-run the Preflight scan.",
  ],
  rollback: [
    "Set the minimum version back to what you wrote down. It is one dropdown and takes effect immediately.",
  ],
  artifactKinds: ["fix_prompt", "config_snippet"],
};

function evaluateProtocol(snapshot: Readonly<ScanSnapshot>): CheckResult {
  const shared = {
    id: "infrastructure.tls-protocol",
    catalogId: "TLS-003",
    pillar: "infrastructure",
    severity: "warning",
    title: "The connection uses a current version of TLS",
    whyItMatters:
      "TLS 1.0 and 1.1 have known weaknesses and were retired by every major browser. Still offering them does not usually harm your visitors — modern browsers will negotiate something better anyway — but it is the kind of thing that fails a customer's security questionnaire and holds up a deal.",
  } as const;

  const gate = tlsGate(snapshot, shared, "We did not complete a TLS handshake with your site.");
  if (!gate.ok) return gate.result;

  const { observation, index } = gate;
  const anchor = observationAnchor(
    `tls:${observation.hostname}`,
    `/network/tls/${index}`,
    observation.hostname,
  );

  const observed: JsonValue = {
    negotiatedProtocol: observation.protocol,
    cipher: observation.cipher,
    alpn: observation.alpn,
    address: observation.address,
  };

  const evidence: EvidenceItem[] = [
    evidenceItem("tls", "Protocol we negotiated", observed, "TLS 1.2 or TLS 1.3", anchor),
  ];

  const scopeNote = `This is the version our client and your server settled on for one connection to ${observation.address}. It does not tell us which older versions you would still accept from a client that asked for one — that needs a dedicated TLS scan.`;

  const rank = tlsProtocolRank(observation.protocol);

  if (rank === null) {
    return unknownResult(snapshot, {
      ...shared,
      summary: `We did not record a protocol version we recognise for this connection${observation.protocol === null ? "" : ` (we saw "${observation.protocol}")`}, so we cannot answer this one.`,
      evidence,
      gate: ambiguousGate([
        unmetCapability(
          snapshot,
          "tls.observed",
          "the negotiated protocol version was missing or not one we recognise",
        ),
      ]),
    });
  }

  if (rank < MIN_TLS_RANK) {
    return failResult(snapshot, {
      ...shared,
      summary: `The connection negotiated ${observation.protocol}, which is below TLS 1.2. Every current browser has retired that version. ${scopeNote}`,
      confirmation: "CONFIRMED",
      fix: PROTOCOL_FIX,
      evidence,
    });
  }

  return passResult(snapshot, {
    ...shared,
    summary: `The connection negotiated ${observation.protocol}${observation.cipher === null ? "" : ` with the ${observation.cipher} cipher`}. ${scopeNote}`,
    evidence,
  });
}

/* ------------------------------------------------------------------ *
 * Definitions
 * ------------------------------------------------------------------ */

export const tlsChecks: readonly CheckDefinition[] = [
  {
    id: "infrastructure.tls-certificate",
    version: 1,
    pillar: "infrastructure",
    severity: "blocker",
    weight: resolveWeight("blocker"),
    requirements: TLS_REQUIREMENTS,
    evaluate: evaluateCertificate,
  },
  {
    id: "infrastructure.tls-expiry",
    version: 1,
    pillar: "infrastructure",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: TLS_REQUIREMENTS,
    evaluate: evaluateExpiry,
  },
  {
    id: "infrastructure.tls-protocol",
    version: 1,
    pillar: "infrastructure",
    severity: "warning",
    weight: resolveWeight("warning"),
    requirements: TLS_REQUIREMENTS,
    evaluate: evaluateProtocol,
  },
];
