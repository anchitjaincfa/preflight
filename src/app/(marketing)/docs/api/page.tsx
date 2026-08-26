// src/app/(marketing)/docs/api/page.tsx — owned by A8.
// Server component, statically prerenderable, no database access.
//
// Documents the public v1 surface, which is implemented by the platform agent
// under src/app/api/v1/**. The error envelope and its codes are read from
// @/contracts/api so this page cannot drift from the real contract.
//
// The single most important thing this page must convey: POST returns 202
// Accepted, not a report. A scan is a pipeline with a dozen steps and bounded
// network work. Anything that implied an instant result would be a lie.

import type { Metadata } from "next";
import Link from "next/link";
import { Clock, KeyRound, Timer } from "lucide-react";
import type { ApiErrorCode } from "@/contracts/api";
import { SCAN_BUDGET } from "@/contracts/jobs";
import {
  Alert,
  Badge,
  Card,
  CardBody,
  CardHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import { CodeBlock } from "@/components/marketing/CodeBlock";
import { CtaBand } from "@/components/marketing/CtaBand";
import {
  JsonLd,
  breadcrumbNode,
  graph,
  organizationNode,
} from "@/components/marketing/JsonLd";
import { PageHeader, Section, SectionHeading } from "@/components/marketing/Section";

export const metadata: Metadata = {
  title: "API",
  description:
    "The Preflight scan API. POST /api/v1/scan returns 202 Accepted with a status URL to poll; GET /api/v1/scan/{id} returns progress and, once finished, the report. API-key authentication and published rate limits.",
  alternates: { canonical: "/docs/api" },
  openGraph: {
    url: "/docs/api",
    title: "API — Preflight",
    description:
      "Start a scan with POST /api/v1/scan, poll the status URL it returns, and read the report when the job finishes.",
  },
};

const CREATE_REQUEST = `curl -X POST https://preflight.example/api/v1/scan \\
  -H "Authorization: Bearer pf_live_your_key" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://yoursite.lovable.app",
    "profile": "core"
  }'`;

const CREATE_RESPONSE = `HTTP/1.1 202 Accepted
Content-Type: application/json
Location: /api/v1/scan/8f2c1d4a-6b7e-4a10-9c33-5d0e2f7a1b88

{
  "job_id": "8f2c1d4a-6b7e-4a10-9c33-5d0e2f7a1b88",
  "status": "queued",
  "status_url": "/api/v1/scan/8f2c1d4a-6b7e-4a10-9c33-5d0e2f7a1b88",
  "share_token": "s_7Qk2v9RmXbT4",
  "report_url": "/r/s_7Qk2v9RmXbT4"
}`;

const STATUS_RESPONSE = `HTTP/1.1 200 OK
Content-Type: application/json

{
  "job_id": "8f2c1d4a-6b7e-4a10-9c33-5d0e2f7a1b88",
  "status": "running",
  "requested_url": "https://yoursite.lovable.app",
  "completed": 7,
  "total": 14,
  "steps": [
    { "key": "capture_root",   "title": "Fetching the page",        "status": "succeeded" },
    { "key": "fetch_policies", "title": "Reading robots & policies", "status": "succeeded" },
    { "key": "sample_pages",   "title": "Sampling internal pages",   "status": "running" }
  ],
  "report": null
}`;

const ERROR_RESPONSE = `HTTP/1.1 422 Unprocessable Entity
Content-Type: application/json

{
  "error": {
    "code": "TARGET_NOT_ALLOWED",
    "message": "That target cannot be scanned.",
    "detail": "Resolved to a private address."
  }
}`;

interface ErrorRow {
  readonly code: ApiErrorCode;
  readonly meaning: string;
}

const ERROR_CODES: readonly ErrorRow[] = [
  { code: "BAD_REQUEST", meaning: "The body was missing a field or malformed." },
  { code: "INVALID_URL", meaning: "The url could not be parsed as an http or https address." },
  {
    code: "TARGET_NOT_ALLOWED",
    meaning:
      "The target is refused by the fetcher: a private or internal address, a non-standard port, a disallowed scheme, or credentials in the URL. Not retryable.",
  },
  { code: "UNAUTHORIZED", meaning: "No API key, or the key is unknown." },
  { code: "FORBIDDEN", meaning: "The key is valid but not permitted to do this." },
  { code: "NOT_FOUND", meaning: "No job with that id is visible to this key." },
  { code: "RATE_LIMITED", meaning: "You are over a published limit. Retry after the window resets." },
  { code: "CONFLICT", meaning: "The job is in a state that does not allow this operation." },
  {
    code: "DATABASE_UNAVAILABLE",
    meaning: "We could not persist the job. Nothing was started. Safe to retry.",
  },
  { code: "INTERNAL", meaning: "Our fault. Safe to retry with backoff." },
];

export default function ApiDocsPage() {
  return (
    <>
      <JsonLd
        id="ld-api"
        data={graph([
          organizationNode(),
          breadcrumbNode([
            { name: "Preflight", path: "/" },
            { name: "API", path: "/docs/api" },
          ]),
        ])}
      />

      <PageHeader
        eyebrow="Developer docs"
        title="The scan API"
        lede="Start a scan, poll it, read the report. Two endpoints, one authentication scheme, and no endpoint anywhere that pretends a scan is instant."
      />

      {/* The one rule ---------------------------------------------------- */}
      <Section width="default">
        <Alert
          tone="info"
          icon={Clock}
          title="A scan is asynchronous. Always."
        >
          <p>
            <code className="font-mono">POST /api/v1/scan</code> returns{" "}
            <strong>202 Accepted</strong> with a{" "}
            <code className="font-mono">status_url</code>. It never returns a
            report, and there is no parameter that makes it wait for one.
          </p>
          <p className="mt-2">
            A scan is a fourteen-step pipeline that makes up to{" "}
            {SCAN_BUDGET.requests} bounded network requests against a site we do
            not control. It typically finishes in about a minute, and it can
            take longer when the target is slow. Poll the status URL.
          </p>
        </Alert>
      </Section>

      {/* Auth ------------------------------------------------------------ */}
      <Section tone="muted" width="default">
        <SectionHeading
          eyebrow="Authentication"
          title="One API key, sent as a bearer token."
        />
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Card tone="raised">
            <CardBody className="flex flex-col gap-2">
              <span
                aria-hidden="true"
                className="flex size-9 items-center justify-center rounded-control bg-brand-soft text-brand-ink"
              >
                <KeyRound size={17} />
              </span>
              <h3 className="mt-1 text-base font-semibold text-ink">
                Authorization: Bearer
              </h3>
              <p className="text-sm text-ink-2">
                Every v1 request carries{" "}
                <code className="font-mono text-xs">
                  Authorization: Bearer &lt;key&gt;
                </code>
                . Keys are issued in the operator console and are shown once, at
                creation. We store a hash, never the key itself, so a lost key
                is rotated rather than recovered.
              </p>
            </CardBody>
          </Card>
          <Card tone="raised">
            <CardBody className="flex flex-col gap-2">
              <span
                aria-hidden="true"
                className="flex size-9 items-center justify-center rounded-control bg-brand-soft text-brand-ink"
              >
                <Timer size={17} />
              </span>
              <h3 className="mt-1 text-base font-semibold text-ink">
                Server side only
              </h3>
              <p className="text-sm text-ink-2">
                An API key is a server credential. Do not ship it in a browser
                bundle or a mobile app. A share token is the read-only
                credential meant for sharing a single report, and it is the only
                one safe to put in a link.
              </p>
            </CardBody>
          </Card>
        </div>
      </Section>

      {/* Create ---------------------------------------------------------- */}
      <Section width="default">
        <Card tone="raised">
          <CardHeader
            as="h2"
            title={
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone="brand" icon={null}>
                  POST
                </Badge>
                <code className="font-mono text-base">/api/v1/scan</code>
              </span>
            }
            description="Queues a scan and hands back the URL to poll."
          />
          <CardBody className="flex flex-col gap-6">
            <div>
              <h3 className="text-sm font-semibold text-ink">Body</h3>
              <div className="mt-3">
                <Table
                  caption="Request body fields for POST /api/v1/scan"
                  captionHidden
                >
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>Field</TableHeaderCell>
                      <TableHeaderCell>Type</TableHeaderCell>
                      <TableHeaderCell>Notes</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    <TableRow>
                      <TableCell>
                        <code className="font-mono">url</code>
                      </TableCell>
                      <TableCell>string, required</TableCell>
                      <TableCell>
                        An absolute http or https URL that resolves to a public
                        address.
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>
                        <code className="font-mono">profile</code>
                      </TableCell>
                      <TableCell>string, optional</TableCell>
                      <TableCell>
                        <code className="font-mono">core</code> (default) or{" "}
                        <code className="font-mono">extended-psi</code>, which
                        adds the PageSpeed step where a key is configured.
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </div>

            <CodeBlock label="Request" code={CREATE_REQUEST} copyLabel="Copy request" />
            <CodeBlock
              label="202 Accepted"
              code={CREATE_RESPONSE}
              copyLabel="Copy response"
            />

            <p className="text-sm text-ink-2">
              The <code className="font-mono">share_token</code> is the
              read-only credential for this one report. It is what makes{" "}
              <code className="font-mono">report_url</code> openable by somebody
              who has no API key, and it is safe to pass to a customer.
            </p>
          </CardBody>
        </Card>
      </Section>

      {/* Read ------------------------------------------------------------ */}
      <Section width="default">
        <Card tone="raised">
          <CardHeader
            as="h2"
            title={
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone="neutral" icon={null}>
                  GET
                </Badge>
                <code className="font-mono text-base">
                  /api/v1/scan/&#123;id&#125;
                </code>
              </span>
            }
            description="Progress while it runs, and the finished report once it succeeds."
          />
          <CardBody className="flex flex-col gap-6">
            <p className="text-sm text-ink-2">
              Poll the <code className="font-mono">status_url</code> you were
              given. While <code className="font-mono">status</code> is{" "}
              <code className="font-mono">queued</code> or{" "}
              <code className="font-mono">running</code>,{" "}
              <code className="font-mono">report</code> is{" "}
              <code className="font-mono">null</code> and the step list tells you
              where the pipeline has reached. Once it is{" "}
              <code className="font-mono">succeeded</code>, the report is
              included. A poll every two to five seconds is plenty; there is
              nothing to gain from polling faster than the pipeline advances.
            </p>

            <CodeBlock label="200 OK, still running" code={STATUS_RESPONSE} />

            <div>
              <h3 className="text-sm font-semibold text-ink">
                Terminal states
              </h3>
              <p className="mt-2 text-sm text-ink-2">
                <code className="font-mono">succeeded</code>,{" "}
                <code className="font-mono">failed</code> and{" "}
                <code className="font-mono">cancelled</code> are terminal — stop
                polling. A step that failed does not necessarily fail the job:
                checks that depended on it come back as{" "}
                <code className="font-mono">UNKNOWN</code>, which lowers the
                report&rsquo;s coverage without inventing a finding.
              </p>
            </div>
          </CardBody>
        </Card>
      </Section>

      {/* Errors ---------------------------------------------------------- */}
      <Section tone="muted" width="default">
        <SectionHeading
          eyebrow="Errors"
          title="One envelope, everywhere."
          lede="Every failing response in the product uses the same shape, so you write the handling once."
        />
        <div className="mt-8 flex flex-col gap-6">
          <CodeBlock label="Error envelope" code={ERROR_RESPONSE} />
          <Table
            caption="Preflight API error codes and what each means"
            captionHidden
            className="rounded-card border border-line bg-surface"
          >
            <TableHead>
              <TableRow>
                <TableHeaderCell>Code</TableHeaderCell>
                <TableHeaderCell>Meaning</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {ERROR_CODES.map((row) => (
                <TableRow key={row.code}>
                  <TableCell>
                    <code className="font-mono text-xs">{row.code}</code>
                  </TableCell>
                  <TableCell>{row.meaning}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>

      {/* Rate limits ------------------------------------------------------ */}
      <Section width="default">
        <SectionHeading
          eyebrow="Rate limits"
          title="Deliberately low, because every scan touches somebody else's site."
          lede="A scan is not a cheap read. It makes bounded outbound requests against a third party, so the limits protect them as much as us."
        />
        <div className="mt-8 flex flex-col gap-4">
          <Table
            caption="Rate limits for the Preflight v1 API"
            captionHidden
            className="rounded-card border border-line bg-surface"
          >
            <TableHead>
              <TableRow>
                <TableHeaderCell>Operation</TableHeaderCell>
                <TableHeaderCell>Limit</TableHeaderCell>
                <TableHeaderCell>Window</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              <TableRow>
                <TableCell>
                  <code className="font-mono text-xs">POST /api/v1/scan</code>
                </TableCell>
                <TableCell>10 scans</TableCell>
                <TableCell>per key, per hour</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Concurrent scans</TableCell>
                <TableCell>2 running</TableCell>
                <TableCell>per key</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>
                  <code className="font-mono text-xs">
                    GET /api/v1/scan/&#123;id&#125;
                  </code>
                </TableCell>
                <TableCell>600 requests</TableCell>
                <TableCell>per key, per hour</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Same host</TableCell>
                <TableCell>1 scan</TableCell>
                <TableCell>per 10 minutes, across all keys</TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <p className="text-sm text-ink-2">
            Over a limit you get <code className="font-mono">429</code> with{" "}
            <code className="font-mono">RATE_LIMITED</code> and a{" "}
            <code className="font-mono">Retry-After</code> header. Back off and
            honour it; retrying immediately just burns the next window.
          </p>
          <p className="text-sm text-ink-2">
            Within a single scan the scanner is bounded too: about{" "}
            {SCAN_BUDGET.requests} outbound requests and a few megabytes
            decoded, total. Pointing the API at a site does not let anyone use it
            as an amplifier.
          </p>
        </div>
      </Section>

      <Section tone="muted" width="prose">
        <Alert tone="warning" title="Status of this API in this deployment">
          This is a prototype deployment. The v1 endpoints and the key-issuing
          console are part of the build; the limits above are the intended
          policy. Treat this page as the contract to code against, and check the
          response headers for what is actually enforced at the time you call.
        </Alert>
        <p className="mt-6 text-sm text-ink-2">
          If you are not building on it and just want your own site looked at,{" "}
          <Link href="/#scan" className="font-medium text-brand underline">
            the scan on the home page
          </Link>{" "}
          is the same pipeline with no key required.
        </p>
      </Section>

      <CtaBand />
    </>
  );
}
