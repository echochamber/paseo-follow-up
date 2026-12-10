/**
 * Follow-up's daemon address and connection rules (worker, standalone bridge, update watchdog), on top of the kit's
 * shared `daemon-endpoint` module (vendored in server/daemon-endpoint/; scripts/build.mjs inlines both). The URL is
 * the form Follow-up passes around (the watchdog gets it in its job), so a socket or pipe stays `ws+unix://<path>:/ws`
 * and each client turns it back into the kit's endpoint where it connects.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { describeConnectFailure, endpointFromListen, endpointFromUrl, findWebSocket, webSocketFactory } from "./daemon-endpoint/index.mjs";

/**
 * One config-to-URL rule. Match Paseo's getMainListenAddress (the kit's endpointFromListen): socket/pipe paths are
 * literal; TCP lists use the trimmed first entry; `override` (PASEO_DAEMON_URL) wins.
 */
export function daemonUrl(config, override) {
  if (override) return override;
  const endpoint = endpointFromListen(config.daemon?.listen);
  return endpoint.socketPath === null ? endpoint.url : `ws+unix://${endpoint.socketPath}:/ws`;
}

/** The socket or pipe path of a `ws+unix://<path>:/ws` address (a leading `~` is `home`), or null for TCP. */
export function daemonSocketPath(url, home) {
  return endpointFromUrl(url, home).socketPath;
}

/**
 * The `ws` package Paseo ships beside its client (`entry`, the client's resolved path), or null. Node's built-in
 * WebSocket, DaemonClient's default, can't open a socket or a pipe.
 */
export function socketBesideClient(entry) {
  return findWebSocket([() => entry]);
}

/**
 * The WebSocket every Follow-up daemon client opens (worker, bridge, update watchdog), for every way Paseo listens:
 * `WebSocket` is the `ws` package Paseo ships beside its client, given the path for a socket or pipe, as Paseo's own
 * CLI connects. A DaemonClient left on its default uses Node's built-in WebSocket, which rejects `ws+unix://`
 * ("expected a ws: or wss: url"), so a daemon listening on a socket was never reached (daemon-clients-reach-every-listener).
 */
export function daemonSocketFactory(WebSocket, home) {
  return (url, options) => {
    const endpoint = endpointFromUrl(url, home);
    return webSocketFactory(WebSocket, endpoint)(endpoint.url, options);
  };
}

/** A connection failure as one log line: the address (no credentials, no query) and the client's own reason. */
export function daemonFailure(url, error) {
  return describeConnectFailure(endpointFromUrl(url), error);
}

// What a numeric bind covers within its own family; a hostname or a cross-family match may reach another listener.
const COVERS = { "0.0.0.0": ["127.0.0.1"], "[::]": ["[::1]"] };
const NUMERIC = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/;
function tcpTarget(endpoint) {
  const { protocol, hostname, port } = new URL(endpoint.url);
  return protocol === "ws:" && NUMERIC.test(hostname) ? { host: hostname, port: port || "80" } : null;
}
/** The socket path `ws` dials for this endpoint: it re-parses the URL and splits `pathname + search` at a colon. */
function dialledSocket(endpoint) {
  const url = new URL(`ws+unix://${endpoint.socketPath}:/ws`);
  return (url.pathname + url.search).split(":")[0];
}
/** The absolute socket path Paseo bound, exactly as its lock records it, or null. */
function boundSocket(listen) {
  const path = listen.startsWith("unix://") ? listen.slice("unix://".length) : listen;
  return path.startsWith("/") ? path : null;
}
function covers(listen, dialled) {
  const socket = boundSocket(listen);
  if (socket || dialled.socketPath) return Boolean(socket && dialled.socketPath && dialledSocket(dialled) === socket);
  // Paseo's lock writes TCP as host:port; a bare listen there is a relative socket's name, never a port.
  if (!listen.includes(":")) return false;
  const b = tcpTarget(endpointFromListen(listen, homedir())), d = tcpTarget(dialled);
  return Boolean(b && d && b.port === d.port && (b.host === d.host || COVERS[b.host]?.includes(d.host)));
}

/** `home`'s local-credential token, only while its paseo.pid says that daemon listens at `url` (Paseo's CLI rule). */
export function localCredentialFor(home, url) {
  try {
    const lock = JSON.parse(readFileSync(join(home, "paseo.pid"), "utf8"));
    if (typeof lock.listen !== "string" || !lock.listen.trim()) return null;
    // The dialled `~` expands as daemonSocketFactory dials it; the lock's path is taken literally.
    if (!covers(lock.listen, endpointFromUrl(url, homedir()))) return null;
    const token = readFileSync(join(home, "local-credential"), "utf8").trim();
    return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

/** DaemonClient's auth: `password` (explicit) wins, then `home`'s checked local credential, then `fallback` (legacy file). */
export function daemonAuth(home, url, password, fallback) {
  if (password) return { password };
  const local = home && url ? { localCredential: () => localCredentialFor(home, url) ?? undefined } : {};
  return { ...(fallback ? { password: fallback } : {}), ...local };
}
