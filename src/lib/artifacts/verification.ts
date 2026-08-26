// src/lib/artifacts/verification.ts — the domain-control proof behind the badge.
//
// This file is generated only when a verification token has actually been minted
// for this host. Without one there is nothing truthful to write into it, and a
// placeholder token that verifies nothing is exactly the kind of dead control the
// contract forbids.

import { hasConfirmedBlocker, type ArtifactContext } from "./context";
import type { GeneratedArtifact } from "./types";

export function verificationArtifacts(context: ArtifactContext): readonly GeneratedArtifact[] {
  const token = context.options.verificationToken;
  if (typeof token !== "string" || token.trim().length === 0) return [];
  // A site with a confirmed blocker cannot earn the badge, so proving domain
  // control right now would be busywork. Fix the blocker first.
  if (hasConfirmedBlocker(context)) return [];

  const value = token.trim();

  return [
    {
      kind: "domain-verification",
      filename: ".well-known/preflight-verification",
      language: "text",
      content: `${value}\n`,
      additive: true,
      precheck: `Confirm nothing already answers at ${context.origin}/.well-known/preflight-verification — \`curl -sI ${context.origin}/.well-known/preflight-verification\`. A 200 means a previous token is live and you should replace its contents rather than add a second file. Check too that your host serves dot-directories: some static hosts and some Nginx configs deny anything beginning with a dot, and .well-known is the one exception you have to allow explicitly.`,
      apply: `Save this file at public/.well-known/preflight-verification so it is served at ${context.origin}/.well-known/preflight-verification. The file must contain the token and nothing else — no HTML wrapper, no trailing commentary. Deploy, then press Verify on your report.`,
      verify: `Run \`curl -s ${context.origin}/.well-known/preflight-verification\` and confirm the output is exactly the token, with a 200 status and a text/plain content type. If your framework serves a styled 404 page with a 200 status, this check will appear to pass while returning HTML — read the actual body, not just the status.`,
      rollback: `Delete public/.well-known/preflight-verification and redeploy. The badge for this domain stops being issued at the next verification refresh; nothing else on your site is affected.`,
      notes: `This proves you control ${context.host} — it is what stands between the Launch Ready badge and anyone being able to claim any domain. It carries no other meaning: it does not affect your score, your coverage or how any search engine sees the site. The token is not a secret in the credential sense (it is meant to be publicly fetchable), but it is single-purpose: do not reuse it anywhere else.`,
      ordering: 100,
    },
  ];
}
