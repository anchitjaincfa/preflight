/**
 * src/lib/fetcher/classify.ts
 *
 * Address parsing + classification. Pure, synchronous, no I/O, no imports
 * beyond the vendored registry data — so it is trivially unit-testable and can
 * never be the thing that leaks a socket.
 *
 * Everything here fails closed: an address we cannot parse is not public, an
 * address that matches any special-purpose row is not public, and an IPv6
 * address outside global unicast is not public even if no row matched.
 */
import {
  IPV4_SPECIAL_RANGES,
  IPV6_SPECIAL_RANGES,
  IPV6_GLOBAL_UNICAST_CIDR,
  PRIVATE_CLASSIFICATIONS,
  type EmbeddedV4Layout,
  type SpecialRange,
} from "./ipRanges";

export type AddressBlockReason = "PRIVATE_ADDRESS" | "SPECIAL_PURPOSE_ADDRESS";

export interface AddressClassification {
  /** Canonical text form of the address, or the raw input if unparseable. */
  readonly address: string;
  readonly family: 4 | 6 | null;
  readonly isPublic: boolean;
  /** Stable label, e.g. "loopback", "cloud-metadata", "6to4:private-use". */
  readonly classification: string;
  /** null when isPublic. */
  readonly blockReason: AddressBlockReason | null;
  /** For IPv6 forms that carry an IPv4 address, the decoded IPv4. */
  readonly embeddedV4: string | null;
}

/* -------------------------------------------------------------------------
 * IPv4 parsing
 * ---------------------------------------------------------------------- */

/** Strict dotted quad: four decimal octets, no leading zeros, no whitespace. */
export function parseIPv4Strict(text: string): Uint8Array | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i += 1) {
    const part = parts[i];
    if (part === undefined) return null;
    if (part.length === 0 || part.length > 3) return null;
    if (!/^[0-9]+$/.test(part)) return null;
    if (part.length > 1 && part.startsWith("0")) return null;
    const value = Number(part);
    if (value > 255) return null;
    out[i] = value;
  }
  return out;
}

/**
 * inet_aton semantics: 1..4 parts, each decimal / octal (`0` prefix) /
 * hexadecimal (`0x` prefix), with the final part absorbing the remaining
 * octets. This is how `0177.0.0.1`, `2130706433` and `0x7f.1` become
 * 127.0.0.1 in a browser, a curl, or an unsuspecting HTTP client.
 *
 * We use it for *detection*, not for dialling: if a hostname parses here, it
 * is an address literal and goes straight to classification.
 */
export function parseIPv4Permissive(text: string): Uint8Array | null {
  if (text.length === 0 || text.length > 63) return null;
  if (/[^0-9a-fA-FxX.]/.test(text)) return null;
  if (text.endsWith(".")) {
    // A single trailing dot is a fully-qualified-name marker; strip one.
    return parseIPv4Permissive(text.slice(0, -1));
  }
  const parts = text.split(".");
  if (parts.length < 1 || parts.length > 4) return null;

  const values: number[] = [];
  for (const part of parts) {
    const value = parseIPv4Part(part);
    if (value === null) return null;
    values.push(value);
  }

  const count = values.length;
  const out = new Uint8Array(4);
  // Leading parts are single octets; the last absorbs 32 - 8*(count-1) bits.
  for (let i = 0; i < count - 1; i += 1) {
    const value = values[i];
    if (value === undefined || value > 255) return null;
    out[i] = value;
  }
  const last = values[count - 1];
  if (last === undefined) return null;
  const remainingOctets = 4 - (count - 1);
  const maxLast = remainingOctets >= 4 ? 0xffffffff : 2 ** (8 * remainingOctets) - 1;
  if (last > maxLast) return null;
  for (let i = 0; i < remainingOctets; i += 1) {
    // eslint-disable-next-line no-bitwise
    out[3 - i] = Math.floor(last / 2 ** (8 * i)) % 256;
  }
  return out;
}

function parseIPv4Part(part: string): number | null {
  if (part.length === 0) return null;
  if (/^0[xX][0-9a-fA-F]+$/.test(part)) {
    const value = Number.parseInt(part.slice(2), 16);
    return Number.isSafeInteger(value) ? value : null;
  }
  if (/^0[0-7]+$/.test(part)) {
    const value = Number.parseInt(part.slice(1), 8);
    return Number.isSafeInteger(value) ? value : null;
  }
  if (/^[0-9]+$/.test(part)) {
    const value = Number(part);
    return Number.isSafeInteger(value) ? value : null;
  }
  return null;
}

