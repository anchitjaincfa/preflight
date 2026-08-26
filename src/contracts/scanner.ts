// src/contracts/scanner.ts — foundation-owned

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export type EvidenceMode =
  | "AUTOMATED"
  | "SAMPLED"
  | "OPTIONAL"
  | "MANUAL_REVIEW"
  | "DEMO_DATA";

export type CheckState =
  | "PASS"
  | "FAIL"
  | "UNKNOWN"
  | "NOT_APPLICABLE";

export type Severity = "blocker" | "critical" | "warning" | "info";

export type Pillar =
  | "seo"
  | "security"
  | "performance"
  | "infrastructure"
  | "a11y"
  | "mobile"
  | "metadata"
  | "aeo"
  | "analytics"
  | "cro"
  | "trust"
  | "stack";

export type Capability =
  | "target.normalized"
  | "dns.public"
  | "tls.observed"
  | "http.root"
  | "dom.raw"
  | "html.meaningful"
  | "dom.rendered"
  | "robots"
  | "sitemap"
  | "llms"
  | "manifest"
  | "security_txt"
  | "pages.sample"
  | "assets.sample"
  | "links.sample"
  | "trust404"
  | "psi"
  | "llm";

export type CapabilityStatus =
  | {
      readonly state: "AVAILABLE";
      readonly sourceStep: string;
      readonly observationIds: readonly string[];
    }
  | {
      readonly state: "UNAVAILABLE";
      readonly sourceStep: string | null;
      readonly reason:
        | "NOT_COLLECTED"
        | "FETCH_FAILED"
        | "TIMEOUT"
        | "BUDGET_EXHAUSTED"
        | "PARSE_FAILED"
        | "SPA_SHELL"
        | "OPTIONAL_KEY_MISSING"
        | "UPSTREAM_STEP_FAILED"
        | "MANUAL_ONLY";
      readonly errorId: string | null;
    }
  | {
      readonly state: "NOT_APPLICABLE";
      readonly reason: string;
    };

export interface SamplingMetadata {
  readonly id: string;
  readonly unit:
    | "page"
    | "link"
    | "asset"
    | "image"
    | "sitemap_url"
    | "structured_data";
  readonly strategy:
    | "ALL"
    | "FIRST_N_CANONICAL"
    | "DETERMINISTIC_HASH"
    | "STRATIFIED";
  readonly seed: string;
  readonly populationKnown: boolean;
  readonly populationTotal: number | null;
  readonly eligible: number;
  readonly selected: number;
  readonly attempted: number;
  readonly completed: number;
  readonly failed: number;
  readonly limit: number;
  readonly truncated: boolean;
  readonly selectionNote: string;
}

export interface Excerpt {
  readonly text: string;             // sanitized UTF-8, <= 1,024 bytes
  readonly truncated: boolean;
  readonly sourceSha256: string;     // hash of bounded source representation
}

export interface Anchor {
  readonly observationId: string;
  readonly jsonPointer: string;      // RFC 6901 pointer into ScanSnapshot
  readonly locator: string | null;   // CSS selector, header name, URL, etc.
  readonly excerpt: Excerpt | null;
}

export interface Located<T> {
  readonly value: T;
  readonly anchor: Anchor;
}

export type HeaderBag = Readonly<Record<string, readonly string[]>>;

export interface HttpObservation {
  readonly id: string;
  readonly requestedUrl: string;
  readonly finalUrl: string;
  readonly method: "GET" | "HEAD";
  readonly status: number;
  readonly headers: HeaderBag;
  readonly remoteAddress: string;
  readonly contentType: string | null;
  readonly contentEncoding: string | null;
  readonly wireBytes: number;
  readonly decodedBytes: number;
  readonly bodySha256: string;
  readonly truncated: boolean;
  readonly redirects: readonly {
    readonly from: string;
    readonly status: number;
    readonly location: string;
    readonly to: string;
  }[];
  readonly timingMs: {
    readonly dns: number | null;
    readonly connect: number | null;
    readonly tls: number | null;
    readonly ttfb: number | null;
    readonly total: number;
  };
  readonly observedAt: string;        // ISO-8601
}

export interface DnsObservation {
  readonly id: string;
  readonly hostname: string;
  readonly answers: readonly {
    readonly address: string;
    readonly family: 4 | 6;
    readonly allowed: boolean;
    readonly classification: string;
  }[];
  readonly allAnswersAllowed: boolean;
  readonly durationMs: number;
  readonly observedAt: string;
}

export interface TlsObservation {
  readonly id: string;
  readonly hostname: string;
  readonly address: string;
  readonly authorized: boolean;
  readonly authorizationError: string | null;
  readonly protocol: string | null;
  readonly cipher: string | null;
  readonly alpn: string | null;
  readonly subject: string | null;
  readonly issuer: string | null;
  readonly validFrom: string | null;
  readonly validTo: string | null;
  readonly sanNames: readonly string[];
  readonly fingerprint256: string | null;
}

