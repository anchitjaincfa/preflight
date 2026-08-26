// src/lib/collectors/types.ts
//
// The collector-side vocabulary. Every collection step is
//   (ctx: CollectorContext) => Promise<SnapshotPart>
// and every SnapshotPart is plain JSON: no Date, URL, Map, Set, class instance or
// `undefined` ever crosses this boundary, because parts are persisted between
// serverless invocations and rehydrated by `assembleSnapshot`.
//
// COMMANDMENT 12: the only outbound I/O to a scan target is `ctx.fetcher`.
// Collectors never import the fetcher implementation, only its contract type.

import type { SafeFetcher } from "@/contracts/fetcher";
import type {
  EvaluationProfile,
  JobSource,
  StepKey,
} from "@/contracts/jobs";
import type {
  AssetObservation,
  Capability,
  CapabilityStatus,
  CollectionError,
  DnsObservation,
  LinkProbeObservation,
  PageObservation,
  ResourceObservation,
  JsonValue,
  SamplingMetadata,
  ScanSnapshot,
  TlsObservation,
} from "@/contracts/scanner";

export const PART_SCHEMA_VERSION = "snapshot-part/1" as const;

export type PartStatus = "succeeded" | "failed" | "skipped";

/** Slot inside `ScanSnapshot.resources`. */
export type ResourceSlot =
  | "robots"
  | "sitemap"
  | "llms"
  | "manifest"
  | "securityTxt";

export interface CapabilityEntry {
  readonly capability: Capability;
  readonly status: CapabilityStatus;
}

export interface ResourceEntry {
  readonly slot: ResourceSlot;
  readonly observation: ResourceObservation<JsonValue>;
}

/** Normalized target facts, produced once by `capture_root`. */
export interface TargetFacts {
  readonly requestedUrl: string;
  readonly normalizedUrl: string;
  readonly origin: string;
  readonly asciiHostname: string;
  readonly unicodeHostname: string;
  readonly finalUrl: string | null;
}

/**
 * Deterministic inventories handed forward between steps. Not part of
 * `ScanSnapshot` — `assembleSnapshot` drops it — but it must survive
 * serialization because the producing and consuming steps run in different
 * serverless invocations.
 */
export interface Inventory {
  /** Same-origin page URLs, already normalized + deduped, in discovery order. */
  readonly internalUrls: readonly InventoryUrl[];
  /** Subresource URLs observed on the root document, in document order. */
  readonly assets: readonly InventoryAsset[];
  /** True when either list hit its collection cap. */
  readonly truncated: boolean;
}

export interface InventoryUrl {
  readonly url: string;
  readonly source: "sitemap" | "root_link" | "llms";
  /** Position within its source list — the FIRST_N_CANONICAL ordering key. */
  readonly rank: number;
}

export interface InventoryAsset {
  readonly url: string;
  readonly kind: AssetObservation["kind"];
  readonly rank: number;
}

/**
 * One persisted unit of collection output. Arrays are already sorted by the
 * producing collector so that `canonicalJson(part)` is byte-stable.
 */
export interface SnapshotPart {
  readonly schemaVersion: typeof PART_SCHEMA_VERSION;
  readonly stepKey: StepKey;
  readonly status: PartStatus;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly capabilities: readonly CapabilityEntry[];
  readonly target: TargetFacts | null;
  readonly dns: readonly DnsObservation[];
  readonly tls: readonly TlsObservation[];
  readonly root: PageObservation | null;
  readonly resources: readonly ResourceEntry[];
  readonly pages: readonly PageObservation[];
  readonly assets: readonly AssetObservation[];
  readonly links: readonly LinkProbeObservation[];
  readonly trust404: PageObservation | null;
  readonly psi: ScanSnapshot["optional"]["psi"];
  readonly llm: ScanSnapshot["optional"]["llm"];
  readonly sampling: readonly SamplingMetadata[];
  readonly errors: readonly CollectionError[];
  /** Actual consumption, not the reservation. */
  readonly budgetUsed: {
    readonly requests: number;
    readonly decodedBytes: number;
  };
  readonly inventory: Inventory | null;
  /** Human-readable, machine-stable notes. Never used for scoring. */
  readonly notes: readonly string[];
  /** True when `PART_BYTES_LIMIT` forced content out of this part. */
  readonly partTruncated: boolean;
}

/** Injected clock. Tests supply a fixed one; commandment 19. */
export interface Clock {
  nowMs(): number;
  nowIso(): string;
}

/**
 * Optional-provider credentials. Injected rather than read from
 * `@/contracts/env` so that collectors stay importable from vitest
 * (`env.ts` pulls in `server-only`).
 */
export interface CollectorSecrets {
  readonly psiApiKey: string | null;
  readonly aiGatewayApiKey: string | null;
}

export interface JobDescriptor {
  readonly id: string;
  readonly source: JobSource;
  readonly profile: EvaluationProfile;
  readonly requestedUrl: string;
  readonly createdAt: string;
  readonly startedAt: string;
}

export interface StepBudgetSpec {
  readonly requests: number;
  readonly decodedBytes: number;
}

export interface CollectorContext {
  /** The ONLY sanctioned route to a scan target. */
  readonly fetcher: SafeFetcher;
  readonly job: JobDescriptor;
  readonly stepKey: StepKey;
  /** Parts already persisted by upstream steps, in any order. */
  readonly prior: readonly SnapshotPart[];
  /** This step's slice of `STEP_GRAPH`. Null for steps with no budget. */
  readonly budget: StepBudgetSpec | null;
  /** Epoch ms after which this step must stop dialling and persist. */
  readonly deadlineAtMs: number;
  readonly clock: Clock;
  readonly secrets: CollectorSecrets;
}

export type Collector = (ctx: CollectorContext) => Promise<SnapshotPart>;