/** True when the text is *some* IPv4 literal form, however creatively spelled. */
export function looksLikeIPv4Literal(text: string): boolean {
  return parseIPv4Permissive(text) !== null;
}

/* -------------------------------------------------------------------------
 * IPv6 parsing
 * ---------------------------------------------------------------------- */

/**
 * Full RFC 4291 textual form, including `::` compression and a dotted-quad
 * tail. Zone identifiers (`fe80::1%eth0`) are rejected outright — a scoped
 * address is by definition not globally reachable.
 */
export function parseIPv6(text: string): Uint8Array | null {
  if (text.length === 0 || text.includes("%")) return null;
  if (/[^0-9a-fA-F:.]/.test(text)) return null;

  let body = text;
  let tailBytes: Uint8Array | null = null;

  if (body.includes(".")) {
    const lastColon = body.lastIndexOf(":");
    if (lastColon < 0) return null;
    const dotted = body.slice(lastColon + 1);
    tailBytes = parseIPv4Strict(dotted);
    if (tailBytes === null) return null;
    body = body.slice(0, lastColon + 1);
    // Re-express the trailing 32 bits as two hex groups so the generic path
    // below is the only place that assembles bytes.
    const g1 = ((tailBytes[0] ?? 0) << 8) | (tailBytes[1] ?? 0);
    const g2 = ((tailBytes[2] ?? 0) << 8) | (tailBytes[3] ?? 0);
    body = `${body}${g1.toString(16)}:${g2.toString(16)}`;
  }

  const halves = body.split("::");
  if (halves.length > 2) return null;

  const headText = halves[0] ?? "";
  const tailText = halves.length === 2 ? (halves[1] ?? "") : null;

  const head = headText === "" ? [] : headText.split(":");
  const tail = tailText === null ? null : tailText === "" ? [] : tailText.split(":");

  const groups: number[] = [];
  for (const group of head) {
    const value = parseHexGroup(group);
    if (value === null) return null;
    groups.push(value);
  }

  if (tail === null) {
    if (groups.length !== 8) return null;
    return groupsToBytes(groups);
  }

  const tailGroups: number[] = [];
  for (const group of tail) {
    const value = parseHexGroup(group);
    if (value === null) return null;
    tailGroups.push(value);
  }

  const zeros = 8 - groups.length - tailGroups.length;
  // `::` must stand for at least one group, otherwise it is a malformed
  // address that different parsers disagree about. Reject it.
  if (zeros < 1) return null;

  const all = [...groups, ...new Array<number>(zeros).fill(0), ...tailGroups];
  return groupsToBytes(all);
}

function parseHexGroup(group: string): number | null {
  if (group.length === 0 || group.length > 4) return null;
  if (!/^[0-9a-fA-F]+$/.test(group)) return null;
  return Number.parseInt(group, 16);
}

function groupsToBytes(groups: readonly number[]): Uint8Array | null {
  if (groups.length !== 8) return null;
  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i += 1) {
    const value = groups[i];
    if (value === undefined || value < 0 || value > 0xffff) return null;
    out[i * 2] = (value >> 8) & 0xff;
    out[i * 2 + 1] = value & 0xff;
  }
  return out;
}

/* -------------------------------------------------------------------------
 * Formatting
 * ---------------------------------------------------------------------- */

export function formatIPv4(bytes: Uint8Array): string {
  return `${bytes[0] ?? 0}.${bytes[1] ?? 0}.${bytes[2] ?? 0}.${bytes[3] ?? 0}`;
}

/** RFC 5952 canonical form: lowercase, longest zero run compressed once. */
export function formatIPv6(bytes: Uint8Array): string {
  const groups: number[] = [];
  for (let i = 0; i < 8; i += 1) {
    groups.push(((bytes[i * 2] ?? 0) << 8) | (bytes[i * 2 + 1] ?? 0));
  }
  let bestStart = -1;
  let bestLen = 0;
  let runStart = -1;
  let runLen = 0;
  for (let i = 0; i < 8; i += 1) {
    if (groups[i] === 0) {
      if (runStart < 0) runStart = i;
      runLen += 1;
      if (runLen > bestLen) {
        bestLen = runLen;
        bestStart = runStart;
      }
    } else {
      runStart = -1;
      runLen = 0;
    }
  }
  if (bestLen < 2) {
    return groups.map((g) => g.toString(16)).join(":");
  }
  const head = groups.slice(0, bestStart).map((g) => g.toString(16)).join(":");
  const tail = groups.slice(bestStart + bestLen).map((g) => g.toString(16)).join(":");
  return `${head}::${tail}`;
}

