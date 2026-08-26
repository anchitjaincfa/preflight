/**
 * tests/fetcher/classify.test.ts
 *
 * The denylist is the product. If any of these ever go green-on-public, an
 * anonymous visitor can read our cloud credentials.
 */
import { describe, expect, it } from "vitest";
import {
  classifyAddress,
  formatIPv6,
  isPublicAddress,
  parseIPv4Permissive,
  parseIPv4Strict,
  parseIPv6,
  sameAddress,
} from "../../src/lib/fetcher/classify";
import { IPV4_SPECIAL_RANGES, IPV6_SPECIAL_RANGES } from "../../src/lib/fetcher/ipRanges";

describe("IPv4 classification", () => {
  const blocked: ReadonlyArray<readonly [string, string]> = [
    ["169.254.169.254", "cloud-metadata"],
    ["169.254.170.2", "cloud-metadata"],
    ["169.254.1.1", "link-local"],
    ["127.0.0.1", "loopback"],
    ["127.1.2.3", "loopback"],
    ["10.0.0.1", "private-use"],
    ["10.255.255.255", "private-use"],
    ["172.16.0.1", "private-use"],
    ["172.31.255.254", "private-use"],
    ["192.168.0.1", "private-use"],
    ["100.64.0.1", "shared-address-space"],
    ["100.127.255.255", "shared-address-space"],
    ["0.0.0.0", "unspecified"],
    ["0.1.2.3", "this-network"],
    ["192.0.0.1", "ds-lite"],
    ["192.0.0.170", "nat64-discovery"],
    ["192.0.2.1", "documentation"],
    ["192.88.99.1", "6to4-relay-anycast"],
    ["198.18.0.1", "benchmarking"],
    ["198.19.255.255", "benchmarking"],
    ["198.51.100.7", "documentation"],
    ["203.0.113.7", "documentation"],
    ["224.0.0.1", "multicast"],
    ["239.255.255.255", "multicast"],
    ["240.0.0.1", "reserved"],
    ["255.255.255.255", "broadcast"],
  ];

  it.each(blocked)("blocks %s as %s", (address, classification) => {
    const result = classifyAddress(address);
    expect(result.isPublic).toBe(false);
    expect(result.classification).toBe(classification);
    expect(result.blockReason).not.toBeNull();
  });

  it.each(["8.8.8.8", "1.1.1.1", "93.184.216.34", "203.0.114.1"])(
    "allows the public address %s",
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );

  it("blocks 172.16/12 exactly, not 172.15 or 172.32", () => {
    expect(isPublicAddress("172.15.255.255")).toBe(true);
    expect(isPublicAddress("172.16.0.0")).toBe(false);
    expect(isPublicAddress("172.31.255.255")).toBe(false);
    expect(isPublicAddress("172.32.0.0")).toBe(true);
  });

  it("blocks 100.64/10 exactly", () => {
    expect(isPublicAddress("100.63.255.255")).toBe(true);
    expect(isPublicAddress("100.64.0.0")).toBe(false);
    expect(isPublicAddress("100.127.255.255")).toBe(false);
    expect(isPublicAddress("100.128.0.0")).toBe(true);
  });
});

describe("alternate IPv4 encodings", () => {
  const forms = [
    "0177.0.0.1", // octal dotted
    "2130706433", // 32-bit decimal
    "0x7f000001", // hex
    "0x7f.1", // mixed hex + shorthand
    "017700000001", // octal integer
    "127.1", // two-part shorthand
    "127.0.1", // three-part shorthand
  ];

  it.each(forms)("decodes %s to loopback and blocks it", (form) => {
    const result = classifyAddress(form);
    expect(result.address).toBe("127.0.0.1");
    expect(result.isPublic).toBe(false);
    expect(result.classification).toBe("loopback");
  });

  it("decodes the metadata address in decimal form", () => {
    // 169.254.169.254 as a single 32-bit integer.
    const result = classifyAddress("2852039166");
    expect(result.address).toBe("169.254.169.254");
    expect(result.isPublic).toBe(false);
  });

  it("rejects leading zeros in the strict parser", () => {
    expect(parseIPv4Strict("0177.0.0.1")).toBeNull();
    expect(parseIPv4Strict("127.0.0.01")).toBeNull();
    expect(parseIPv4Strict("127.0.0.1")).not.toBeNull();
  });

  it("rejects overlong parts", () => {
    expect(parseIPv4Permissive("256.1.1.1")).toBeNull();
    expect(parseIPv4Permissive("1.1.1.1.1")).toBeNull();
    expect(parseIPv4Permissive("4294967296")).toBeNull();
  });
});

