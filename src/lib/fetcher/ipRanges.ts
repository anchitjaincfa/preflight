/**
 * src/lib/fetcher/ipRanges.ts
 *
 * Vendored IANA special-purpose address registries (IPv4 + IPv6), plus the
 * non-registry blocks that are equally unroutable for our purposes
 * (multicast, reserved, limited broadcast) and the cloud instance metadata
 * address that every SSRF report starts with.
 *
 * This file is DATA ONLY. It has no imports so it can never pull anything
 * server-side into a test or a client graph. Parsing and matching live in
 * `classify.ts`.
 *
 * -------------------------------------------------------------------------
 * POLICY (fail closed)
 * -------------------------------------------------------------------------
 * The `globallyReachable` column is reproduced from IANA for fidelity, but we
 * do NOT use it to grant access. A scan target is a website. None of these
 * blocks — not even the handful IANA marks globally reachable (anycast
 * infrastructure such as AS112, AMT, PCP, TURN, ORCHIDv2) — ever serve one.
 * So the rule is: *any* match in these tables means "not public". Adding a
 * range can only ever tighten the fetcher, never loosen it.
 *
 * A second, broader rule lives in `classify.ts`: an IPv6 address outside
 * `2000::/3` (global unicast) is denied even if no table row matches. That is
 * the backstop for anything IANA adds after this file was written.
 *
 * Sources:
 *   IANA IPv4 Special-Purpose Address Registry
 *   IANA IPv6 Special-Purpose Address Registry
 *   RFC 1112 / 5771 (multicast), RFC 1122 (reserved, broadcast)
 */

/** How an embedded IPv4 address is carried inside an IPv6 address. */
export type EmbeddedV4Layout =
  /** Last 32 bits: ::ffff:a.b.c.d, ::a.b.c.d, 64:ff9b::a.b.c.d */
  | "tail32"
  /** RFC 3056 6to4: bytes 2..5 */
  | "sixtofour"
  /** RFC 4380 Teredo: server at bytes 4..7, client at bytes 12..15 XOR 0xFF */
  | "teredo"
  /** RFC 6052 /48 translation prefix: bytes 6,7,9,10 (byte 8 is the u-octet) */
  | "rfc6052-48";

export interface SpecialRange {
  /** CIDR in canonical text form. */
  readonly cidr: string;
  /** IANA registry name, or the RFC that reserves the block. */
  readonly name: string;
  /** Stable machine-readable label surfaced to callers and evidence. */
  readonly classification: string;
  /** IANA "Globally Reachable" column. Recorded, deliberately not obeyed. */
  readonly globallyReachable: boolean;
  /**
   * When present, the block carries an IPv4 address that MUST be extracted and
   * re-classified. A v6 address whose embedded v4 is private is private.
   */
  readonly embeddedV4?: readonly EmbeddedV4Layout[];
}

/**
 * IPv4. Ordered longest-prefix-last is NOT required — `classify.ts` picks the
 * most specific match — but keeping them sorted by address helps review.
 */
