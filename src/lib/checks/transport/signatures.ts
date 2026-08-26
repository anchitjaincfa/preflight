// src/lib/checks/transport/signatures.ts
// Credential-signature matching for SEC-009, ASSET-006 and ASSET-007.
//
// The credibility of this product lives in this file, so the rules are strict:
//
//   * A Supabase `anon` / publishable key and a Firebase browser API key are PUBLIC
//     IDENTIFIERS. They are designed to ship in the browser. They are inventoried by
//     ASSET-007 (info) and are never, under any circumstance, reported as a leak.
//   * Only signatures that can belong to nothing but a private or service credential
//     become findings: Stripe live secret keys, provider secret keys, private-key PEM
//     blocks, service-account JSON, and a JWT whose payload literally says
//     "role":"service_role".
//   * Nothing raw is ever emitted. Findings carry a prefix and a fingerprint.
//
// Everything here is a pure function of strings taken from the snapshot.

import type { Anchor, DomFacts, JsonValue, ScanSnapshot } from "@/contracts/scanner";
import { fingerprint, pointerAnchor, redact } from "./shared";

/** Total characters of text we will scan for one check, to keep the work bounded. */
const MAX_SCAN_CHARS = 256 * 1024;

/** How many findings of one kind we surface before switching to a count. */
export const MAX_FINDINGS = 5;

export interface ScanChunk {
  readonly text: string;
  readonly anchor: Anchor;
  /** Human-facing description of where the text came from. */
  readonly where: string;
}