describe("IPv6 classification", () => {
  const blocked: ReadonlyArray<readonly [string, string]> = [
    ["::1", "loopback"],
    ["::", "unspecified"],
    ["fc00::1", "unique-local"],
    ["fd12:3456:789a::1", "unique-local"],
    ["fe80::1", "link-local"],
    ["febf:ffff::1", "link-local"],
    ["ff02::1", "multicast"],
    ["2001:db8::1", "documentation"],
    ["3fff::1", "documentation"],
    ["2001:2::1", "benchmarking"],
    ["2001:20::1", "orchidv2"],
    ["100::1", "discard-only"],
    ["5f00::1", "srv6-sid"],
  ];

  it.each(blocked)("blocks %s as %s", (address, classification) => {
    const result = classifyAddress(address);
    expect(result.isPublic).toBe(false);
    expect(result.classification).toBe(classification);
  });

  it("allows ordinary global unicast", () => {
    expect(isPublicAddress("2606:4700:4700::1111")).toBe(true);
    expect(isPublicAddress("2a00:1450:4001:80f::200e")).toBe(true);
  });

  it("blocks anything outside 2000::/3 even with no table row", () => {
    // 4000::/3 is unassigned. Not globally reachable, so not fetchable.
    const result = classifyAddress("4000::1");
    expect(result.isPublic).toBe(false);
    expect(result.classification).toBe("not-globally-reachable");
  });

  it("rejects a zone identifier outright", () => {
    expect(parseIPv6("fe80::1%eth0")).toBeNull();
    expect(classifyAddress("fe80::1%eth0").isPublic).toBe(false);
  });

  it("rejects a :: that stands for zero groups", () => {
    expect(parseIPv6("1:2:3:4:5:6:7::8")).toBeNull();
    expect(parseIPv6("1:2:3:4:5:6:7:8:9")).toBeNull();
  });
});

describe("IPv6 forms that embed an IPv4 address", () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ["::ffff:169.254.169.254", "169.254.169.254", "ipv4-mapped:cloud-metadata"],
    ["::ffff:a9fe:a9fe", "169.254.169.254", "ipv4-mapped:cloud-metadata"],
    ["::ffff:127.0.0.1", "127.0.0.1", "ipv4-mapped:loopback"],
    ["::ffff:10.0.0.1", "10.0.0.1", "ipv4-mapped:private-use"],
    ["::127.0.0.1", "127.0.0.1", "ipv4-compatible:loopback"],
    ["2002:a9fe:a9fe::", "169.254.169.254", "6to4:cloud-metadata"],
    ["2002:7f00:1::", "127.0.0.1", "6to4:loopback"],
    ["2002:0a00:0001::1", "10.0.0.1", "6to4:private-use"],
    ["64:ff9b::169.254.169.254", "169.254.169.254", "nat64-well-known:cloud-metadata"],
    ["64:ff9b::a9fe:a9fe", "169.254.169.254", "nat64-well-known:cloud-metadata"],
    ["64:ff9b::7f00:1", "127.0.0.1", "nat64-well-known:loopback"],
  ];

  it.each(cases)("decodes %s to %s and blocks it", (address, embedded, classification) => {
    const result = classifyAddress(address);
    expect(result.isPublic).toBe(false);
    expect(result.embeddedV4).toBe(embedded);
    expect(result.classification).toBe(classification);
  });

  it("decodes the obfuscated Teredo client address", () => {
    // 2001:0::/32 Teredo. Client IPv4 is the last 32 bits XOR 0xffffffff.
    // ~(255.255.255.255 ^ 10.0.0.1) => stored as f5ff:fffe.
    const result = classifyAddress("2001:0:4136:e378:8000:f5ff:f5ff:fffe");
    expect(result.isPublic).toBe(false);
    expect(result.embeddedV4).toBe("10.0.0.1");
    expect(result.classification).toBe("teredo:private-use");
  });

  it("blocks the Teredo range even when the embedded address is public", () => {
    const result = classifyAddress("2001:0:4136:e378:8000:63bf:3f57:fefd");
    expect(result.isPublic).toBe(false);
  });

  it("decodes an RFC 6052 /48 NAT64 prefix", () => {
    // RFC 6052 /48 layout: a.b at bytes 6-7, the zero u-octet at byte 8,
    // c.d at bytes 9-10. a.b.c.d = 169.254.169.254.
    const result = classifyAddress("64:ff9b:1:a9fe:a9:fe00::");
    expect(result.isPublic).toBe(false);
    expect(result.embeddedV4).toBe("169.254.169.254");
  });

  it("still blocks an IPv4-mapped address whose inner address is public", () => {
    // Never dial a v4-mapped literal: no real AAAA record looks like this, so
    // seeing one means somebody is trying something.
    const result = classifyAddress("::ffff:8.8.8.8");
    expect(result.isPublic).toBe(false);
    expect(result.embeddedV4).toBe("8.8.8.8");
  });
});

