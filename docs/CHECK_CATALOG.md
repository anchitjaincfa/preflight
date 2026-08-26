# Preflight check catalog (ruleset preflight-core 1.0.0)

Every check below is honestly bounded. `B`=blocker `C`=critical `W`=warning `I`=info.
A prerequisite failure yields UNKNOWN — never an invented FAIL.

Legend: `B` blocker, `C` critical, `W` warning, `I` info. A prerequisite failure yields `UNKNOWN`, never an invented `FAIL`.

## D1. One root HTML GET plus response headers

| ID | Pillar / Sev | Check and captured evidence | Honest limitation/failure mode |
|---|---|---|---|
| HTTP-001 | Infrastructure / B | Confirmed final 2xx HTML; status, final URL, hop chain | Timeout/anti-bot is `UNKNOWN`; confirmed 4xx/5xx is fail |
| HTTP-002 | Security / C | Final URL uses HTTPS; downgrade evidence | Does not prove every site URL uses HTTPS |
| HTTP-003 | Infrastructure / W | Redirect count, statuses and destinations; fail above 2 hops/loop | Only the submitted navigation |
| HTTP-004 | Infrastructure / C | HTML/XHTML content type, doctype | Misconfigured HTML as text may be ambiguous |
| HTML-001 | Infrastructure / I | Text length, DOM counts, script-to-content ratio, SPA-shell indicator | Gates dependent checks to `UNKNOWN`; not scored |
| PERF-001 | Performance / W | Scanner-observed TTFB; fail above 800 ms | One region/time snapshot, not field performance |
| PERF-002 | Performance / W | Root wire and decoded HTML bytes; fail above 500 KiB decoded | Not total page weight |
| PERF-003 | Performance / W | Synchronous head scripts and stylesheet markup | Static heuristic; cannot prove render blocking |
| PERF-004 | Performance / W | Image formats, dimensions, `srcset`, `sizes`, loading attributes | Cannot determine rendered dimensions/above-fold images |
| PERF-005 | Performance / W | Font preloads, `crossorigin`, stylesheet origins | Cannot observe FOIT/FOUT or actual usage |
| SEO-001 | SEO / B | `X-Robots-Tag` and meta robots index directives | Only the fetched page; JS-mutated tags not seen |
| SEO-002 | SEO / C | Nonempty title, normalized value and length | Quality/relevance is not established |
| SEO-003 | SEO / W | Meta description presence/value/length | Search engines may choose another snippet |
| SEO-004 | SEO / W | Canonical declaration present and parseable | Missing canonical is not universally wrong |
| SEO-005 | SEO / C | Multiple, malformed, cross-site or conflicting canonical | Intentional cross-domain canonical needs manual confirmation |
| SEO-006 | SEO / C | Contentful page has a nonempty H1 | Multiple H1s are evidence, not automatic failure |
| SEO-007 | SEO / W | Heading sequence and empty headings | Outline quality remains partly subjective |
| SEO-008 | SEO / W | Submitted URL casing, query noise, fragment and path shape | Heuristic; product URL requirements may differ |
| SEO-009 | SEO / I | Count and normalized inventory of internal links | Inventory only; health requires sub-fetches |
| AEO-001 | AEO / W | JSON-LD presence and types | Schema is not required for every site |
| AEO-002 | AEO / C | JSON parsing, required fields for declared types, duplicate IDs | Does not prove eligibility for rich results |
| AEO-003 | AEO / W | Organization/Product/WebSite identity consistency | Business identity may intentionally be absent |
| AEO-004 | AEO / W | `main`, `article`, sections, nav and descriptive headings | Static semantic heuristic |
| AEO-005 | AEO / I | Dates, authorship and update signals | Cannot verify truth or actual freshness |
| SEC-001 | Security / W | HSTS header and `max-age` | Only the final host; preload status not inferred |
| SEC-002 | Security / W | Enforcing or report-only CSP and directives | Presence does not prove effectiveness |
| SEC-003 | Security / W | CSP `frame-ancestors` or X-Frame-Options | Intentional embeddability may be valid |
| SEC-004 | Security / W | `X-Content-Type-Options: nosniff` | Header check only |
| SEC-005 | Security / W | Referrer-Policy value | Does not inspect page-level link overrides |
| SEC-006 | Security / I | Permissions-Policy value | Feature requirements are site-specific |
| SEC-007 | Security / C | Static `http:` subresources on an HTTPS page | Runtime-generated mixed content is invisible |
| SEC-008 | Security / W | Flags on root `Set-Cookie` headers | Cannot see JS cookies or later authenticated cookies |
| SEC-009 | Security / C | High-confidence secret signatures in inline HTML; redacted hash/prefix | Public identifiers are not called secrets; false positives require review |
| ANA-001 | Analytics / W | Static GA4/Plausible/Vercel/PostHog/etc. signatures | Tag manager/dynamic injection can be missed |
| ANA-002 | Analytics / I | Google/Bing verification meta tags | DNS-based Search Console properties are invisible |
| ANA-003 | Analytics / I | Static advertising/pixel signatures and hosts | Presence does not prove firing or consent |
| SOC-001 | Metadata / W | `og:title`, `og:description`, `og:type` | Does not render a share card |
| SOC-002 | Metadata / W | `og:image` declaration and URL validity | Reachability/dimensions require sub-fetch |
| SOC-003 | Metadata / W | Twitter/X card fields | Platforms may fall back to OG |
| SOC-004 | Metadata / W | Favicon and Apple touch icon declarations | Reachability requires sub-fetch |
| SOC-005 | Metadata / I | Theme color and manifest link | PWA support is not assumed |
| A11Y-001 | Accessibility / W | Valid document `lang` | Does not detect language changes within content |
| A11Y-002 | Accessibility / C | Images missing `alt`; counts empty vs nonempty alt | Cannot decide whether empty alt is semantically correct |
| A11Y-003 | Accessibility / C | Static form controls associated with labels/ARIA | Custom JS widgets may not exist in source HTML |
| A11Y-004 | Accessibility / C | Links/buttons with a static accessible-name candidate | Approximation, not a browser accessibility tree |
| A11Y-005 | Accessibility / W | Main/nav/header/footer landmarks | Multiple valid layouts exist |
| A11Y-006 | Accessibility / C | Broken `aria-labelledby`/`aria-describedby` references | Runtime-created IDs are invisible |
| MOB-001 | Mobile / C | Viewport meta exists and permits sane scaling | Does not prove responsive layout |
| CRO-001 | CRO / W | Static CTA-like link/button text and destination | Heuristic; cannot determine above-fold placement |
| CRO-002 | CRO / W | Contact path via mail/phone/form/contact link | Cannot prove that contact flow works |
| CRO-003 | CRO / I | Offer/pricing/guarantee text inventory | Relevance depends on the business model |
| TRUST-001 | Trust / W | Privacy-policy link when forms/tracking/cookies make it applicable | Presence is not legal sufficiency |
| TRUST-002 | Trust / W | Terms link for commercial/transactional pages | Applicability and wording require review |
| TRUST-003 | Trust / W | Contact/business identity signals | Cannot verify identity |
| TRUST-004 | Trust / I | Copyright year/text | Staleness is weak evidence |
| STACK-001 | Stack / I | Lovable/v0/Bolt/Replit/Framer/Webflow/Base44 fingerprints and confidence | Heuristic; no score impact |

