/**
 * src/lib/fetcher/agent.ts
 *
 * The pinned connection. This is the defence against DNS rebinding, and it is
 * the only file in the fetcher that opens a socket.
 *
 * -------------------------------------------------------------------------
 * WHY A CUSTOM CONNECTOR
 * -------------------------------------------------------------------------
 * Resolving a hostname, checking that the answer is public, and then calling
 * `fetch(url)` is NOT safe. The second lookup is a completely separate DNS
 * query: an attacker who controls the zone answers the first one with a public
 * address and the second one with 169.254.169.254. The check and the connect
 * must use the SAME address, which means we have to reach into the connector.
 *
 * So: we resolve, we classify, and then we hand undici a connector that
 * replaces the *connect target* with the validated IP while leaving the URL
 * and therefore the `Host` header untouched, and sets the TLS `servername` to
 * the original hostname so SNI and certificate verification still work
 * normally. The server sees an ordinary request; we control which machine
 * receives it.
 *
 * NEVER replace this with `fetch()`. NEVER call `setGlobalDispatcher` - that
 * would pin one target's address for every other request in the process.
 *
 * -------------------------------------------------------------------------
 * WHY undici.request AND NOT fetch
 * -------------------------------------------------------------------------
 * `fetch` transparently decompresses and gives you no way to learn how many
 * octets actually crossed the wire. Without both numbers there is no
 * decompression-ratio guard and no honest page-weight evidence, so we use
 * `undici.request`, ask for compression ourselves, and decode in `body.ts`.
 *
 * Redirects are never followed by the transport. undici v8 only follows them
 * when the redirect interceptor is installed, and we never install it - every
 * hop is re-normalised, re-resolved, re-classified and re-pinned by `core.ts`,
 * because a public hop 1 grants nothing to hop 2.
 */
import "server-only";
import { Agent, buildConnector, request as undiciRequest } from "undici";
import type { LookupFunction, Socket } from "node:net";
import type { TLSSocket } from "node:tls";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { sameAddress } from "./classify";
import {
  PinnedAddressMismatchError,
  TransportFailure,
  type TlsObservation,
  type Transport,
  type TransportRequest,
  type TransportResponse,
} from "./transport";

function isAddressLiteral(hostname: string): boolean {
  return /^[0-9.]+$/.test(hostname) || hostname.includes(":");
}

function readTls(socket: Socket | TLSSocket | null, hostname: string): TlsObservation | null {
  if (socket === null || !("getPeerCertificate" in socket)) return null;
  const tlsSocket = socket as TLSSocket;
  let certificate: ReturnType<TLSSocket["getPeerCertificate"]> | null = null;
  try {
    certificate = tlsSocket.getPeerCertificate(false);
  } catch {
    certificate = null;
  }
  const authorized = tlsSocket.authorized === true;
  const authorizationError =
    tlsSocket.authorizationError === undefined || tlsSocket.authorizationError === null
      ? null
      : String(tlsSocket.authorizationError);

  const altNames = typeof certificate?.subjectaltname === "string" ? certificate.subjectaltname : "";
  return {
    protocol: tlsSocket.getProtocol?.() ?? null,
    validFrom: typeof certificate?.valid_from === "string" ? certificate.valid_from : null,
    validTo: typeof certificate?.valid_to === "string" ? certificate.valid_to : null,
    issuer: typeof certificate?.issuer?.O === "string" ? certificate.issuer.O : null,
    // Node already enforces identity against `servername`; `authorized` is the
    // authoritative answer. The SAN scan is only for the case where a caller
    // has relaxed verification, which we never do.
    subjectAltNameMatched: authorized || matchesAltName(altNames, hostname),
    authorized,
    authorizationError,
  };
}

