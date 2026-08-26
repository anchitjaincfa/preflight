/**
 * tests/fetcher/body.test.ts
 *
 * The cap must truncate rather than OOM, and the ratio guard must fire on a
 * bomb without firing on ordinary gzipped HTML.
 */
import { describe, expect, it } from "vitest";
import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";
import { Buffer } from "node:buffer";
import { charsetOf, isTextualContentType, readBody } from "../../src/lib/fetcher/body";
import { chunked, gzipBomb } from "./helpers";

const LIMITS = { maxDecodedBytes: 1024 * 1024, maxDecompressionRatio: 50 };

describe("content type sniffing", () => {
  it.each([
    "text/html",
    "text/plain; charset=utf-8",
    "application/json",
    "application/ld+json",
    "application/xml",
    "application/xhtml+xml",
    "image/svg+xml",
    "application/manifest+json",
  ])("treats %s as textual", (contentType) => {
    expect(isTextualContentType(contentType)).toBe(true);
  });

  it.each(["image/png", "font/woff2", "application/pdf", "application/octet-stream", null])(
    "treats %s as binary",
    (contentType) => {
      expect(isTextualContentType(contentType)).toBe(false);
    },
  );

  it("reads the charset", () => {
    expect(charsetOf('text/html; charset="ISO-8859-1"')).toBe("iso-8859-1");
    expect(charsetOf("text/html")).toBe("utf-8");
    expect(charsetOf(null)).toBe("utf-8");
  });
});

describe("identity bodies", () => {
  it("returns the text and counts both sides", async () => {
    const html = "<html><body>hello</body></html>";
    const result = await readBody(chunked(Buffer.from(html)), {
      limits: LIMITS,
      contentEncoding: null,
      contentType: "text/html",
      collectText: true,
    });
    expect(result.ok).toBe(true);
    expect(result.body).toBe(html);
    expect(result.wireBytes).toBe(html.length);
    expect(result.decodedBytes).toBe(html.length);
    expect(result.truncated).toBe(false);
  });

  it("truncates at the cap instead of buffering the whole thing", async () => {
    const big = Buffer.alloc(4 * 1024 * 1024, 0x41);
    const result = await readBody(chunked(big), {
      limits: { maxDecodedBytes: 1024, maxDecompressionRatio: 50 },
      contentEncoding: null,
      contentType: "text/plain",
      collectText: true,
    });
    expect(result.ok).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.decodedBytes).toBe(1024);
    expect(result.body?.length).toBe(1024);
    // It stopped pulling rather than reading four megabytes to find out.
    expect(result.wireBytes).toBeLessThan(big.length);
    expect(result.aborted).toBe(true);
  });

  it("counts bytes but returns no text for a binary type", async () => {
    const png = Buffer.alloc(2048, 0x89);
    const result = await readBody(chunked(png), {
      limits: LIMITS,
      contentEncoding: null,
      contentType: "image/png",
      collectText: true,
    });
    expect(result.body).toBeNull();
    expect(result.decodedBytes).toBe(2048);
    expect(result.wireBytes).toBe(2048);
  });

  it("decodes a declared legacy charset", async () => {
    const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9]); // "café" in latin-1
    const result = await readBody(chunked(latin1), {
      limits: LIMITS,
      contentEncoding: null,
      contentType: "text/html; charset=iso-8859-1",
      collectText: true,
    });
    expect(result.body).toBe("café");
  });

  it("falls back to utf-8 for a nonsense charset rather than failing", async () => {
    const result = await readBody(chunked(Buffer.from("hi")), {
      limits: LIMITS,
      contentEncoding: null,
      contentType: "text/html; charset=not-a-real-charset",
      collectText: true,
    });
    expect(result.ok).toBe(true);
    expect(result.body).toBe("hi");
  });
});

