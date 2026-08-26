# Preflight build contract

Read this before writing a single line. It is the agreement that lets ten agents write one
codebase without reading each other's work.

## The 20 commandments

1. Base all work on the foundation commit SHA given in your brief; every foundation-owned or
   forbidden-glob file is immutable.
2. Create or replace files only inside your assigned exclusive globs; if the task seems to
   require another path, stop and report it.
3. Do not create commits, branches, tags, or ref updates. Create Git **blobs** and return
   `path <TAB> blob-sha` for every output.
4. Do not add, remove, or upgrade dependencies, and never edit `package.json` or a lockfile.
   Send dependency requests to the integrator.
5. Import canonical types, enums, schemas, env definitions and design tokens from the
   foundation modules. Never duplicate, widen, shadow, or edit them.
6. Import other agents' work only through the public entrypoints named in your brief; never
   deep-import another agent's implementation files.
7. Never change a foundation-defined export, signature, route, payload, column, enum value,
   check ID, or evidence shape. Report a missing contract instead of inventing one.
8. Use the `preflight` Drizzle schema and the shared `db` client for all persistence. Never
   instantiate another client and never issue unqualified SQL.
9. Every database-backed route uses `export const runtime = "nodejs"`. No database URL,
   secret, or token hash may ever reach a client bundle.
10. Use generated `PageProps<"...">` / `RouteContext<"...">`, and `await` params and
    searchParams. Never hand-write replacement param types.
11. Tailwind v4 only. Use foundation tokens. Never create `tailwind.config.*`, never edit
    `globals.css`, never use `@tailwind base/components/utilities`.
12. Only the SafeFetcher may perform outbound I/O to a scan target. A target URL must never be
    passed to `fetch`, `undici`, `axios`, or any SDK directly.
13. Collectors may do I/O and return snapshot parts. Checks are deterministic pure functions of
    `ScanSnapshot` — no I/O, no clock, no randomness.
14. Preserve evidence modes `AUTOMATED | SAMPLED | OPTIONAL | MANUAL_REVIEW | DEMO_DATA`.
    Never let missing, manual, sampled, optional or seeded evidence look automated.
15. Never hold a database transaction across network I/O. Never rely on prepared statements,
    session `SET`, advisory locks, temp tables, `LISTEN/NOTIFY`, or connection identity —
    we run through a transaction-mode pooler.
16. Every mutation, worker step, cron action, seed row and retry must be idempotent via a
    foundation-defined key, token, fence, or conflict clause.
17. Convert absence, timeout, unsupported capability and optional-provider failure into the
    contracted `UNKNOWN` state or a typed error. Never fabricate data; never throw a bare 500.
18. No placeholders, dead controls, hard-coded results, or TODOs on any required demo journey.
19. Tests must be deterministic: fixtures only, no live network, no real clock, no randomness,
    no secrets.
20. Before handoff, run every applicable check and report your blob manifest, the exact
    commands you ran and their real results, your assumptions, and any dependency requests.
    Never claim a check you did not run.

## The honesty model

This product's entire credibility rests on never overclaiming. A single HTTP fetch cannot
prove page weight, colour contrast, focus order, whether a form works, or whether a site is
GDPR compliant. Those are `MANUAL_REVIEW` tasks or `UNKNOWN`, never invented `FAIL`s.

- Sampled results say "in the N pages we sampled", never "sitewide".
- A Supabase `anon` key or Firebase browser key is a public identifier, **not** a leaked
  secret. Never report one as a breach.
- A missing CSP is not an exploitable XSS. A source map is not automatically a vulnerability.
- One request cannot establish uptime; one region cannot establish user TTFB.
- Generated CSP always ships as `Content-Security-Policy-Report-Only`.
- Every artifact is additive and carries PRECHECK / APPLY / VERIFY / ROLLBACK.
- `UNKNOWN` lowers **coverage**, never the score.

## Scoring invariants

- `known = PASS | FAIL` drives the score. `applicable = PASS | FAIL | UNKNOWN` drives coverage.
  `NOT_APPLICABLE` is excluded from both.
- A pillar with no known weight scores `null` — never 0, never 100.
- Only a **CONFIRMED** blocker failure caps the headline at 49 and sets status `BLOCKED`.
- Two scans compare only when ruleset hash, profile and evidence schema all match.

## Ownership

See `ownership.json`. Globs do not overlap. The integrator alone owns `package.json`,
lockfiles, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `vercel.json`,
`src/contracts/**`, `src/db/schema.ts`, `src/db/client.ts`, `src/app/globals.css`,
`src/app/layout.tsx`, `src/components/ui/**`, and the check registry.

## Handoff format

Return exactly:

```
FILES
<path> <blob-sha>
...
COMMANDS RUN
<command> -> <result>
ASSUMPTIONS
- ...
DEPENDENCY REQUESTS
- <package>@<version> needed by <file> because <reason>
```