/* ------------------------------------------------------------------ *
 * Base64url (pure, no atob dependency)
 * ------------------------------------------------------------------ */

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function decodeBase64Url(input: string): string | null {
  let bits = 0;
  let accumulator = 0;
  let out = "";
  for (const char of input) {
    const value = B64_ALPHABET.indexOf(char);
    if (value === -1) return null;
    accumulator = (accumulator << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((accumulator >> bits) & 0xff);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Private credential signatures
 * ------------------------------------------------------------------ */

export interface SecretSignature {
  readonly id: string;
  readonly label: string;
  /** What an owner should do about it, in one clause. */
  readonly action: string;
  readonly pattern: RegExp;
}

/**
 * High-confidence PRIVATE credential signatures only. Every entry here is a value
 * the provider documents as server-side-only; none of them is a publishable key.
 */
export const PRIVATE_CREDENTIAL_SIGNATURES: readonly SecretSignature[] = [
  {
    id: "stripe.live_secret_key",
    label: "Stripe live secret key",
    action: "roll the key in the Stripe dashboard immediately",
    pattern: /\bsk_live_[0-9A-Za-z]{16,}\b/gu,
  },
  {
    id: "stripe.live_restricted_key",
    label: "Stripe live restricted key",
    action: "roll the key in the Stripe dashboard",
    pattern: /\brk_live_[0-9A-Za-z]{16,}\b/gu,
  },
  {
    id: "anthropic.secret_key",
    label: "Anthropic API key",
    action: "revoke the key in the Anthropic console",
    pattern: /\bsk-ant-(?:api|admin)[0-9]{2}-[0-9A-Za-z_-]{24,}\b/gu,
  },
  {
    id: "openai.secret_key",
    label: "OpenAI secret API key",
    action: "revoke the key in the OpenAI dashboard",
    pattern: /\bsk-proj-[0-9A-Za-z_-]{24,}\b/gu,
  },
  {
    id: "aws.access_key_id",
    label: "AWS access key ID",
    action: "deactivate the key in IAM and review CloudTrail for use of it",
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/gu,
  },
  {
    id: "google.service_account_key",
    label: "Google service-account credential",
    action: "delete the key in the Google Cloud console and issue a replacement server-side",
    pattern: /"type"\s*:\s*"service_account"/gu,
  },
  {
    id: "pem.private_key",
    label: "Private key block (PEM)",
    action: "treat the key as compromised and reissue it",
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/gu,
  },
  {
    id: "github.token",
    label: "GitHub personal access token",
    action: "revoke the token in GitHub developer settings",
    pattern: /\b(?:ghp_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{40,})\b/gu,
  },
  {
    id: "slack.token",
    label: "Slack bot or user token",
    action: "revoke the token in the Slack app configuration",
    pattern: /\bxox[bpars]-[0-9A-Za-z-]{12,}\b/gu,
  },
  {
    id: "sendgrid.api_key",
    label: "SendGrid API key",
    action: "delete the key in SendGrid settings",
    pattern: /\bSG\.[0-9A-Za-z_-]{20,}\.[0-9A-Za-z_-]{20,}\b/gu,
  },
];

/** Any three-part JWT. We only care about what its payload claims. */
const JWT_PATTERN = /\beyJ[0-9A-Za-z_-]{8,}\.eyJ[0-9A-Za-z_-]{8,}\.[0-9A-Za-z_-]{8,}\b/gu;

/* ------------------------------------------------------------------ *
 * Public client-configuration signatures (ASSET-007 inventory)
 * ------------------------------------------------------------------ */

export interface ClientConfigSignature {
  readonly id: string;
  readonly label: string;
  /** Plain-language statement of what this value is, and what it is not. */
  readonly meaning: string;
  readonly pattern: RegExp;
}

export const CLIENT_CONFIG_SIGNATURES: readonly ClientConfigSignature[] = [
  {
    id: "supabase.project_url",
    label: "Supabase project URL",
    meaning:
      "the public address of your Supabase project — every browser that loads your site sees it, and it is meant to",
    pattern: /https?:\/\/[a-z0-9-]{8,}\.supabase\.(?:co|in)\b/gu,
  },
  {
    id: "supabase.publishable_key",
    label: "Supabase publishable key",
    meaning: "Supabase's newer publishable key format — a browser-side identifier, not a secret",
    pattern: /\bsb_publishable_[0-9A-Za-z_-]{16,}\b/gu,
  },
  {
    id: "firebase.browser_api_key",
    label: "Firebase / Google browser API key",
    meaning:
      "Google's browser API key, which Google documents as public and expects to find in your HTML; it identifies your project and grants nothing on its own",
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/gu,
  },
  {
    id: "firebase.app_config",
    label: "Firebase web app config",
    meaning: "the standard Firebase web config object, which is designed to ship in the browser",
    pattern: /\b(?:authDomain|messagingSenderId|appId)\s*:\s*["'][^"']{4,}["']/gu,
  },
  {
    id: "stripe.publishable_key",
    label: "Stripe publishable key",
    meaning:
      "Stripe's publishable key, which is designed to be visible in the browser and cannot move money on its own",
    pattern: /\bpk_(?:live|test)_[0-9A-Za-z]{16,}\b/gu,
  },
  {
    id: "posthog.project_key",
    label: "PostHog project API key",
    meaning: "PostHog's browser-side project key, which is designed to be public",
    pattern: /\bphc_[0-9A-Za-z]{20,}\b/gu,
  },
];

/**
 * Any string that is about to be shown in a report — a URL, a locator, a snippet —
 * runs through this first. A credential embedded in a query string would otherwise
 * be published by the very check that is meant to protect it. Public identifiers
 * are deliberately left alone: they are not secrets and hiding them would make the
 * ASSET-007 inventory useless.
 */
export function redactCredentials(text: string): string {
  let out = text;
  for (const signature of PRIVATE_CREDENTIAL_SIGNATURES) {
    out = out.replace(new RegExp(signature.pattern.source, signature.pattern.flags), "[redacted]");
  }
  return out.replace(new RegExp(JWT_PATTERN.source, JWT_PATTERN.flags), (token) => {
    const payload = jwtPayload(token);
    return payload !== null && claimsRole(payload, "service_role") ? "[redacted]" : token;
  });
}

/* ------------------------------------------------------------------ *
 * Findings
 * ------------------------------------------------------------------ */

export interface SecretFinding {
  readonly signatureId: string;
  readonly label: string;
  readonly action: string;
  readonly where: string;
  readonly redacted: JsonValue;
  readonly anchor: Anchor;
}

export interface ClientConfigFinding {
  readonly signatureId: string;
  readonly label: string;
  readonly meaning: string;
  readonly where: string;
  readonly redacted: JsonValue;
  readonly anchor: Anchor;
}

function jwtPayload(token: string): string | null {
  const payload = token.split(".")[1];
  if (payload === undefined) return null;
  return decodeBase64Url(payload);
}

function claimsRole(payload: string, role: string): boolean {
  return payload.replace(/\s+/gu, "").includes(`"role":"${role}"`);
}

/**
 * A credential that arrives inside a URL would otherwise travel out again inside
 * the locator, the observation id or the "where" sentence. Strip it from every
 * string we are about to attach to a finding.
 */
function scrub(text: string, value: string): string {
  return value.length === 0 ? text : text.split(value).join("[redacted]");
}

function scrubAnchor(anchor: Anchor, value: string): Anchor {
  return {
    observationId: scrub(anchor.observationId, value),
    jsonPointer: anchor.jsonPointer,
    locator: anchor.locator === null ? null : scrub(anchor.locator, value),
    excerpt: null,
  };
}

/**
 * Scan a bounded set of text chunks for private credential signatures.
 * The evidence anchor deliberately carries no excerpt: an excerpt would contain
 * the candidate credential.
 */
export function scanForPrivateCredentials(chunks: readonly ScanChunk[]): readonly SecretFinding[] {
  const findings: SecretFinding[] = [];
  const seen = new Set<string>();
  let scanned = 0;

  for (const chunk of chunks) {
    if (scanned >= MAX_SCAN_CHARS) break;
    const text = chunk.text.slice(0, MAX_SCAN_CHARS - scanned);
    scanned += text.length;
    const bare: Anchor = { ...chunk.anchor, excerpt: null };

    for (const signature of PRIVATE_CREDENTIAL_SIGNATURES) {
      const pattern = new RegExp(signature.pattern.source, signature.pattern.flags);
      let match = pattern.exec(text);
      while (match !== null) {
        const value = match[0];
        const key = `${signature.id}:${fingerprint(value)}`;
        if (!seen.has(key)) {
          seen.add(key);
          findings.push({
            signatureId: signature.id,
            label: signature.label,
            action: signature.action,
            where: scrub(chunk.where, value),
            redacted: redact(value),
            anchor: scrubAnchor(bare, value),
          });
        }
        match = pattern.exec(text);
      }
    }

    const jwtPattern = new RegExp(JWT_PATTERN.source, JWT_PATTERN.flags);
    let jwtMatch = jwtPattern.exec(text);
    while (jwtMatch !== null) {
      const token = jwtMatch[0];
      const payload = jwtPayload(token);
      if (payload !== null && claimsRole(payload, "service_role")) {
        const key = `jwt.service_role:${fingerprint(token)}`;
        if (!seen.has(key)) {
          seen.add(key);
          findings.push({
            signatureId: "jwt.service_role",
            label: "Supabase service_role key",
            action:
              "rotate the service_role key in Supabase and move it to a server-side environment variable",
            where: scrub(chunk.where, token),
            redacted: redact(token, 12),
            anchor: scrubAnchor(bare, token),
          });
        }
      }
      jwtMatch = jwtPattern.exec(text);
    }
  }

  return findings.slice(0, MAX_FINDINGS * 4);
}

/** Inventory of browser-side configuration. Never a finding, always a fact. */
export function scanForClientConfig(
  chunks: readonly ScanChunk[],
): readonly ClientConfigFinding[] {
  const findings: ClientConfigFinding[] = [];
  const seen = new Set<string>();
  let scanned = 0;

  for (const chunk of chunks) {
    if (scanned >= MAX_SCAN_CHARS) break;
    const text = chunk.text.slice(0, MAX_SCAN_CHARS - scanned);
    scanned += text.length;
    const bare: Anchor = { ...chunk.anchor, excerpt: null };

    for (const signature of CLIENT_CONFIG_SIGNATURES) {
      const pattern = new RegExp(signature.pattern.source, signature.pattern.flags);
      let match = pattern.exec(text);
      while (match !== null) {
        const value = match[0];
        const key = `${signature.id}:${fingerprint(value)}`;
        if (!seen.has(key)) {
          seen.add(key);
          findings.push({
            signatureId: signature.id,
            label: signature.label,
            meaning: signature.meaning,
            where: scrub(chunk.where, value),
            redacted: redact(value, 14),
            anchor: scrubAnchor(bare, value),
          });
        }
        match = pattern.exec(text);
      }
    }

    const jwtPattern = new RegExp(JWT_PATTERN.source, JWT_PATTERN.flags);
    let jwtMatch = jwtPattern.exec(text);
    while (jwtMatch !== null) {
      const token = jwtMatch[0];
      const payload = jwtPayload(token);
      if (payload !== null && claimsRole(payload, "anon")) {
        const key = `jwt.anon:${fingerprint(token)}`;
        if (!seen.has(key)) {
          seen.add(key);
          findings.push({
            signatureId: "supabase.anon_key",
            label: "Supabase anon key",
            meaning:
              "Supabase's anon key, which is a public identifier by design — what protects your data is your Row Level Security policies, and those cannot be seen from outside",
            where: scrub(chunk.where, token),
            redacted: redact(token, 14),
            anchor: scrubAnchor(bare, token),
          });
        }
      }
      jwtMatch = jwtPattern.exec(text);
    }
  }

  return findings.slice(0, MAX_FINDINGS * 4);
}

/* ------------------------------------------------------------------ *
 * Building the bounded corpus we are allowed to scan
 * ------------------------------------------------------------------ */

/**
 * Everything of the served HTML we actually hold: the captured excerpts on the
 * anchors the parser produced, plus the page's text excerpt. We do NOT hold the
 * full response body, and the copy in every check that uses this says so.
 */
export function htmlChunks(snapshot: Readonly<ScanSnapshot>, dom: DomFacts): readonly ScanChunk[] {
  const chunks: ScanChunk[] = [];

  dom.scripts.forEach((script, index) => {
    const text = script.anchor.excerpt?.text;
    if (text === undefined) return;
    chunks.push({
      text,
      anchor: script.anchor,
      where: script.src === null ? `inline script #${index + 1}` : `script tag for ${script.src}`,
    });
  });

  dom.metas.forEach((entry) => {
    const text = entry.anchor.excerpt?.text;
    if (text === undefined) return;
    chunks.push({ text, anchor: entry.anchor, where: `meta ${entry.attribute}="${entry.key}"` });
  });

  dom.jsonLd.forEach((node, index) => {
    const text = node.anchor.excerpt?.text;
    if (text === undefined) return;
    chunks.push({ text, anchor: node.anchor, where: `JSON-LD block #${index + 1}` });
  });

  dom.links.forEach((entry) => {
    const text = entry.anchor.excerpt?.text;
    if (text === undefined) return;
    chunks.push({ text, anchor: entry.anchor, where: `link to ${entry.hrefRaw}` });
  });

  const pageText = dom.text.excerpt?.text;
  if (pageText !== undefined) {
    chunks.push({
      text: pageText,
      anchor: pointerAnchor(snapshot, "/root/dom/text/excerpt", "document text"),
      where: "page text",
    });
  }

  return chunks;
}

/**
 * For sampled assets we hold the URL and the response headers — never the body.
 * A credential in a URL or a header is still directly observed, so it is
 * scannable; anything inside the bundle itself is not, and ASSET-006 says so.
 */
export function assetChunks(snapshot: Readonly<ScanSnapshot>): readonly ScanChunk[] {
  const chunks: ScanChunk[] = [];
  snapshot.samples.assets.forEach((asset, index) => {
    const anchor: Anchor = {
      observationId: asset.id,
      jsonPointer: `/samples/assets/${index}`,
      locator: asset.url,
      excerpt: null,
    };
    chunks.push({ text: asset.url, anchor, where: `the URL of ${asset.url}` });
    const http = asset.http;
    if (http === null) return;
    chunks.push({
      text: `${http.requestedUrl} ${http.finalUrl}`,
      anchor,
      where: `the request we made for ${asset.url}`,
    });
    for (const [name, values] of Object.entries(http.headers)) {
      chunks.push({
        text: `${name}: ${values.join(", ")}`,
        anchor,
        where: `the ${name} header on ${asset.url}`,
      });
    }
  });
  return chunks;
}