## D2. Bounded sub-fetches

Bound: one robots, sitemap, llms, manifest and 404 probe; up to 10 internal pages; up to 12 asset HEAD requests; up to three 512 KiB JS bodies. Every request uses the SSRF fetcher.

| ID | Pillar / Sev | Check and evidence | Honest limitation/failure mode |
|---|---|---|---|
| ROBOTS-001 | SEO / I | `/robots.txt` status, type and parsed groups | Missing robots means default allow; not a failure |
| ROBOTS-002 | SEO / B | Confirmed applicable `Disallow: /` | User-agent precedence must be parsed correctly |
| ROBOTS-003 | AEO / W | GPTBot, ClaudeBot and PerplexityBot effective rules | Blocking may be intentional policy |
| SITEMAP-001 | SEO / W | Sitemap declared/found and reachable | Alternate sitemap locations may be missed |
| SITEMAP-002 | SEO / W | XML parse, sitemap index, URL count/truncation | Capped at 5,000 entries |
| SITEMAP-003 | SEO / C | Sampled URLs same-origin, reachable and not obviously noncanonical | Sample result is never presented as sitewide |
| LLMS-001 | AEO / I | `/llms.txt` presence, size and content type | Emerging convention; no score penalty |
| LLMS-002 | AEO / I | Deterministic section/link structure | No universal normative validator |
| MANIFEST-001 | Metadata / W | Linked manifest reachable and valid JSON | Manifest is not required for ordinary sites |
| MANIFEST-002 | Metadata / W | Name, start URL and sampled icons reachable | Does not test installation |
| ASSET-001 | Performance / C | Sampled CSS/JS/image/font reachability | HEAD can be unsupported; fall back to capped range GET |
| ASSET-002 | Performance / W | Cache-Control/ETag on sampled immutable assets | Only sampled assets |
| ASSET-003 | Performance / W | Content-Length/sample bytes and estimated asset budget | Missing/incorrect Content-Length yields `UNKNOWN` |
| ASSET-004 | Performance / W | Sampled large raster images and modern-format use | Cannot know visual quality or exact rendered need |
| ASSET-005 | Security / W | Source map references and reachable `.map` files | Source maps are not automatically sensitive |
| ASSET-006 | Security / C | High-confidence private/service secrets in sampled JS; redacted evidence | Sampling can miss chunks; public client keys are excluded |
| ASSET-007 | Security / I | Supabase/Firebase client config inventory | Client config does not prove secret leakage or open RLS |
| LINK-001 | SEO / C | Broken status among up to 10 internal links | “No failures in 10 sampled links,” never “no broken links” |
| LINK-002 | SEO / W | Redirecting sampled internal links | Some redirects are intentional |
| LINK-003 | SEO / W | Duplicate titles/descriptions in sampled pages | Sample-only |
| LINK-004 | SEO / C | Sampled noindex/canonical conflicts | JS-only pages may be unknown |
| SOCIAL-001 | Metadata / W | OG image status, type and bounded dimensions | Does not render platform-specific crop |
| TRUST-404 | Trust / W | Random same-origin path returns an actual 404/410 rather than 200 | Visual/helpfulness quality remains manual |