describe("compressed bodies", () => {
  it("decompresses gzip and reports both counts", async () => {
    const html = "<html>" + "x".repeat(4000) + "</html>";
    const wire = gzipSync(Buffer.from(html));
    const result = await readBody(chunked(wire), {
      limits: LIMITS,
      contentEncoding: "gzip",
      contentType: "text/html",
      collectText: true,
    });
    expect(result.ok).toBe(true);
    expect(result.body).toBe(html);
    expect(result.decodedBytes).toBe(html.length);
    expect(result.wireBytes).toBe(wire.length);
    expect(result.decodedBytes).toBeGreaterThan(result.wireBytes);
  });

  it("handles deflate and brotli", async () => {
    const text = "hello ".repeat(500);
    for (const [encoding, wire] of [
      ["deflate", deflateSync(Buffer.from(text))],
      ["br", brotliCompressSync(Buffer.from(text))],
    ] as const) {
      const result = await readBody(chunked(wire), {
        limits: LIMITS,
        contentEncoding: encoding,
        contentType: "text/plain",
        collectText: true,
      });
      expect(result.ok, encoding).toBe(true);
      expect(result.body, encoding).toBe(text);
    }
  });

  it("does not fire the ratio guard on ordinary compressible HTML", async () => {
    // Varied markup, the way a real page looks: compresses well, but nowhere
    // near 50x.
    let html = "<html><body>";
    for (let i = 0; i < 6000; i += 1) {
      html += `<div class="row-${i}" data-id="${(i * 2654435761) % 1000003}">Item ${i} - ${
        (i * 7919).toString(36)
      }</div>`;
    }
    html += "</body></html>";
    const wire = gzipSync(Buffer.from(html));
    expect(html.length / wire.length).toBeLessThan(50);
    const result = await readBody(chunked(wire), {
      limits: { maxDecodedBytes: 4 * 1024 * 1024, maxDecompressionRatio: 50 },
      contentEncoding: "gzip",
      contentType: "text/html",
      collectText: true,
    });
    expect(result.ok).toBe(true);
    expect(result.errorClass).toBeNull();
    expect(result.decodedBytes).toBe(html.length);
  });

  it("aborts a decompression bomb", async () => {
    const wire = gzipBomb(64 * 1024 * 1024);
    expect(wire.length).toBeLessThan(200 * 1024);
    const result = await readBody(chunked(wire), {
      limits: { maxDecodedBytes: 32 * 1024 * 1024, maxDecompressionRatio: 50 },
      contentEncoding: "gzip",
      contentType: "text/html",
      collectText: true,
    });
    expect(result.ok).toBe(false);
    expect(result.errorClass).toBe("DECOMPRESSION_BOMB");
    expect(result.body).toBeNull();
    expect(result.aborted).toBe(true);
    // It stopped early: nowhere near 64 MiB was ever materialised.
    expect(result.decodedBytes).toBeLessThan(32 * 1024 * 1024);
  });

  it("does not judge the ratio on a body too small to judge", async () => {
    // 40 bytes of wire expanding to 8 KiB is a ratio of ~200, but there is not
    // enough output to call it a bomb, and small hyper-compressible responses
    // are common. The floor keeps this a normal read.
    const wire = gzipSync(Buffer.alloc(8 * 1024, 0x41));
    const result = await readBody(chunked(wire), {
      limits: { maxDecodedBytes: 1024 * 1024, maxDecompressionRatio: 50 },
      contentEncoding: "gzip",
      contentType: "text/plain",
      collectText: true,
    });
    expect(result.ok).toBe(true);
    expect(result.errorClass).toBeNull();
    expect(result.decodedBytes).toBe(8 * 1024);
  });

  it("stops a bomb well before the byte cap when the cap is generous", async () => {
    const wire = gzipBomb(8 * 1024 * 1024);
    const result = await readBody(chunked(wire), {
      limits: { maxDecodedBytes: 8 * 1024 * 1024, maxDecompressionRatio: 50 },
      contentEncoding: "gzip",
      contentType: "text/html",
      collectText: true,
    });
    expect(result.errorClass).toBe("DECOMPRESSION_BOMB");
    expect(result.decodedBytes).toBeLessThan(8 * 1024 * 1024);
  });

  it("truncates a compressed body at the cap when the ratio is sane", async () => {
    // Random-ish content: barely compresses, so the ratio guard cannot fire
    // and the byte cap is the only thing stopping us.
    const payload = Buffer.alloc(512 * 1024);
    for (let i = 0; i < payload.length; i += 1) payload[i] = (i * 2654435761) % 256;
    const wire = gzipSync(payload);
    const result = await readBody(chunked(wire), {
      limits: { maxDecodedBytes: 4096, maxDecompressionRatio: 50 },
      contentEncoding: "gzip",
      contentType: "text/plain",
      collectText: true,
    });
    expect(result.ok).toBe(true);
    expect(result.errorClass).toBeNull();
    expect(result.truncated).toBe(true);
    expect(result.decodedBytes).toBe(4096);
  });

  it("counts bytes but returns no text for an encoding it cannot decode", async () => {
    const wire = Buffer.alloc(1000, 0x7a);
    const result = await readBody(chunked(wire), {
      limits: LIMITS,
      contentEncoding: "exotic-9000",
      contentType: "text/html",
      collectText: true,
    });
    expect(result.ok).toBe(true);
    expect(result.body).toBeNull();
    expect(result.wireBytes).toBe(1000);
  });

  it("reports a protocol error for a corrupt stream with no output", async () => {
    const garbage = Buffer.from("this is not gzip at all, not even close");
    const result = await readBody(chunked(garbage), {
      limits: LIMITS,
      contentEncoding: "gzip",
      contentType: "text/html",
      collectText: true,
    });
    expect(result.ok).toBe(false);
    expect(result.errorClass).toBe("PROTOCOL_ERROR");
  });

  it("survives a socket that dies mid-body", async () => {
    async function* dying(): AsyncGenerator<Uint8Array> {
      yield Buffer.from("<html>partial");
      throw new Error("ECONNRESET");
    }
    const result = await readBody(dying(), {
      limits: LIMITS,
      contentEncoding: null,
      contentType: "text/html",
      collectText: true,
    });
    expect(result.ok).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.body).toBe("<html>partial");
  });
});
