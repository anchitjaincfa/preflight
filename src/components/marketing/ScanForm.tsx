"use client";

// src/components/marketing/ScanForm.tsx — the hero URL field. Owned by A8.
//
// This starts a real scan: POST /api/scan -> writeHandoff(response) -> /scan.
// The handoff MUST be written before we navigate. It carries the run token, and
// without it the scan page has no credential to pump the job with.

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Globe, Lock } from "lucide-react";
import type {
  ApiError,
  CreateScanRequest,
  CreateScanResponse,
} from "@/contracts/api";
import { writeHandoff } from "@/components/scan/handoff";
import { Alert, Button, Field, Input } from "@/components/ui";

export interface ScanFormProps {
  /** Rendered under the label. Keep it short — the hero already made the pitch. */
  readonly hint?: React.ReactNode;
  readonly submitLabel?: string;
  /** Hide the read-only reassurance line when the surrounding page says it. */
  readonly showAssurance?: boolean;
  readonly className?: string;
}

/** Narrow an unknown JSON body to the contracted error envelope. */
function asApiError(body: unknown): ApiError | null {
  if (typeof body !== "object" || body === null) return null;
  const candidate = body as { error?: unknown };
  if (typeof candidate.error !== "object" || candidate.error === null) {
    return null;
  }
  const inner = candidate.error as { code?: unknown; message?: unknown };
  if (typeof inner.code !== "string" || typeof inner.message !== "string") {
    return null;
  }
  return body as ApiError;
}

/** Narrow an unknown JSON body to a usable created-scan response. */
function asCreatedScan(body: unknown): CreateScanResponse | null {
  if (typeof body !== "object" || body === null) return null;
  const candidate = body as { jobId?: unknown; runToken?: unknown };
  if (typeof candidate.jobId !== "string" || candidate.jobId.length === 0) {
    return null;
  }
  if (typeof candidate.runToken !== "string" || candidate.runToken.length === 0) {
    return null;
  }
  return body as CreateScanResponse;
}

/**
 * Kind, specific copy for every failure a founder can actually hit. The fetcher
 * refuses private and internal addresses on purpose, so TARGET_NOT_ALLOWED is a
 * design decision to explain, not an error to apologise for.
 */
function messageFor(error: ApiError): string {
  const { code, message } = error.error;
  switch (code) {
    case "INVALID_URL":
      return "That does not look like a web address we can open. Paste the full URL from your browser's address bar, including the https:// part.";
    case "TARGET_NOT_ALLOWED":
      return "We can only scan addresses reachable from the public internet. Local addresses like localhost or 127.0.0.1, private network addresses and unusual ports are refused on purpose — it is the same rule that stops anyone pointing our scanner at somebody else's internal network. Deploy the site, or use the preview URL your builder gave you.";
    case "RATE_LIMITED":
      return "We are running a lot of scans right now. Give it a minute and try again — nothing is wrong with your site.";
    case "DATABASE_UNAVAILABLE":
      return "We could not save the scan just now, so we have not started one. That is our problem, not your site's. Please try again shortly.";
    case "BAD_REQUEST":
      return message;
    default:
      return "Something went wrong on our side before the scan started. Please try again — and if it keeps happening, it is us, not you.";
  }
}

/** Hosts the SSRF fetcher will refuse. Caught here so the founder gets an
 *  explanation instead of a round trip that ends in a rejection. */
function isObviouslyUnreachable(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "0.0.0.0" || host === "[::1]" || host === "[::]") return true;
  if (/^127\./.test(host)) return true;
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^172\.(1[6-9]|2[0-9]|3[01])\./.test(host)) return true;
  if (host === "169.254.169.254") return true;
  return false;
}

/** Accepts what people actually paste: with or without a scheme, with or
 *  without a trailing slash. Returns the normalised URL, or the reason why not. */
function validate(raw: string): { readonly url: string } | string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "Paste the address of the site you would like us to look at.";
  }

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return "That does not look like a web address. It should look like https://yoursite.com.";
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return "We can only scan http and https addresses.";
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return "Please paste the address without a username or password in it.";
  }
  // Checked before the domain-ending rule: bare "localhost" has no dot, and
  // "we cannot reach your own machine" is the useful sentence, not "you are
  // missing a .com".
  if (isObviouslyUnreachable(parsed.hostname)) {
    return "That address only exists on your own machine or network, so we cannot reach it. Deploy the site, or use the preview URL your builder gave you.";
  }
  if (!parsed.hostname.includes(".") && !parsed.hostname.startsWith("[")) {
    return "That address is missing a domain ending, like .com or .app.";
  }

  return { url: parsed.toString() };
}

export function ScanForm({
  hint,
  submitLabel = "Scan my site",
  showAssurance = true,
  className,
}: ScanFormProps) {
  const router = useRouter();
  const [value, setValue] = React.useState("");
  const [fieldError, setFieldError] = React.useState<string | null>(null);
  const [failure, setFailure] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    setFieldError(null);
    setFailure(null);

    const validated = validate(value);
    if (typeof validated === "string") {
      setFieldError(validated);
      return;
    }

    setBusy(true);
    try {
      const payload: CreateScanRequest = {
        url: validated.url,
        source: "public",
      };
      const response = await fetch("/api/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });

      const body: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        const apiError = asApiError(body);
        const text = apiError
          ? messageFor(apiError)
          : "We could not start the scan. Please try again in a moment.";
        const code = apiError === null ? null : apiError.error.code;
        // A bad address belongs on the field. Anything else is not their fault.
        if (code === "INVALID_URL" || code === "TARGET_NOT_ALLOWED") {
          setFieldError(text);
        } else {
          setFailure(text);
        }
        setBusy(false);
        return;
      }

      const created = asCreatedScan(body);
      if (created === null) {
        setFailure(
          "The scan started, but we did not get a usable job back. Please try again.",
        );
        setBusy(false);
        return;
      }

      // Must happen before we navigate: the scan page reads the run token from
      // the handoff in order to pump the job.
      writeHandoff(created);
      router.push(`/scan?job=${encodeURIComponent(created.jobId)}`);
      // Deliberately stay busy — the route change is the next thing they see.
    } catch {
      setFailure(
        "We could not reach Preflight to start the scan. Check your connection and try again.",
      );
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className={className}>
      {/* No explicit id: Field generates one with useId, so the landing page
          can render this form twice without colliding ids. */}
      <Field label="Your site's address" hint={hint} error={fieldError}>
        {(control) => (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={control.id}
              aria-describedby={control["aria-describedby"]}
              aria-invalid={control["aria-invalid"]}
              invalid={control.invalid}
              name="url"
              type="text"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              inputSize="lg"
              icon={Globe}
              mono
              placeholder="https://yoursite.lovable.app"
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                if (fieldError !== null) setFieldError(null);
              }}
              disabled={busy}
              className="sm:min-w-0 sm:flex-1"
            />
            <Button
              type="submit"
              size="lg"
              loading={busy}
              loadingLabel="Starting your scan"
              iconRight={ArrowRight}
              className="shrink-0"
            >
              {busy ? "Starting" : submitLabel}
            </Button>
          </div>
        )}
      </Field>

      {failure !== null ? (
        <Alert
          tone="critical"
          live
          className="mt-3"
          title="We could not start the scan"
        >
          {failure}
        </Alert>
      ) : null}

      {showAssurance ? (
        <p className="mt-3 flex items-start gap-1.5 text-xs text-ink-2">
          <Lock size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>
            Read-only. We request public pages the way a search engine does — no
            login, no forms submitted, nothing written.
          </span>
        </p>
      ) : null}
    </form>
  );
}
