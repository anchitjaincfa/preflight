/**
 * src/lib/fetcher/normalize.ts
 *
 * URL normalisation and the pre-DNS gate. Pure except for `node:url`'s IDNA
 * table, so it unit-tests without a socket or a resolver.
 *
 * Order matters here. Every rejection below happens BEFORE we spend a DNS
 * query, and long before we open a socket.
 */
import { domainToASCII } from "node:url";
import { classifyAddress, type AddressClassification } from "./classify";
import { BLOCKED_DOMAIN_SUFFIXES } from "./ipRanges";

export type NormalizeBlockReason =
  | "SCHEME_NOT_ALLOWED"
  | "PORT_NOT_ALLOWED"
  | "CREDENTIALS_IN_URL"
  | "PRIVATE_ADDRESS"
  | "SPECIAL_PURPOSE_ADDRESS"
  | "SELF_TARGET"
  | "HOST_NOT_ALLOWED";

export interface NormalizedTarget {
  /** Canonical absolute URL: ascii host, default port dropped, no fragment. */
  readonly url: string;
  readonly protocol: "http:" | "https:";
  /** Punycode/ASCII hostname, no brackets, no trailing dot. */
  readonly hostname: string;
  /** Hostname as it belongs in the Host header / SNI (brackets for IPv6). */
  readonly hostHeaderHost: string;
  readonly port: number;
  readonly origin: string;
  readonly pathWithQuery: string;
  /**
   * Set when the host is an address literal rather than a name. Such a target
   * needs no DNS: the literal itself is the pinned address.
   */
  readonly literal: AddressClassification | null;
}

export interface NormalizeOptions {
  readonly allowedPorts: readonly number[];
  /** Hostnames that are us. Fetching ourselves is an SSRF into our own app. */
  readonly selfHostnames?: readonly string[];
  /** When set, only these hostnames may be fetched at all (suffix-aware). */
  readonly allowedHostnames?: readonly string[] | null;
  /** Bare `example.com` gets an https:// scheme. Never changes any check. */
  readonly assumeHttps?: boolean;
}

export type NormalizeResult =
  | { readonly ok: true; readonly target: NormalizedTarget }
  | { readonly ok: false; readonly reason: NormalizeBlockReason; readonly message: string };

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.\-]*:/;

/**
 * C0 controls, DEL and any whitespace. A raw newline or tab inside a URL is
 * where header injection and request smuggling start, and the WHATWG parser
 * silently strips some of them, so we reject before it gets the chance.
 * Written as a code-point scan rather than a regex so the source file itself
 * contains no control characters.
 */
