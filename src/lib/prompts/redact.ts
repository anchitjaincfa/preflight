// src/lib/prompts/redact.ts
//
// A fix prompt is written to be pasted into someone else's tool — Lovable's
// chat, a v0 thread, a Cursor composer. Whatever is in it leaves the user's
// machine. So nothing that looks like a credential may ever reach one, even
// when the finding's own evidence carries a redacted fragment.

/** Patterns that look like live credentials. Deliberately broad. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/gu,                 // OpenAI-style secret key
  /\bsk_(?:live|test)_[A-Za-z0-9]{10,}/gu,     // Stripe secret key
  /\brk_(?:live|test)_[A-Za-z0-9]{10,}/gu,     // Stripe restricted key
  /\bghp_[A-Za-z0-9]{20,}/gu,                  // GitHub PAT
  /\bgithub_pat_[A-Za-z0-9_]{20,}/gu,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/gu,          // Slack
  /\bAKIA[0-9A-Z]{16}\b/gu,                    // AWS access key id
  /\bAIza[0-9A-Za-z_-]{35}\b/gu,               // Google API key
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/gu, // SendGrid
  /\bey[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/gu, // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/gu,
  /\b[A-Za-z0-9+/]{40,}={0,2}\b/gu,            // long opaque base64 blob
];

/** Env var names whose VALUE must never be echoed, even partially. */
const SECRET_KEY_NAMES =
  /\b([A-Z0-9_]*(?:SECRET|PASSWORD|PRIVATE_KEY|SERVICE_ROLE|ACCESS_TOKEN|API_KEY|APIKEY|CLIENT_SECRET|SESSION_KEY)[A-Z0-9_]*)\s*[:=]\s*\S+/gu;

export const REDACTION = "[redacted by Preflight — never paste this anywhere]";

/** Strip anything credential-shaped. Idempotent and pure. */
export function redactSecrets(value: string): string {
  let out = value.replace(SECRET_KEY_NAMES, (_match, name: string) => `${name}=${REDACTION}`);
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, REDACTION);
  }
  return out;
}

/**
 * Check ids whose whole subject is a credential. These get a prompt that talks
 * about rotation and never reproduces the value — not even a redacted one.
 */
const SECRET_CHECK_IDS: readonly string[] = [
  // SEC-009 — a credential signature in the inline HTML.
  "security.inline-credential-signatures",
  // ASSET-006 — a credential signature in a sampled JavaScript bundle.
  "security.bundled-credential-signatures",
];

export function isSecretFinding(checkId: string): boolean {
  return SECRET_CHECK_IDS.includes(checkId);
}