export const IPV4_SPECIAL_RANGES: readonly SpecialRange[] = [
  { cidr: "0.0.0.0/8", name: '"This network"', classification: "this-network", globallyReachable: false },
  { cidr: "0.0.0.0/32", name: '"This host on this network"', classification: "unspecified", globallyReachable: false },
  { cidr: "10.0.0.0/8", name: "Private-Use", classification: "private-use", globallyReachable: false },
  { cidr: "100.64.0.0/10", name: "Shared Address Space (CGNAT)", classification: "shared-address-space", globallyReachable: false },
  { cidr: "127.0.0.0/8", name: "Loopback", classification: "loopback", globallyReachable: false },
  { cidr: "169.254.0.0/16", name: "Link Local", classification: "link-local", globallyReachable: false },
  // Not an IANA row: the cloud instance metadata service every provider hangs
  // off link-local. Called out separately so evidence and logs name it.
  { cidr: "169.254.169.254/32", name: "Cloud instance metadata service", classification: "cloud-metadata", globallyReachable: false },
  { cidr: "169.254.170.2/32", name: "ECS task metadata endpoint", classification: "cloud-metadata", globallyReachable: false },
  { cidr: "172.16.0.0/12", name: "Private-Use", classification: "private-use", globallyReachable: false },
  { cidr: "192.0.0.0/24", name: "IETF Protocol Assignments", classification: "ietf-protocol-assignments", globallyReachable: false },
  { cidr: "192.0.0.0/29", name: "IPv4 Service Continuity Prefix (DS-Lite)", classification: "ds-lite", globallyReachable: false },
  { cidr: "192.0.0.8/32", name: "IPv4 dummy address", classification: "ietf-protocol-assignments", globallyReachable: false },
  { cidr: "192.0.0.9/32", name: "Port Control Protocol Anycast", classification: "pcp-anycast", globallyReachable: true },
  { cidr: "192.0.0.10/32", name: "Traversal Using Relays around NAT Anycast", classification: "turn-anycast", globallyReachable: true },
  { cidr: "192.0.0.170/32", name: "NAT64/DNS64 Discovery", classification: "nat64-discovery", globallyReachable: false },
  { cidr: "192.0.0.171/32", name: "NAT64/DNS64 Discovery", classification: "nat64-discovery", globallyReachable: false },
  { cidr: "192.0.2.0/24", name: "Documentation (TEST-NET-1)", classification: "documentation", globallyReachable: false },
  { cidr: "192.31.196.0/24", name: "AS112-v4", classification: "as112", globallyReachable: true },
  { cidr: "192.52.193.0/24", name: "AMT", classification: "amt", globallyReachable: true },
  { cidr: "192.88.99.0/24", name: "Deprecated (6to4 Relay Anycast)", classification: "6to4-relay-anycast", globallyReachable: false },
  { cidr: "192.168.0.0/16", name: "Private-Use", classification: "private-use", globallyReachable: false },
  { cidr: "192.175.48.0/24", name: "Direct Delegation AS112 Service", classification: "as112", globallyReachable: true },
  { cidr: "198.18.0.0/15", name: "Benchmarking", classification: "benchmarking", globallyReachable: false },
  { cidr: "198.51.100.0/24", name: "Documentation (TEST-NET-2)", classification: "documentation", globallyReachable: false },
  { cidr: "203.0.113.0/24", name: "Documentation (TEST-NET-3)", classification: "documentation", globallyReachable: false },
  { cidr: "224.0.0.0/4", name: "Multicast (RFC 5771)", classification: "multicast", globallyReachable: false },
  { cidr: "240.0.0.0/4", name: "Reserved (RFC 1112)", classification: "reserved", globallyReachable: false },
  { cidr: "255.255.255.255/32", name: "Limited Broadcast (RFC 8190)", classification: "broadcast", globallyReachable: false },
];

