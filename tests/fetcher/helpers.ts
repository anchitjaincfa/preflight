/**
 * tests/fetcher/helpers.ts
 *
 * Fakes for the two seams the fetcher has: DNS and the socket.
 *
 * Nothing in this directory may touch the network. Everything the tests need
 * from the outside world is scripted here, which is exactly why `core.ts`
 * takes a resolver and a transport as arguments rather than importing them.
 */
import { gzipSync } from "node:zlib";
import { Buffer } from "node:buffer";
import type { DnsResolver, FetcherLimits } from "../../src/lib/fetcher/core";
import type {
  TlsObservation,
  Transport,
  TransportRequest,
  TransportResponse,
} from "../../src/lib/fetcher/transport";

/**
 * Mirrors `src/contracts/fetcher.ts`. Duplicated as a fixture on purpose: the
 * unit tests must run without importing a module that pulls in `server-only`,
 * and a test that hard-codes the numbers it asserts on is clearer anyway.
 */
export const TEST_LIMITS: FetcherLimits = {
  allowedPorts: [80, 443],
  maxRedirects: 5,
  defaultTimeoutMs: 12_000,
  connectTimeoutMs: 5_000,
  maxDecodedBytes: 2 * 1024 * 1024,
  maxDecompressionRatio: 50,
  userAgent: "PreflightBot/1.0 (+https://preflight.dev/bot; launch readiness scanner)",
};

export interface FakeDnsZone {
  readonly v4?: readonly string[];
  readonly v6?: readonly string[];
  readonly cname?: readonly string[];
  /** When true the resolver rejects, as it does for NXDOMAIN. */
  readonly fail?: boolean;
}

export function fakeResolver(zones: Readonly<Record<string, FakeDnsZone>>): DnsResolver {
  const lookup = (hostname: string): FakeDnsZone | undefined => zones[hostname.toLowerCase()];
  const answer = async (hostname: string, key: "v4" | "v6" | "cname"): Promise<readonly string[]> => {
    const zone = lookup(hostname);
    if (zone === undefined || zone.fail === true) {
      const error = new Error(`ENOTFOUND ${hostname}`) as Error & { code: string };
      error.code = "ENOTFOUND";
      throw error;
    }
    return zone[key] ?? [];
  };
  return {
    resolve4: (hostname) => answer(hostname, "v4"),
    resolve6: (hostname) => answer(hostname, "v6"),
    resolveCname: (hostname) => answer(hostname, "cname"),
  };
}

export interface ScriptedResponse {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string | readonly string[]>>;
  /** Raw wire bytes. Already compressed if you set content-encoding. */
  readonly body?: Buffer | string;
  /** Defaults to the pinned address, i.e. a well-behaved server. */
  readonly remoteAddress?: string;
  readonly tls?: TlsObservation | null;
}

export interface FakeTransport {
  readonly transport: Transport;
  /** Every dial that was actually attempted, in order. */
  readonly dials: TransportRequest[];
  /** Number of times a response was disposed. */
  disposals(): number;
}

/**
 * A transport that answers from a script instead of a socket. It records every
 * dial, which is how the tests prove that a *denied* request never dialled at
 * all rather than dialling and then discarding the result.
 */
export function fakeTransport(
  script: (request: TransportRequest, index: number) => ScriptedResponse | Error,
): FakeTransport {
  const dials: TransportRequest[] = [];
  let disposed = 0;

  const transport: Transport = async (request) => {
    const index = dials.length;
    dials.push(request);
    const scripted = script(request, index);
    if (scripted instanceof Error) throw scripted;

    const raw =
      scripted.body === undefined
        ? Buffer.alloc(0)
        : typeof scripted.body === "string"
          ? Buffer.from(scripted.body, "utf8")
          : scripted.body;

    const response: TransportResponse = {
      status: scripted.status,
      headers: scripted.headers ?? {},
      body: chunked(raw),
      remoteAddress: scripted.remoteAddress ?? request.pinned.address,
      tls: scripted.tls ?? null,
      connectMs: 1,
      ttfbMs: 2,
      async dispose() {
        disposed += 1;
      },
    };
    return response;
  };

  return { transport, dials, disposals: () => disposed };
}

/** Emits a buffer in small pieces so streaming code paths actually stream. */
export async function* chunked(buffer: Buffer, size = 4096): AsyncGenerator<Uint8Array> {
  for (let offset = 0; offset < buffer.length; offset += size) {
    yield buffer.subarray(offset, Math.min(offset + size, buffer.length));
  }
}

/** A gzip stream that decompresses to `decodedBytes` of repetitive filler. */
export function gzipBomb(decodedBytes: number): Buffer {
  return gzipSync(Buffer.alloc(decodedBytes, 0x41));
}