## D3. DNS and TLS

| ID | Pillar / Sev | Check and evidence | Honest limitation/failure mode |
|---|---|---|---|
| DNS-001 | Infrastructure / I | A/AAAA results and public-address validation | Split-horizon/private staging is unsupported, not scored |
| DNS-002 | Infrastructure / W | Builder subdomain vs custom domain | A platform subdomain may be intentional |
| DNS-003 | Infrastructure / W | Apex/www resolution and canonical redirect convergence | Only those two conventional host variants |
| DNS-004 | Infrastructure / I | CNAME/CDN/provider hints | Provider identification is heuristic |
| TLS-001 | Infrastructure / B | Trusted certificate, hostname match and successful TLS handshake | HTTP-only sites are handled by HTTP-002; no insecure fetch fallback |
| TLS-002 | Infrastructure / W | Certificate expiry; fail within 14 days | Automated renewal may already be configured |
| TLS-003 | Infrastructure / W | Negotiated protocol; require TLS 1.2+ | One endpoint/address sample |

## D4. Optional PageSpeed Insights

Use mobile strategy and request performance/accessibility categories. PSI returns Lighthouse lab results and, when available, loading-experience data; Google notes that real-world CrUX data in PSI is planned for discontinuation, so store its source explicitly. [PSI API guide](https://developers.google.com/speed/docs/insights/v5/get-started)

| ID | Pillar / Sev | Check and threshold | Honest limitation/failure mode |
|---|---|---|---|
| PSI-001 | Performance / I | Lighthouse performance score/version/environment | Score varies; not directly used in Preflight score |
| PSI-002 | Performance / C/W | Lab LCP: W `>2.5s`, C `>4s` | Lab metric, not user field data |
| PSI-003 | Performance / C/W | Lab CLS: W `>0.1`, C `>0.25` | Lab run may miss later interactions |
| PSI-004 | Performance / C/W | Mobile TBT: W `>200ms`, C `>600ms` | TBT is a lab proxy, not INP |
| PSI-005 | Performance / W | Document request latency/TTFB `>800ms` | Test environment varies |
| PSI-006 | Performance / W | Total byte weight `>3 MiB` | One Lighthouse load |
| PSI-007 | Performance / W | Render-blocking savings `>300ms` | Lighthouse estimate |
| PSI-008 | Performance / W | Unused JS opportunity `>200 KiB` | Route/interactions may later use the code |
| PSI-009 | Accessibility / I | Accessibility score and failed audit IDs | Automated checks cover only part of accessibility |
| PSI-010 | Mobile / I | Mobile viewport/tap-target/responsiveness audit evidence | Remote browser result, not local deterministic HTML |
| PSI-011 | Performance / C/W | Field CWV if present: LCP/INP/CLS at p75 using official good/poor thresholds | `UNKNOWN` when URL/origin lacks CrUX data |

Official CWV thresholds are LCP 2.5/4 seconds, INP 200/500 ms, and CLS 0.1/0.25. [Web Vitals threshold methodology](https://web.dev/articles/defining-core-web-vitals-thresholds) Mobile TBT uses 200/600 ms. [Lighthouse TBT thresholds](https://developer.chrome.com/docs/lighthouse/performance/lighthouse-total-blocking-time)

## D5. Optional LLM pass

All LLM checks are `info`, never score-bearing.

| ID | Pillar / Sev | Evidence | Honest limitation |
|---|---|---|---|
| LLM-001 | AEO / I | Entity/value-proposition clarity with cited source snippets | Model judgment; prompt/model version stored |
| LLM-002 | AEO / I | Answerability and likely customer questions | No claim about actual answer-engine ranking |
| LLM-003 | CRO / I | CTA/offer clarity critique | Cannot establish rendered placement or conversion |
| LLM-004 | Trust / I | Ambiguous trust/contact/legal wording | Not legal advice |
| LLM-005 | AEO / I | `llms.txt` usefulness critique | No normative standard; deterministic fallback remains info |

## D6. Plan-v0 checks that are impossible without browser/runtime evidence

| Plan-v0 claim | Honest substitute |
|---|---|
| Full page weight/network waterfall | Optional PSI; otherwise root bytes plus sampled asset estimates |
| Actual render-blocking resources | Optional PSI; otherwise static script/stylesheet heuristic |
| Actual font loading/FOIT/FOUT | PSI hints plus manual browser review |
| Share-preview render | Validate tags/image; manual platform preview task |
| Color contrast | PSI accessibility audit if available; otherwise manual task |
| Visible focus states and keyboard order | Manual browser task |
| Tap-target size | PSI mobile audit if available; otherwise manual task |
| Horizontal overflow at breakpoints | Manual responsive review |
| CTA above the fold | Static CTA detection plus manual screenshot review |
| Form submission works | Manual task with expected success/error behavior |
| Conversion event actually fires | Manual browser/network or analytics-debug task |
| Cookie banner blocks trackers until consent | Manual browser task; legal applicability remains manual |
| Runtime mixed content and console errors | PSI/best-practices evidence or manual browser task |
| 404 page visual quality | Fetch status automatically; visual/helpfulness task manually |
| Sitewide duplicate titles and broken links | Explicitly bounded sample, never sitewide wording |

Checks that are impossible even with a browser alone:

| Claim | Required evidence |
|---|---|
| Open Supabase RLS | Authorized, non-destructive backend/API probes; client config is not proof |
| Server `.env` exposure | Server/repository/config access or an actual leaked response |
| Whether a client API key is properly restricted | Provider-side configuration |
| GDPR/legal compliance | Jurisdiction, data flows, contracts and legal review |
| Uptime | Longitudinal monitoring, not a single scan |
| Conversion effectiveness | Real analytics and enough traffic, not markup inspection |

---