/* -------------------------------------------------------------------------
 * CIDR tables
 * ---------------------------------------------------------------------- */

interface ParsedRange {
  readonly base: Uint8Array;
  readonly prefix: number;
  readonly entry: SpecialRange;
}

function parseCidr(cidr: string, family: 4 | 6): ParsedRange | null {
  const slash = cidr.lastIndexOf("/");
  if (slash < 0) return null;
  const addressText = cidr.slice(0, slash);
  const prefix = Number(cidr.slice(slash + 1));
  if (!Number.isInteger(prefix) || prefix < 0) return null;
  if (family === 4) {
    const base = parseIPv4Strict(addressText);
    if (base === null || prefix > 32) return null;
    return { base, prefix, entry: PLACEHOLDER };
  }
  const base = parseIPv6(addressText);
  if (base === null || prefix > 128) return null;
  return { base, prefix, entry: PLACEHOLDER };
}

const PLACEHOLDER: SpecialRange = {
  cidr: "",
  name: "",
  classification: "",
  globallyReachable: false,
};

function buildTable(ranges: readonly SpecialRange[], family: 4 | 6): readonly ParsedRange[] {
  const out: ParsedRange[] = [];
  for (const entry of ranges) {
    const parsed = parseCidr(entry.cidr, family);
    if (parsed === null) {
      // A malformed vendored row is a build-time bug, and silently dropping it
      // would silently open a hole. Fail loudly at module load.
      throw new Error(`fetcher/ipRanges: unparseable CIDR ${entry.cidr}`);
    }
    out.push({ base: parsed.base, prefix: parsed.prefix, entry });
  }
  return out;
}

const V4_TABLE = buildTable(IPV4_SPECIAL_RANGES, 4);
const V6_TABLE = buildTable(IPV6_SPECIAL_RANGES, 6);
const V6_GLOBAL_UNICAST = (() => {
  const parsed = parseCidr(IPV6_GLOBAL_UNICAST_CIDR, 6);
  if (parsed === null) throw new Error("fetcher/ipRanges: bad global unicast CIDR");
  return { base: parsed.base, prefix: parsed.prefix };
})();

function inRange(address: Uint8Array, base: Uint8Array, prefix: number): boolean {
  const fullBytes = prefix >> 3;
  for (let i = 0; i < fullBytes; i += 1) {
    if ((address[i] ?? 0) !== (base[i] ?? 0)) return false;
  }
  const remainingBits = prefix & 7;
  if (remainingBits === 0) return true;
  const mask = (0xff << (8 - remainingBits)) & 0xff;
  return ((address[fullBytes] ?? 0) & mask) === ((base[fullBytes] ?? 0) & mask);
}

/** Most specific matching row, or null. */
function matchTable(address: Uint8Array, table: readonly ParsedRange[]): SpecialRange | null {
  let best: ParsedRange | null = null;
  for (const range of table) {
    if (!inRange(address, range.base, range.prefix)) continue;
    if (best === null || range.prefix > best.prefix) best = range;
  }
  return best === null ? null : best.entry;
}

/* -------------------------------------------------------------------------
 * Embedded IPv4 extraction
 * ---------------------------------------------------------------------- */

function extractEmbeddedV4(address: Uint8Array, layout: EmbeddedV4Layout): Uint8Array[] {
  const at = (i: number): number => address[i] ?? 0;
  switch (layout) {
    case "tail32":
      return [Uint8Array.from([at(12), at(13), at(14), at(15)])];
    case "sixtofour":
      return [Uint8Array.from([at(2), at(3), at(4), at(5)])];
    case "teredo":
      return [
        // Teredo server address, in the clear.
        Uint8Array.from([at(4), at(5), at(6), at(7)]),
        // Teredo client address, obfuscated by XOR with all ones.
        Uint8Array.from([at(12) ^ 0xff, at(13) ^ 0xff, at(14) ^ 0xff, at(15) ^ 0xff]),
      ];
    case "rfc6052-48":
      // /48 translation prefix: bits 48..63 and 72..87. Byte 8 is the reserved
      // u-octet and is skipped.
      return [Uint8Array.from([at(6), at(7), at(9), at(10)])];
    default:
      return [];
  }
}

/* -------------------------------------------------------------------------
 * Classification
 * ---------------------------------------------------------------------- */