export const IPV6_SPECIAL_RANGES: readonly SpecialRange[] = [
  { cidr: "::/128", name: "Unspecified Address", classification: "unspecified", globallyReachable: false },
  { cidr: "::1/128", name: "Loopback Address", classification: "loopback", globallyReachable: false },
  // ::a.b.c.d — deprecated IPv4-compatible form. Still accepted by many
  // resolvers and socket stacks, so it must decode.
  { cidr: "::/96", name: "IPv4-Compatible Address (deprecated)", classification: "ipv4-compatible", globallyReachable: false, embeddedV4: ["tail32"] },
  { cidr: "::ffff:0:0/96", name: "IPv4-mapped Address", classification: "ipv4-mapped", globallyReachable: false, embeddedV4: ["tail32"] },
  { cidr: "64:ff9b::/96", name: "IPv4-IPv6 Translat. (well-known NAT64)", classification: "nat64-well-known", globallyReachable: true, embeddedV4: ["tail32"] },
  { cidr: "64:ff9b:1::/48", name: "IPv4-IPv6 Translat. (local-use NAT64)", classification: "nat64-local", globallyReachable: false, embeddedV4: ["rfc6052-48", "tail32"] },
  { cidr: "100::/64", name: "Discard-Only Address Block", classification: "discard-only", globallyReachable: false },
  { cidr: "2001::/23", name: "IETF Protocol Assignments", classification: "ietf-protocol-assignments", globallyReachable: false },
  { cidr: "2001::/32", name: "TEREDO", classification: "teredo", globallyReachable: false, embeddedV4: ["teredo"] },
  { cidr: "2001:1::1/128", name: "Port Control Protocol Anycast", classification: "pcp-anycast", globallyReachable: true },
  { cidr: "2001:1::2/128", name: "Traversal Using Relays around NAT Anycast", classification: "turn-anycast", globallyReachable: true },
  { cidr: "2001:1::3/128", name: "DNS-SD Service Registration Protocol Anycast", classification: "dnssd-anycast", globallyReachable: true },
  { cidr: "2001:2::/48", name: "Benchmarking", classification: "benchmarking", globallyReachable: false },
  { cidr: "2001:3::/32", name: "AMT", classification: "amt", globallyReachable: true },
  { cidr: "2001:4:112::/48", name: "AS112-v6", classification: "as112", globallyReachable: true },
  { cidr: "2001:10::/28", name: "Deprecated (previously ORCHID)", classification: "orchid-deprecated", globallyReachable: false },
  { cidr: "2001:20::/28", name: "ORCHIDv2", classification: "orchidv2", globallyReachable: true },
  { cidr: "2001:30::/28", name: "Drone Remote ID Protocol Entity Tags (DETs)", classification: "drip-det", globallyReachable: true },
  { cidr: "2001:db8::/32", name: "Documentation", classification: "documentation", globallyReachable: false },
  { cidr: "2002::/16", name: "6to4", classification: "6to4", globallyReachable: false, embeddedV4: ["sixtofour"] },
  { cidr: "2620:4f:8000::/48", name: "Direct Delegation AS112 Service", classification: "as112", globallyReachable: true },
  { cidr: "3fff::/20", name: "Documentation", classification: "documentation", globallyReachable: false },
  { cidr: "5f00::/16", name: "Segment Routing (SRv6) SIDs", classification: "srv6-sid", globallyReachable: false },
  { cidr: "fc00::/7", name: "Unique-Local (ULA)", classification: "unique-local", globallyReachable: false },
  { cidr: "fe80::/10", name: "Link-Local Unicast", classification: "link-local", globallyReachable: false },
  { cidr: "ff00::/8", name: "Multicast", classification: "multicast", globallyReachable: false },
];

/**
 * IPv6 global unicast. Anything outside this is not globally reachable, full
 * stop — the backstop for registry rows added after this file was vendored.
 */
export const IPV6_GLOBAL_UNICAST_CIDR = "2000::/3";

/**
 * Classifications that mean "an attacker just reached something on a private
 * network". Everything else maps to SPECIAL_PURPOSE_ADDRESS.
 */
export const PRIVATE_CLASSIFICATIONS: readonly string[] = [
  "private-use",
  "loopback",
  "shared-address-space",
  "unique-local",
  "link-local",
  "cloud-metadata",
  "ds-lite",
  "this-network",
  "unspecified",
];

/**
 * Special-use domain names (RFC 6761, RFC 6762, RFC 7686, RFC 8375, RFC 9476).
 * These never resolve to something we should be fetching; several resolve to
 * loopback or to a local mDNS responder. Suffix match, case-insensitive.
 */
export const BLOCKED_DOMAIN_SUFFIXES: readonly string[] = [
  "localhost",
  "local",
  "localdomain",
  "internal",
  "intranet",
  "private",
  "corp",
  "home",
  "home.arpa",
  "lan",
  "onion",
  "alt",
  "test",
  "invalid",
  "example",
  "in-addr.arpa",
  "ip6.arpa",
];
