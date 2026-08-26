# Acceptance tests


## Deterministic scanner corpus

Check these fixtures into `tests/fixtures/sites` as source and into a separately deployed public fixture host for Vercel smoke tests:

1. `golden-static`: complete metadata, JSON-LD, headings, accessible forms, security headers, robots, sitemap, llms, manifest and real 404.
2. `kitchen-sink-broken`: duplicate/missing titles, bad canonical, missing alt/labels, mixed headings, insecure headers, broken internal links, soft 404.
3. `spa-shell`: empty `#root` plus scripts and no meaningful server HTML.
4. `next-streamed-metadata`: Next-style metadata emitted after the initial shell.
5. `redirect-chain`: HTTP→HTTPS→canonical, plus relative and protocol-relative redirects.
6. `robots-disallow`: disallowed sampled paths and multiple sitemap directives.
7. `large-sitemap`: more entries than the sampling cap, deterministically ordered.
8. `sampling-heavy`: more pages, links, assets and images than every cap.
9. `malformed-html`: broken tags, duplicate attributes and invalid JSON-LD.
10. `soft-404`: unknown paths return 200 with near-identical “not found” content.
11. `partial-timeout`: some subresources hang or terminate early.
12. `compression-bomb`: gzip/Brotli bodies that exceed decoded and ratio limits.
13. `non-html-root`: PDF/image/JSON root.
14. `unicode-idn`: Unicode input and canonical ASCII hostname.
15. `provider-absent`: no PSI/LLM keys.
16. `provider-present`: recorded deterministic PSI/LLM adapters.

Required assertions:

- Every registered check produces exactly one result.
- Same snapshot produces byte-identical, sorted results on repeated runs.
- Every evidence JSON pointer resolves.
- Every FAIL has evidence and a fix.
- Every SAMPLED result references sampling metadata and report copy includes “in N sampled X”.
- SPA content checks are UNKNOWN, not FAIL; HTTP/TLS checks still run.
- Optional-key absence changes coverage, not score.
- NOT_APPLICABLE changes neither score nor coverage denominator.
- Confirmed blocker yields `BLOCKED` and displayed score ≤49.
- Inferred blocker does not trigger dominance.
- No excerpt, part, snapshot or report exceeds its cap.
- Rehydrating from persisted parts produces the same canonical snapshot/hash as in-process assembly.
- No live report contains `DEMO_DATA`.
- A failed acquisition step still allows dependent checks to finish as UNKNOWN.
- Finalization is idempotent.

## Lease/database tests

Run against real PostgreSQL in CI and Neon in a deployment smoke suite:

- Start 20 parallel lease calls against one ready step: exactly one returns that step.
- Start 20 workers against ten ready steps: every step is leased at most once per fence.
- Expire a lease, acquire a new fence, then complete with the old fence: zero rows updated and no snapshot part written.
- Complete twice with one fence: exactly one completion succeeds.
- Failed prerequisite becomes terminal; dependent step leases and emits gated UNKNOWN.
- Missing dependency key prevents leasing and is detected by integrity tests.
- Attempt three failure becomes final `failed`; it cannot be leased a fourth time.
- Retry respects `available_at`.
- Duplicate cron invocations do not duplicate monitor runs.

## SSRF fail-closed corpus

All of these must be rejected before a socket to the target is usable:

- Schemes: `file:`, `ftp:`, `gopher:`, `data:`, `javascript:`, `ws:`, `wss:`.
- Credentials: `http://user:pass@example.com`.
- Ports: `:22`, `:3000`, `:8080`, `:65535`; explicit `:80` and `:443` remain allowed only with matching schemes.
- IPv4: `127.0.0.1`, `127.1`, `0.0.0.0`, `169.254.169.254`, `10.0.0.1`, `172.16.0.1`, `192.168.0.1`, `100.64.0.1`.
- Obscure IPv4: `2130706433`, `0x7f000001`, octal/short forms accepted by WHATWG parsing.
- Special ranges: TEST-NET, benchmarking, multicast, future-use and limited broadcast.
- IPv6: `[::]`, `[::1]`, `[fe80::1]`, `[fc00::1]`, `[ff00::1]`.
- Mapped/translated: `[::ffff:127.0.0.1]`, `[64:ff9b::7f00:1]`, 6to4 containing private IPv4, Teredo and documentation ranges.
- Special hostnames: `localhost`, subdomains of `.localhost`, `metadata.google.internal`, configured application hosts and aliases.
- DNS response containing only private addresses.
- DNS response containing one public and one private address: reject the entire hostname.
- Empty answer, NXDOMAIN, resolver timeout and malformed answer.
- Redirect from public origin to private IP.
- Redirect using `//127.0.0.1/`, backslashes or encoded authority confusion.
- Redirect loop and sixth redirect.
- Sitemap, canonical, manifest or social URL redirecting to a private target.
- Rebinding resolver returning public during validation and private on a later lookup: prove the connector never performs that later DNS lookup.
- Connected socket whose `remoteAddress` differs from the pinned address: destroy it.
- DNS answer changes between redirect hops: revalidate the new hop independently.

Body/network assertions:

- Chunked body with no `Content-Length` stops at the cap.
- False small `Content-Length` does not bypass the streaming counter.
- Gzip/Brotli/deflate expansion above 50× aborts.
- Decoded body above 2 MiB aborts.
- Malformed compressed stream fails closed.
- Connect timeout, total timeout and stalled stream all destroy the socket.
- Dispatcher/body is closed after success, redirect, timeout and error.
- Redirect responses count against the request budget.
- Cross-origin redirect carries no Cookie, Authorization or user-supplied headers.
- Scanner run/share/API tokens never reach the scanned origin.

Finally, run `next typegen`, `tsc --noEmit`, ESLint/import-boundary checks, unit tests, a production `next build`, and a cold-start smoke scan on an actual Vercel deployment. The build test should also assert that no DB or scanned-site network call occurs during `next build`.
hook: Stop
hook: Stop Completed
tokens used
189,352