function reasonFor(classification: string): AddressBlockReason {
  const head = classification.split(":")[0] ?? classification;
  return PRIVATE_CLASSIFICATIONS.includes(head) ||
    PRIVATE_CLASSIFICATIONS.some((c) => classification.endsWith(`:${c}`))
    ? "PRIVATE_ADDRESS"
    : "SPECIAL_PURPOSE_ADDRESS";
}

function classifyIPv4Bytes(bytes: Uint8Array): AddressClassification {
  const address = formatIPv4(bytes);
  const match = matchTable(bytes, V4_TABLE);
  if (match === null) {
    return {
      address,
      family: 4,
      isPublic: true,
      classification: "global-unicast",
      blockReason: null,
      embeddedV4: null,
    };
  }
  return {
    address,
    family: 4,
    isPublic: false,
    classification: match.classification,
    blockReason: reasonFor(match.classification),
    embeddedV4: null,
  };
}

function classifyIPv6Bytes(bytes: Uint8Array): AddressClassification {
  const address = formatIPv6(bytes);
  const match = matchTable(bytes, V6_TABLE);

  if (match !== null) {
    // Decode any embedded IPv4 so the classification names what is really
    // being reached. The match itself is already disqualifying — an
    // IPv4-mapped or 6to4 address is never something we dial — but naming the
    // inner address is what makes the evidence readable and the tests sharp.
    let embedded: string | null = null;
    let classification = match.classification;
    for (const layout of match.embeddedV4 ?? []) {
      for (const candidate of extractEmbeddedV4(bytes, layout)) {
        const inner = classifyIPv4Bytes(candidate);
        if (!inner.isPublic) {
          return {
            address,
            family: 6,
            isPublic: false,
            classification: `${match.classification}:${inner.classification}`,
            blockReason: reasonFor(`${match.classification}:${inner.classification}`),
            embeddedV4: inner.address,
          };
        }
        embedded ??= inner.address;
      }
    }
    if (embedded !== null) classification = `${match.classification}:global-unicast`;
    return {
      address,
      family: 6,
      isPublic: false,
      classification,
      blockReason: reasonFor(classification),
      embeddedV4: embedded,
    };
  }

  // Backstop: nothing outside 2000::/3 is globally reachable.
  if (!inRange(bytes, V6_GLOBAL_UNICAST.base, V6_GLOBAL_UNICAST.prefix)) {
    return {
      address,
      family: 6,
      isPublic: false,
      classification: "not-globally-reachable",
      blockReason: "SPECIAL_PURPOSE_ADDRESS",
      embeddedV4: null,
    };
  }

  return {
    address,
    family: 6,
    isPublic: true,
    classification: "global-unicast",
    blockReason: null,
    embeddedV4: null,
  };
}

/**
 * The single entry point. Accepts any textual address; anything that does not
 * parse cleanly is not public.
 */
export function classifyAddress(ip: string): AddressClassification {
  const text = ip.trim();
  if (text.length === 0) return unparseable(ip);

  if (text.includes(":")) {
    const bytes = parseIPv6(text);
    if (bytes === null) return unparseable(ip);
    return classifyIPv6Bytes(bytes);
  }

  const strict = parseIPv4Strict(text);
  if (strict !== null) return classifyIPv4Bytes(strict);

  // Not canonical, but still an address literal (octal / hex / integer form).
  const permissive = parseIPv4Permissive(text);
  if (permissive !== null) return classifyIPv4Bytes(permissive);

  return unparseable(ip);
}

function unparseable(ip: string): AddressClassification {
  return {
    address: ip,
    family: null,
    isPublic: false,
    classification: "unparseable",
    blockReason: "SPECIAL_PURPOSE_ADDRESS",
    embeddedV4: null,
  };
}

export function isPublicAddress(ip: string): boolean {
  return classifyAddress(ip).isPublic;
}

/**
 * Byte-exact equality between two textual addresses, so `::ffff:203.0.113.5`
 * and `203.0.113.5` compare equal when we verify `socket.remoteAddress`
 * against the address we pinned.
 */
export function sameAddress(a: string, b: string): boolean {
  const left = canonicalBytes(a);
  const right = canonicalBytes(b);
  if (left === null || right === null) return false;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

/** v4-mapped IPv6 collapses to its 4 bytes so the two families compare. */
function canonicalBytes(ip: string): Uint8Array | null {
  const text = ip.trim().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  if (text.includes(":")) {
    const bytes = parseIPv6(text);
    if (bytes === null) return null;
    const isV4Mapped =
      bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
    return isV4Mapped ? bytes.slice(12) : bytes;
  }
  return parseIPv4Strict(text) ?? parseIPv4Permissive(text);
}
