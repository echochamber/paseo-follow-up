// Pure helpers for scripts/check-multi-host.mjs: the host list one Paseo web app is given so it connects to two
// harness daemons, and which of a run's hosts get Follow-up.
//
// Paseo's app keeps its hosts in localStorage `@paseo:daemon-registry`, a JSON array of HostProfile records
// (packages/app/src/types/host-connection.ts in Paseo's source). A direct TCP connection's id is
// `direct:<endpoint>`, and the app rewrites a loopback endpoint to `localhost:<port>` when it reads one, so the entry
// is written that way already; the page is opened on `http://localhost:<port>` for the same reason (the daemon checks
// the page's Origin against its own host and its `daemon.cors.allowedOrigins`).

/** The storage key Paseo's app reads its host list from. */
export const REGISTRY_KEY = "@paseo:daemon-registry";

/** One host's registry entry: a direct TCP connection to a loopback daemon on `port`. */
export function hostProfile({ serverId, label, port, at = new Date(0).toISOString() }) {
  if (!serverId || typeof serverId !== "string") throw new Error("hostProfile needs a serverId");
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`hostProfile: bad port ${port}`);
  const endpoint = `localhost:${port}`;
  const connection = { id: `direct:${endpoint}`, type: "directTcp", endpoint };
  return {
    serverId, label: label?.trim() || serverId,
    appearance: { color: "none", badgeDisplay: null }, lifecycle: {},
    connections: [connection], preferredConnectionId: connection.id,
    createdAt: at, updatedAt: at,
  };
}

/** The whole stored value: hosts in the order given (the first is the one serving the page). */
export const registryValue = hosts => JSON.stringify(hosts.map(h => hostProfile(h)));

/** The origins a daemon must allow so a page served by another loopback daemon on `port` can connect to it. */
export const pageOrigins = port => [`http://localhost:${port}`, `http://127.0.0.1:${port}`];

/** `--follow-up both|a|b`: which of hosts "a" and "b" install Follow-up. */
export function followUpHosts(mode) {
  if (mode === "both") return ["a", "b"];
  if (mode === "a" || mode === "b") return [mode];
  throw new Error(`--follow-up must be both, a or b (got ${mode})`);
}

/**
 * Which of `titles` a surface lists, given the visible text boxes found in it (`{ text, x, y, width, height }`) and an
 * optional region (`{ left, right }` in page x). A title counts when some box's text starts with it inside the region.
 */
export function titlesListed(boxes, titles, region = null) {
  const inside = b => !region || (b.x + b.width > region.left && b.x < region.right);
  return titles.filter(t => boxes.some(b => inside(b) && b.width > 0 && b.height > 0 && b.text.trim().startsWith(t)));
}
