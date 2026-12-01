/**
 * One config-to-URL rule for the worker and standalone bridge (inlined by scripts/build.mjs).
 * Match Paseo's getMainListenAddress: socket/pipe paths are literal; TCP lists use the trimmed first entry.
 */
export function daemonUrl(config, override) {
  if (override) return override;
  const listen = config.daemon?.listen ?? "127.0.0.1:6767";
  if (listen.startsWith("pipe://") || listen.startsWith("unix://")) return `ws+unix://${listen.slice(7)}:/ws`;
  if (listen.startsWith("\\\\.\\pipe\\") || listen.startsWith("/") || listen.startsWith("~")) return `ws+unix://${listen}:/ws`;
  const main = listen.split(",", 1)[0].trim();
  return `ws://${/^\d+$/.test(main) ? `127.0.0.1:${main}` : main}/ws`;
}

/** The socket or pipe path of a `ws+unix://<path>:/ws` address (a leading `~` is `home`), or null for TCP. */
export function daemonSocketPath(url, home) {
  if (!url.startsWith("ws+unix://")) return null;
  const path = url.slice("ws+unix://".length).replace(/:\/ws$/, "");
  return home ? path.replace(/^~(?=[/\\])/, home) : path;
}

/**
 * The WebSocket every Follow-up daemon client opens (worker, bridge, update watchdog), for every way Paseo listens:
 * `WebSocket` is the `ws` package Paseo ships beside its client, given the path for a socket or pipe, as Paseo's own
 * CLI connects. A DaemonClient left on its default uses Node's built-in WebSocket, which rejects `ws+unix://`
 * ("expected a ws: or wss: url"), so a daemon listening on a socket was never reached (daemon-clients-reach-every-listener).
 */
export function daemonSocketFactory(WebSocket, home) {
  return (url, options) => {
    const socketPath = daemonSocketPath(url, home);
    return new WebSocket(socketPath ? `ws+unix://${socketPath}:/ws` : url, options?.protocols, { headers: options?.headers, ...(socketPath ? { socketPath } : {}) });
  };
}

/** A connection failure as one log line: the address (no credentials, no query) and the client's own reason. */
export function daemonFailure(url, error) {
  const address = url.startsWith("ws+unix://") ? url : url.replace(/\/\/[^/@]*@/, "//").replace(/[?#].*$/, "");
  const reason = String(error instanceof Error ? error.message : error ?? "unknown error").replace(/\s+/g, " ").trim().slice(0, 300) || "unknown error";
  return `can't connect to Paseo at ${address}: ${reason}`;
}
