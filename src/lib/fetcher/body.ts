/**
 * src/lib/fetcher/body.ts
 *
 * Bounded body reading.
 *
 * Two counters, kept independently:
 *   wireBytes    - octets actually received from the socket (still compressed)
 *   decodedBytes - octets produced by the decompressor
 *
 * That separation is the whole point. A 2 KiB gzip stream that expands to
 * 4 GiB is a decompression bomb, and you cannot see it if you let the HTTP
 * client decompress for you and only look at the result - by then the memory
 * is already gone. This is also why the transport uses `undici.request` rather
 * than `fetch`: `fetch` decompresses transparently and hands back a body with
 * no way to learn the wire size.
 *
 * Pure over an async iterable of chunks plus `node:zlib`, so a fake stream in
 * a test exercises exactly the code that runs in production.
 */
import { Buffer } from "node:buffer";
import {
  createBrotliDecompress,
  createGunzip,
  createInflate,
  createInflateRaw,
  constants as zlibConstants,
} from "node:zlib";
import type { Duplex } from "node:stream";

export interface BodyLimits {
  /** Hard ceiling on decoded octets. Reaching it truncates, it does not throw. */
  readonly maxDecodedBytes: number;
  /** decoded/wire above this is a bomb. */
  readonly maxDecompressionRatio: number;
  /**
   * The ratio is only meaningful once there is enough output to judge. A 300
   * byte gzip of a repetitive 20 KiB page is normal and must not trip the
   * guard, so the ratio is not enforced below this many decoded octets.
   */
  readonly ratioFloorBytes?: number;
}

export interface ReadBodyOptions {
  readonly limits: BodyLimits;
  /** Raw `content-encoding` header value, if any. */
  readonly contentEncoding: string | null;
  /** Raw `content-type` header value, if any. */
  readonly contentType: string | null;
  /**
   * When false we count octets and return `body: null`. Used for HEAD, for
   * binary assets, and for weight sampling where the bytes are the answer.
   */
  readonly collectText: boolean;
}

export type BodyErrorClass = "DECOMPRESSION_BOMB" | "BODY_TOO_LARGE" | "PROTOCOL_ERROR";

export interface BodyResult {
  readonly ok: boolean;
  readonly errorClass: BodyErrorClass | null;
  readonly body: string | null;
  readonly wireBytes: number;
  readonly decodedBytes: number;
  readonly truncated: boolean;
  /** True when we stopped early and the caller must tear the socket down. */
  readonly aborted: boolean;
}

const DEFAULT_RATIO_FLOOR_BYTES = 64 * 1024;

/** Content types whose bytes are worth turning into a string. */
const TEXTUAL_TYPES = new Set([
  "application/atom+xml",
  "application/ecmascript",
  "application/javascript",
  "application/json",
  "application/ld+json",
  "application/manifest+json",
  "application/rdf+xml",
  "application/rss+xml",
  "application/x-javascript",
  "application/x-www-form-urlencoded",
  "application/xhtml+xml",
  "application/xml",
  "application/yaml",
  "image/svg+xml",
]);

export function isTextualContentType(contentType: string | null): boolean {
  if (contentType === null) return false;
  const essence = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (essence === "") return false;
  if (essence.startsWith("text/")) return true;
  if (essence.endsWith("+json") || essence.endsWith("+xml")) return true;
  return TEXTUAL_TYPES.has(essence);
}

export function charsetOf(contentType: string | null): string {
  if (contentType === null) return "utf-8";
  const match = /charset\s*=\s*"?([^";]+)"?/i.exec(contentType);
  const label = match?.[1]?.trim().toLowerCase();
  return label === undefined || label === "" ? "utf-8" : label;
}

function decodeText(buffer: Buffer, contentType: string | null): string {
  const charset = charsetOf(contentType);
  try {
    return new TextDecoder(charset, { fatal: false }).decode(buffer);
  } catch {
    // An unknown or hostile charset label must never fail the fetch.
    return new TextDecoder("utf-8", { fatal: false }).decode(buffer);
  }
}

function createDecoder(contentEncoding: string | null, maxOutputLength: number): Duplex | null {
  const encoding = (contentEncoding ?? "").split(",").pop()?.trim().toLowerCase() ?? "";
  // `maxOutputLength` is a second, independent bound inside zlib itself, so
  // even a bug in our accounting cannot let a single flush allocate the heap.
  const options = { maxOutputLength: Math.max(1, maxOutputLength) + 1 } as const;
  switch (encoding) {
    case "":
    case "identity":
      return null;
    case "gzip":
    case "x-gzip":
      return createGunzip(options);
    case "deflate":
      // Many servers send raw deflate under this name. `inflate` with
      // Z_SYNC_FLUSH handles the zlib-wrapped form; the raw form is retried by
      // the caller only if we see a header error, which in practice we treat
      // as a protocol error rather than guessing.
      return createInflate({ ...options, finishFlush: zlibConstants.Z_SYNC_FLUSH });
    case "deflate-raw":
      return createInflateRaw(options);
    case "br":
      return createBrotliDecompress(options);
    default:
      // An encoding we cannot decode: count wire bytes, return no text.
      return null;
  }
}