function matchesAltName(subjectAltName: string, hostname: string): boolean {
  if (subjectAltName === "") return false;
  const host = hostname.toLowerCase();
  return subjectAltName
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith("DNS:"))
    .map((entry) => entry.slice(4).toLowerCase())
    .some((pattern) => {
      if (pattern === host) return true;
      if (!pattern.startsWith("*.")) return false;
      const suffix = pattern.slice(1);
      return host.endsWith(suffix) && host.slice(0, host.length - suffix.length).indexOf(".") < 0;
    });
}

/**
 * A `lookup` implementation that ignores the hostname it is handed and always
 * answers with the address we already validated. Node calls it with
 * `all: true` in some versions and expects an array back, so both response
 * shapes are honoured - getting this wrong silently falls back to a real
 * resolution, which is the exact hole we are closing.
 */
function pinnedLookup(address: string, family: 4 | 6): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all === true) {
      callback(null, [{ address, family }]);
    } else {
      callback(null, address, family);
    }
  };
}

/**
 * The production transport. One dispatcher per request, destroyed when the
 * response is disposed - a pooled connection that outlives its pin would be a
 * rebinding window all by itself.
 */
export const undiciTransport: Transport = async (
  request: TransportRequest,
): Promise<TransportResponse> => {
  const connector = buildConnector({ timeout: request.connectTimeoutMs });
  const servername = isAddressLiteral(request.hostname) ? undefined : request.hostname;

  // A holder rather than a plain `let`, so TypeScript does not narrow the
  // socket to `never` on the strength of its initial value.
  const observed: { socket: Socket | TLSSocket | null; connectMs: number } = {
    socket: null,
    connectMs: 0,
  };

  const dispatcher = new Agent({
    connections: 1,
    pipelining: 0,
    keepAliveTimeout: 1,
    keepAliveMaxTimeout: 1,
    connectTimeout: request.connectTimeoutMs,
    headersTimeout: request.timeoutMs,
    bodyTimeout: request.timeoutMs,
    // undici v8 does not follow redirects unless the redirect interceptor is
    // installed. We never install it: every hop is core.ts's decision.
    connect(options, callback) {
      const startedAt = performance.now();
      connector(
        {
          ...options,
          // The one substitution that matters: dial the validated address.
          hostname: request.pinned.address,
          host: request.pinned.address,
          // ...while TLS still negotiates and verifies the real name.
          servername,
        },
        (error, connected) => {
          if (error !== null || connected === null || connected === undefined) {
            callback(error ?? new Error("connect failed"), null);
            return;
          }
          const remote = connected.remoteAddress ?? "";
          if (!sameAddress(remote, request.pinned.address)) {
            // Somebody else answered. Do not send the request.
            connected.destroy();
            callback(new PinnedAddressMismatchError(), null);
            return;
          }
          observed.connectMs = performance.now() - startedAt;
          observed.socket = connected;
          callback(null, connected);
        },
      );
    },
  });

  const requestStartedAt = performance.now();
  let response: Awaited<ReturnType<typeof undiciRequest>>;
  try {
    response = await undiciRequest(request.url, {
      dispatcher,
      method: request.method,
      headers: { ...request.headers },
      signal: request.signal,
      headersTimeout: request.timeoutMs,
      bodyTimeout: request.timeoutMs,
    });
  } catch (error) {
    await dispatcher.destroy().catch(() => undefined);
    throw error;
  }
  const ttfbMs = performance.now() - requestStartedAt;

  // If our connector never ran, we have no evidence about which machine is on
  // the other end - and "no evidence" must not read as "the pinned address".
  // Fail closed rather than reporting an address we did not observe.
  const socket = observed.socket;
  if (socket === null) {
    await dispatcher.destroy().catch(() => undefined);
    throw new PinnedAddressMismatchError();
  }
  const remoteAddress = socket.remoteAddress ?? "";
  const tls = request.protocol === "https:" ? readTls(socket, request.hostname) : null;

  return {
    status: response.statusCode,
    headers: response.headers,
    body: response.body,
    remoteAddress,
    tls,
    connectMs: observed.connectMs,
    ttfbMs,
    async dispose() {
      try {
        await response.body.dump({ limit: 0 });
      } catch {
        try {
          response.body.destroy();
        } catch {
          // already gone
        }
      }
      // ALWAYS destroy: a leaked dispatcher is a leaked pool.
      await dispatcher.destroy().catch(() => undefined);
    },
  };
};