export interface MetaFact {
  readonly attribute: "name" | "property" | "http-equiv" | "charset";
  readonly key: string;
  readonly content: string | null;
  readonly anchor: Anchor;
}

export interface LinkFact {
  readonly hrefRaw: string;
  readonly hrefResolved: string | null;
  readonly text: string;
  readonly rel: readonly string[];
  readonly hreflang: string | null;
  readonly target: string | null;
  readonly kind:
    | "internal"
    | "external"
    | "fragment"
    | "mailto"
    | "tel"
    | "other";
  readonly anchor: Anchor;
}

export interface DomFacts {
  readonly parser: "parse5";
  readonly documentKind:
    | "contentful_html"
    | "spa_shell"
    | "non_html"
    | "malformed_html";
  readonly classificationReasons: readonly string[];
  readonly htmlLang: Located<string | null>;
  readonly titles: readonly Located<string>[];
  readonly metas: readonly MetaFact[];
  readonly headings: readonly {
    readonly level: 1 | 2 | 3 | 4 | 5 | 6;
    readonly text: string;
    readonly anchor: Anchor;
  }[];
  readonly links: readonly LinkFact[];
  readonly images: readonly {
    readonly src: string | null;
    readonly alt: string | null;
    readonly width: number | null;
    readonly height: number | null;
    readonly loading: string | null;
    readonly anchor: Anchor;
  }[];
  readonly scripts: readonly {
    readonly src: string | null;
    readonly type: string | null;
    readonly async: boolean;
    readonly defer: boolean;
    readonly inlineSha256: string | null;
    readonly anchor: Anchor;
  }[];
  readonly stylesheets: readonly {
    readonly href: string;
    readonly media: string | null;
    readonly integrity: string | null;
    readonly anchor: Anchor;
  }[];
  readonly forms: readonly {
    readonly action: string | null;
    readonly method: string;
    readonly controls: readonly {
      readonly tag: string;
      readonly type: string | null;
      readonly name: string | null;
      readonly labelText: string | null;
      readonly accessibleName: string | null;
      readonly required: boolean;
      readonly anchor: Anchor;
    }[];
    readonly anchor: Anchor;
  }[];
  readonly landmarks: Readonly<Record<string, number>>;
  readonly ids: readonly string[];
  readonly duplicateIds: readonly string[];
  readonly jsonLd: readonly {
    readonly rawSha256: string;
    readonly parsed: JsonValue | null;
    readonly parseError: string | null;
    readonly types: readonly string[];
    readonly anchor: Anchor;
  }[];
  readonly text: {
    readonly textContentChars: number;
    readonly wordCount: number;
    readonly excerpt: Excerpt | null;
  };
  readonly capsApplied: {
    readonly links: boolean;
    readonly images: boolean;
    readonly scripts: boolean;
    readonly forms: boolean;
    readonly jsonLd: boolean;
  };
}

export interface PageObservation {
  readonly id: string;
  readonly role: "root" | "sample_page" | "trust404";
  readonly sampleId: string | null;
  readonly http: HttpObservation;
  readonly dom: DomFacts | null;
}

export interface ResourceObservation<T extends JsonValue> {
  readonly id: string;
  readonly kind:
    | "robots"
    | "sitemap"
    | "llms"
    | "manifest"
    | "security_txt";
  readonly http: HttpObservation;
  readonly exists: boolean;          // 404 is still a successful observation
  readonly parsed: T | null;
  readonly parseErrors: readonly string[];
  readonly excerpt: Excerpt | null;
}

export interface AssetObservation {
  readonly id: string;
  readonly sampleId: string;
  readonly url: string;
  readonly kind: "script" | "stylesheet" | "image" | "font" | "other";
  readonly http: HttpObservation | null;
  readonly errorId: string | null;
}

export interface LinkProbeObservation {
  readonly id: string;
  readonly sampleId: string;
  readonly sourceUrl: string;
  readonly targetUrl: string;
  readonly status: number | null;
  readonly finalUrl: string | null;
  readonly errorId: string | null;
}

export interface CollectionError {
  readonly id: string;
  readonly stepKey: string;
  readonly capability: Capability;
  readonly class:
    | "VALIDATION"
    | "DNS"
    | "SSRF_DENIED"
    | "CONNECT_TIMEOUT"
    | "TOTAL_TIMEOUT"
    | "BODY_LIMIT"
    | "DECOMPRESSION_LIMIT"
    | "HTTP"
    | "PARSE"
    | "OPTIONAL_PROVIDER"
    | "INTERNAL";
  readonly safeMessage: string;
  readonly url: string | null;
  readonly retryable: boolean;
}