function isUnknownEncoding(contentEncoding: string | null): boolean {
  const encoding = (contentEncoding ?? "").split(",").pop()?.trim().toLowerCase() ?? "";
  return !["", "identity", "gzip", "x-gzip", "deflate", "deflate-raw", "br"].includes(encoding);
}

/**
 * Read a response body under a hard decoded-byte cap and a decompression-ratio
 * guard. Never buffers more than the cap. Returns rather than throws.
 */
export async function readBody(
  source: AsyncIterable<Uint8Array>,
  options: ReadBodyOptions,
): Promise<BodyResult> {
  const cap = Math.max(0, Math.floor(options.limits.maxDecodedBytes));
  const ratio = options.limits.maxDecompressionRatio;
  const ratioFloor = options.limits.ratioFloorBytes ?? DEFAULT_RATIO_FLOOR_BYTES;
  const wantText = options.collectText && isTextualContentType(options.contentType);

  const decoder = createDecoder(options.contentEncoding, cap);

  if (decoder === null) {
    return readIdentity(source, {
      cap,
      wantText,
      contentType: options.contentType,
      // An encoding we cannot decode is not text, whatever the content type
      // claims - we would be handing checks a pile of compressed noise.
      forceNoText: isUnknownEncoding(options.contentEncoding),
    });
  }

  const chunks: Buffer[] = [];
  let wireBytes = 0;
  let decodedBytes = 0;
  let truncated = false;
  let bomb = false;
  let protocolError = false;
  let stopped = false;

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    decoder.destroy();
  };

  decoder.on("data", (chunk: Buffer) => {
    if (stopped) return;
    let piece = chunk;
    const remaining = cap - decodedBytes;
    if (piece.length > remaining) {
      piece = piece.subarray(0, Math.max(0, remaining));
      truncated = true;
    }
    decodedBytes += piece.length;
    if (wantText && piece.length > 0) chunks.push(piece);

    if (
      wireBytes > 0 &&
      decodedBytes >= ratioFloor &&
      decodedBytes / wireBytes > ratio
    ) {
      bomb = true;
      stop();
      return;
    }
    if (truncated || decodedBytes >= cap) stop();
  });

  const finished = new Promise<void>((resolve) => {
    decoder.on("error", () => {
      // After we destroy the stream an error is expected and meaningless.
      if (!stopped) protocolError = true;
      resolve();
    });
    decoder.on("end", () => resolve());
    decoder.on("close", () => resolve());
  });

  try {
    for await (const chunk of source) {
      if (stopped) break;
      wireBytes += chunk.byteLength;
      const buffer = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      if (!decoder.write(buffer)) {
        await new Promise<void>((resolve) => {
          const done = (): void => resolve();
          decoder.once("drain", done);
          decoder.once("close", done);
          decoder.once("error", done);
        });
      }
      if (stopped) break;
    }
    if (!stopped) decoder.end();
  } catch {
    // The socket died mid-body. Whatever we decoded so far is still honest.
    protocolError = protocolError || decodedBytes === 0;
    stop();
  }

  await finished;

  if (bomb) {
    return {
      ok: false,
      errorClass: "DECOMPRESSION_BOMB",
      body: null,
      wireBytes,
      decodedBytes,
      truncated: true,
      aborted: true,
    };
  }
  if (protocolError && decodedBytes === 0) {
    return {
      ok: false,
      errorClass: "PROTOCOL_ERROR",
      body: null,
      wireBytes,
      decodedBytes,
      truncated: false,
      aborted: true,
    };
  }

  return {
    ok: true,
    errorClass: null,
    body: wantText ? decodeText(Buffer.concat(chunks), options.contentType) : null,
    wireBytes,
    decodedBytes,
    truncated,
    aborted: stopped,
  };
}

interface IdentityOptions {
  readonly cap: number;
  readonly wantText: boolean;
  readonly contentType: string | null;
  readonly forceNoText: boolean;
}

async function readIdentity(
  source: AsyncIterable<Uint8Array>,
  options: IdentityOptions,
): Promise<BodyResult> {
  const collect = options.wantText && !options.forceNoText;
  const chunks: Buffer[] = [];
  let wireBytes = 0;
  let decodedBytes = 0;
  let truncated = false;
  let aborted = false;

  try {
    for await (const chunk of source) {
      wireBytes += chunk.byteLength;
      const remaining = options.cap - decodedBytes;
      if (remaining <= 0) {
        truncated = true;
        aborted = true;
        break;
      }
      const buffer = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      const piece = buffer.length > remaining ? buffer.subarray(0, remaining) : buffer;
      if (piece.length < buffer.length) {
        truncated = true;
        aborted = true;
      }
      decodedBytes += piece.length;
      if (collect && piece.length > 0) chunks.push(piece);
      if (aborted) break;
    }
  } catch {
    if (decodedBytes === 0) {
      return {
        ok: false,
        errorClass: "PROTOCOL_ERROR",
        body: null,
        wireBytes,
        decodedBytes,
        truncated: false,
        aborted: true,
      };
    }
    truncated = true;
    aborted = true;
  }

  return {
    ok: true,
    errorClass: null,
    body: collect ? decodeText(Buffer.concat(chunks), options.contentType) : null,
    wireBytes,
    decodedBytes,
    truncated,
    aborted,
  };
}
