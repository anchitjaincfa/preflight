/**
 * src/lib/fetcher/dns.ts
 *
 * The production resolver.
 *
 * `resolve4` / `resolve6` / `resolveCname` only - never `dns.lookup`.
 * `lookup` goes through the operating system's name service switch, which
 * means `/etc/hosts`, mDNS, LDAP and anything else the host trusts. None of
 * that is visible to us, none of it is classifiable, and on a developer laptop
 * it happily answers `localhost`. The `resolve*` family talks to a DNS server
 * and hands back addresses we can inspect one by one.
 */
import "server-only";
import { Resolver } from "node:dns/promises";
import type { DnsResolver } from "./core";

export interface NodeResolverOptions {
  /** Per-query timeout in milliseconds. */
  readonly timeoutMs?: number;
  /** How many times the underlying resolver retries a query. */
  readonly tries?: number;
}

export function createNodeResolver(options: NodeResolverOptions = {}): DnsResolver {
  const resolver = new Resolver({
    timeout: options.timeoutMs ?? 3_000,
    tries: options.tries ?? 2,
  });

  return {
    async resolve4(hostname: string): Promise<readonly string[]> {
      return await resolver.resolve4(hostname);
    },
    async resolve6(hostname: string): Promise<readonly string[]> {
      return await resolver.resolve6(hostname);
    },
    async resolveCname(hostname: string): Promise<readonly string[]> {
      return await resolver.resolveCname(hostname);
    },
  };
}