function hasForbiddenChar(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function normalizeTarget(raw: string, options: NormalizeOptions): NormalizeResult {
  const input = raw.trim();
  if (input.length === 0) {
    return block("SCHEME_NOT_ALLOWED", "That does not look like a web address.");
  }
  if (hasForbiddenChar(input)) {
    return block("SCHEME_NOT_ALLOWED", "That address contains characters we cannot fetch.");
  }

  const withScheme =
    SCHEME_RE.test(input) || options.assumeHttps === false ? input : `https://${input}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return block("SCHEME_NOT_ALLOWED", "That does not look like a web address.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return block(
      "SCHEME_NOT_ALLOWED",
      `Only http and https addresses can be scanned (got "${safeScheme(url.protocol)}").`,
    );
  }

  // Credentials in the URL are how `http://expected.com@169.254.169.254/` gets
  // past a human reviewer. There is no legitimate reason for a scan target to
  // carry them.
  if (url.username !== "" || url.password !== "") {
    return block(
      "CREDENTIALS_IN_URL",
      "Remove the username or password from the address before scanning it.",
    );
  }

  const protocol: "http:" | "https:" = url.protocol === "http:" ? "http:" : "https:";
  const defaultPort = protocol === "http:" ? 80 : 443;
  const port = url.port === "" ? defaultPort : Number(url.port);
  if (!Number.isInteger(port) || !options.allowedPorts.includes(port)) {
    return block(
      "PORT_NOT_ALLOWED",
      `Only ports ${options.allowedPorts.join(" and ")} can be scanned.`,
    );
  }

  const hostResult = normalizeHostname(url.hostname);
  if (hostResult === null) {
    return block("HOST_NOT_ALLOWED", "That address does not have a valid hostname.");
  }
  const { hostname, isLiteral } = hostResult;

  // Address literals skip DNS entirely: the literal itself is what we pin.
  let literal: AddressClassification | null = null;
  if (isLiteral) {
    literal = classifyAddress(hostname);
    if (!literal.isPublic) {
      return block(
        literal.blockReason === "PRIVATE_ADDRESS" ? "PRIVATE_ADDRESS" : "SPECIAL_PURPOSE_ADDRESS",
        "That address points at a private or reserved network, so we will not fetch it.",
      );
    }
  } else if (isBlockedDomain(hostname)) {
    return block(
      "HOST_NOT_ALLOWED",
      "That hostname is reserved for local or special use and cannot be scanned.",
    );
  }

  for (const self of options.selfHostnames ?? []) {
    if (self !== "" && hostname === self.toLowerCase()) {
      return block("SELF_TARGET", "We do not scan our own site.");
    }
  }

  const allowed = options.allowedHostnames;
  if (allowed && !allowed.some((candidate) => hostMatches(hostname, candidate))) {
    return block("HOST_NOT_ALLOWED", "That address is outside the site being scanned.");
  }

  const hostHeaderHost = literal !== null && literal.family === 6 ? `[${hostname}]` : hostname;
  const authority = port === defaultPort ? hostHeaderHost : `${hostHeaderHost}:${port}`;
  const pathWithQuery = `${url.pathname === "" ? "/" : url.pathname}${url.search}`;
  const origin = `${protocol}//${authority}`;

  return {
    ok: true,
    target: {
      url: `${origin}${pathWithQuery}`,
      protocol,
      hostname,
      hostHeaderHost,
      port,
      origin,
      pathWithQuery,
      literal,
    },
  };
}

interface HostShape {
  readonly hostname: string;
  readonly isLiteral: boolean;
}

/**
 * WHATWG `new URL()` already lowercases, punycodes and canonicalises IPv4
 * literals (`0177.0.0.1` becomes `127.0.0.1`). We redo the work anyway: this
 * module has to be correct on its own, not correct because of a dependency's
 * current behaviour.
 */
function normalizeHostname(rawHostname: string): HostShape | null {
  let host = rawHostname.trim().toLowerCase();
  if (host.length === 0) return null;

  if (host.startsWith("[")) {
    if (!host.endsWith("]")) return null;
    const inner = host.slice(1, -1);
    // A zone id makes the address scoped, i.e. definitionally not reachable.
    if (inner.includes("%")) return null;
    const parsed = classifyAddress(inner);
    if (parsed.family !== 6) return null;
    return { hostname: parsed.address, isLiteral: true };
  }

  // A single trailing dot is the DNS root marker; more than one is malformed.
  if (host.endsWith(".")) {
    host = host.slice(0, -1);
    if (host.endsWith(".")) return null;
  }
  if (host.length === 0) return null;

  // Bare IPv6 without brackets is not a legal URL host, but treat it as a
  // literal rather than a name so it can never reach a resolver.
  if (host.includes(":")) {
    const parsed = classifyAddress(host);
    if (parsed.family !== 6) return null;
    return { hostname: parsed.address, isLiteral: true };
  }

  const asLiteral = classifyAddress(host);
  if (asLiteral.family === 4) {
    return { hostname: asLiteral.address, isLiteral: true };
  }

  const ascii = domainToASCII(host);
  if (ascii === "") return null;
  if (ascii.includes("..") || ascii.startsWith(".") || ascii.length > 253) return null;
  // Re-check: IDNA maps some exotic digit forms onto an address literal.
  const reclassified = classifyAddress(ascii);
  if (reclassified.family === 4) {
    return { hostname: reclassified.address, isLiteral: true };
  }
  return { hostname: ascii, isLiteral: false };
}

function isBlockedDomain(hostname: string): boolean {
  return BLOCKED_DOMAIN_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
  );
}

function hostMatches(hostname: string, candidate: string): boolean {
  const wanted = candidate.trim().toLowerCase().replace(/\.$/, "");
  if (wanted === "") return false;
  return hostname === wanted || hostname.endsWith(`.${wanted}`);
}

function safeScheme(protocol: string): string {
  return protocol.replace(/[^a-z0-9+.\-:]/gi, "").slice(0, 16);
}

function block(reason: NormalizeBlockReason, message: string): NormalizeResult {
  return { ok: false, reason, message };
}

/**
 * Hostnames that are this deployment. Reading env is the caller's job and the
 * values are passed in, so this stays pure and testable; `index.ts` supplies
 * `process.env`. `NEXT_PUBLIC_APP_URL` and the `VERCEL_*` host variables are
 * both honoured, plus localhost for local development.
 */
export function computeSelfHostnames(
  env: Readonly<Record<string, string | undefined>>,
): readonly string[] {
  const candidates = [
    env["NEXT_PUBLIC_APP_URL"],
    env["VERCEL_URL"],
    env["VERCEL_PROJECT_PRODUCTION_URL"],
    env["VERCEL_BRANCH_URL"],
  ];
  const out = new Set<string>(["localhost", "127.0.0.1", "0.0.0.0", "::1"]);
  for (const candidate of candidates) {
    const hostname = hostnameOf(candidate);
    if (hostname !== null) out.add(hostname);
  }
  return [...out];
}

function hostnameOf(value: string | undefined): string | null {
  if (value === undefined || value.trim() === "") return null;
  const text = value.trim();
  const withScheme = SCHEME_RE.test(text) ? text : `https://${text}`;
  try {
    const parsed = new URL(withScheme);
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    return host === "" ? null : host;
  } catch {
    return null;
  }
}