export interface ScanSnapshot {
  readonly schemaVersion: "scan-snapshot/1";
  readonly job: {
    readonly id: string;
    readonly source: "public" | "api" | "lead" | "monitor" | "demo";
    readonly profile: "core" | "extended-psi";
    readonly requestedUrl: string;
    readonly normalizedUrl: string;
    readonly createdAt: string;
    readonly startedAt: string;
  };
  readonly ruleset: {
    readonly id: string;
    readonly semver: string;
    readonly hash: string;
  };
  readonly build: {
    readonly scannerBuildSha: string;
    readonly evidenceSchema: "scan-snapshot/1";
  };
  readonly target: {
    readonly asciiHostname: string;
    readonly unicodeHostname: string;
    readonly origin: string;
    readonly finalUrl: string | null;
  };
  readonly capabilities: Readonly<Record<Capability, CapabilityStatus>>;
  readonly budgets: {
    readonly requestsLimit: 40;
    readonly requestsUsed: number;
    readonly decodedBytesLimit: 8388608;
    readonly decodedBytesUsed: number;
  };
  readonly sampling: readonly SamplingMetadata[];
  readonly network: {
    readonly dns: readonly DnsObservation[];
    readonly tls: readonly TlsObservation[];
  };
  readonly root: PageObservation | null;
  readonly resources: {
    readonly robots: ResourceObservation<JsonValue> | null;
    readonly sitemap: ResourceObservation<JsonValue> | null;
    readonly llms: ResourceObservation<JsonValue> | null;
    readonly manifest: ResourceObservation<JsonValue> | null;
    readonly securityTxt: ResourceObservation<JsonValue> | null;
  };
  readonly samples: {
    readonly pages: readonly PageObservation[];
    readonly assets: readonly AssetObservation[];
    readonly links: readonly LinkProbeObservation[];
    readonly trust404: PageObservation | null;
  };
  readonly optional: {
    readonly psi: {
      readonly strategy: "mobile";
      readonly lighthouseVersion: string;
      readonly performanceScore: number | null;
      readonly metrics: Readonly<Record<string, number | null>>;
      readonly fetchedAt: string;
    } | null;
    readonly llm: {
      readonly provider: string;
      readonly model: string;
      readonly promptHash: string;
      readonly outputHash: string;
      readonly labels: readonly string[];
    } | null;
  };
  readonly errors: readonly CollectionError[];
}

export interface EvidenceItem {
  readonly kind:
    | "header"
    | "element"
    | "text"
    | "url"
    | "dns"
    | "tls"
    | "metric"
    | "provider"
    | "collection_error";
  readonly label: string;
  readonly observed: JsonValue;
  readonly expected: JsonValue;
  readonly source: Anchor;
}

export interface FixPlan {
  readonly summary: string;
  readonly effort: "XS" | "S" | "M" | "L";
  readonly precheck: readonly string[];
  readonly apply: readonly string[];
  readonly verify: readonly string[];
  readonly rollback: readonly string[];
  readonly artifactKinds: readonly string[];
}

export interface Gate {
  readonly reason: "PREREQUISITE" | "AMBIGUOUS_EVIDENCE";
  readonly unmet: readonly {
    readonly capability: Capability;
    readonly state: CapabilityStatus["state"];
    readonly reason: string;
  }[];
}

interface CheckResultBase {
  readonly schemaVersion: "check-result/1";
  readonly checkId: `${Pillar}.${string}`;
  readonly checkVersion: number;
  readonly pillar: Pillar;
  readonly severity: Severity;
  readonly weight: number;
  readonly title: string;
  readonly summary: string;
  readonly whyItMatters: string;
  readonly evidence: readonly EvidenceItem[];
  readonly durationMs: number;
}

type EvidenceScope =
  | {
      readonly evidenceMode: "SAMPLED";
      readonly sampling: SamplingMetadata;
    }
  | {
      readonly evidenceMode: Exclude<EvidenceMode, "SAMPLED">;
      readonly sampling: null;
    };

export type CheckResult = CheckResultBase &
  EvidenceScope &
  (
    | {
        readonly state: "PASS";
        readonly confirmation: null;
        readonly gate: null;
        readonly notApplicableReason: null;
        readonly fix: null;
      }
    | {
        readonly state: "FAIL";
        readonly confirmation: "CONFIRMED" | "INFERRED";
        readonly gate: null;
        readonly notApplicableReason: null;
        readonly fix: FixPlan;
      }
    | {
        readonly state: "UNKNOWN";
        readonly confirmation: null;
        readonly gate: Gate;
        readonly notApplicableReason: null;
        readonly fix: null;
      }
    | {
        readonly state: "NOT_APPLICABLE";
        readonly confirmation: null;
        readonly gate: null;
        readonly notApplicableReason: string;
        readonly fix: null;
      }
  );

export interface CapabilityRequirement {
  readonly capability: Capability;
  readonly whenUnavailable: "UNKNOWN" | "NOT_APPLICABLE";
}

export interface CheckDefinition {
  readonly id: `${Pillar}.${string}`;
  readonly version: number;
  readonly pillar: Pillar;
  readonly severity: Severity;
  readonly weight: number;
  readonly requirements: readonly CapabilityRequirement[];
  readonly evaluate: (snapshot: Readonly<ScanSnapshot>) => CheckResult;
}