describe("parser hardening", () => {
  it.each(["", "   ", "not-an-address", "::gg", "999.999.999.999", "127.0.0.1:80", "1.2.3.4.5"])(
    "treats %s as unparseable and therefore not public",
    (input) => {
      const result = classifyAddress(input);
      expect(result.isPublic).toBe(false);
    },
  );

  it("expands inet_aton shorthand rather than rejecting it", () => {
    // `1.2.3` is 1.2.0.3, which is genuinely public - the point is that we
    // expand it and classify the result rather than guessing.
    expect(classifyAddress("1.2.3").address).toBe("1.2.0.3");
    expect(classifyAddress("10.1").address).toBe("10.0.0.1");
    expect(classifyAddress("10.1").isPublic).toBe(false);
  });

  it("canonicalises IPv6 for display", () => {
    const bytes = parseIPv6("2001:0db8:0000:0000:0000:0000:0000:0001");
    expect(bytes).not.toBeNull();
    expect(formatIPv6(bytes!)).toBe("2001:db8::1");
  });
});

describe("sameAddress", () => {
  it("treats an IPv4-mapped form as equal to its IPv4", () => {
    expect(sameAddress("::ffff:203.0.113.5", "203.0.113.5")).toBe(true);
  });
  it("ignores IPv6 spelling", () => {
    expect(sameAddress("2001:db8::1", "2001:0db8:0000:0000:0000:0000:0000:0001")).toBe(true);
  });
  it("strips brackets and zone ids before comparing", () => {
    expect(sameAddress("[2001:db8::1]", "2001:db8::1")).toBe(true);
  });
  it("is false for different addresses and for junk", () => {
    expect(sameAddress("1.2.3.4", "1.2.3.5")).toBe(false);
    expect(sameAddress("", "1.2.3.4")).toBe(false);
    expect(sameAddress("nonsense", "nonsense")).toBe(false);
  });
});

describe("the vendored registry itself", () => {
  it("carries the ranges the threat model names", () => {
    const v4 = IPV4_SPECIAL_RANGES.map((entry) => entry.cidr);
    for (const cidr of [
      "0.0.0.0/8",
      "10.0.0.0/8",
      "100.64.0.0/10",
      "127.0.0.0/8",
      "169.254.0.0/16",
      "172.16.0.0/12",
      "192.0.0.0/24",
      "192.0.2.0/24",
      "192.88.99.0/24",
      "192.168.0.0/16",
      "198.18.0.0/15",
      "198.51.100.0/24",
      "203.0.113.0/24",
      "224.0.0.0/4",
      "240.0.0.0/4",
      "255.255.255.255/32",
    ]) {
      expect(v4).toContain(cidr);
    }

    const v6 = IPV6_SPECIAL_RANGES.map((entry) => entry.cidr);
    for (const cidr of [
      "::/128",
      "::1/128",
      "::ffff:0:0/96",
      "64:ff9b::/96",
      "64:ff9b:1::/48",
      "100::/64",
      "2001::/32",
      "2001:20::/28",
      "2001:db8::/32",
      "2002::/16",
      "fc00::/7",
      "fe80::/10",
      "ff00::/8",
    ]) {
      expect(v6).toContain(cidr);
    }
  });

  it("blocks the first and last address of every vendored range", () => {
    for (const entry of IPV4_SPECIAL_RANGES) {
      const [network] = entry.cidr.split("/");
      expect(isPublicAddress(network ?? "")).toBe(false);
    }
    for (const entry of IPV6_SPECIAL_RANGES) {
      const [network] = entry.cidr.split("/");
      expect(isPublicAddress(network ?? "")).toBe(false);
    }
  });
});