/**
 * Documented fallback for the case where the undici connector is unavailable
 * (a runtime that ships a stripped undici, or a future version that changes
 * `buildConnector`). Same guarantee by a different mechanism: `node:https`
 * accepts a `lookup` callback, and ours returns the pinned address and nothing
 * else, so the socket layer never performs a resolution of its own.
 *
 * The `host` option stays the real hostname, which is what keeps the `Host`
 * header and the SNI `servername` correct.
 *
 * WARNING: there is no third option. Calling plain `fetch()` after a preflight
 * DNS lookup is UNSAFE - `fetch` re-resolves the hostname when it connects, so
 * the address you validated is not necessarily the address you reach. Any
 * "resolve, check, then fetch" code is a DNS-rebinding hole.
 */
export const httpsFallbackTransport: Transport = async (
  request: TransportRequest,
): Promise<TransportResponse> => {
  const send = request.protocol === "https:" ? httpsRequest : httpRequest;
  const url = new URL(request.url);
  const startedAt = performance.now();
  let connectMs = 0;

  return await new Promise<TransportResponse>((resolve, reject) => {
    const clientRequest = send(
      {
        protocol: url.protocol,
        host: url.hostname,
        hostname: url.hostname,
        port: request.port,
        path: `${url.pathname}${url.search}`,
        method: request.method,
        headers: { ...request.headers },
        servername: isAddressLiteral(request.hostname) ? undefined : request.hostname,
        signal: request.signal,
        timeout: request.timeoutMs,
        // The pin. This callback is the ONLY resolution that happens: it
        // ignores the hostname it is given and answers with the address we
        // already validated. Node calls it with `all: true` in some versions
        // and expects an array back, so both shapes are honoured.
        lookup: pinnedLookup(request.pinned.address, request.pinned.family),
      },
      (incoming) => {
        const remote = incoming.socket.remoteAddress ?? "";
        if (!sameAddress(remote, request.pinned.address)) {
          incoming.destroy();
          clientRequest.destroy();
          reject(new PinnedAddressMismatchError());
          return;
        }
        resolve({
          status: incoming.statusCode ?? 0,
          headers: incoming.headers,
          body: incoming,
          remoteAddress: remote,
          tls:
            request.protocol === "https:"
              ? readTls(incoming.socket as TLSSocket, request.hostname)
              : null,
          connectMs,
          ttfbMs: performance.now() - startedAt,
          async dispose() {
            incoming.resume();
            incoming.destroy();
            clientRequest.destroy();
          },
        });
      },
    );

    clientRequest.on("socket", (socket) => {
      socket.once("connect", () => {
        connectMs = performance.now() - startedAt;
        if (!sameAddress(socket.remoteAddress ?? "", request.pinned.address)) {
          socket.destroy();
          clientRequest.destroy();
          reject(new PinnedAddressMismatchError());
        }
      });
    });
    clientRequest.on("timeout", () => {
      clientRequest.destroy();
      reject(new TransportFailure("TIMEOUT", "connection timed out"));
    });
    clientRequest.on("error", (error) => reject(error));
    clientRequest.end();
  });
};

/** True when the undici connector we rely on is actually present. */
export function undiciConnectorAvailable(): boolean {
  return typeof buildConnector === "function" && typeof Agent === "function";
}

/** The transport `index.ts` installs: undici, with the documented fallback. */
export const defaultTransport: Transport = undiciConnectorAvailable()
  ? undiciTransport
  : httpsFallbackTransport;
