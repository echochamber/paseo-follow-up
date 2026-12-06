// A port for a harness daemon (or any server a script starts later), picked so nothing else can take it first.
//
// The old way, bind port 0, read the port, close, start the daemon on it, lost the port now and then
// (2026-12-05, test:install on CI: the daemon failed with `listen EADDRINUSE 127.0.0.1:<port>`). Port 0 hands out
// a port from the kernel's ephemeral range, the same range it uses for every outgoing connection's local port, so
// in the gap between close and the daemon's listen any connect() on the machine (npm, gh, a test's fetch) could be
// given that port. This picks a free port BELOW the ephemeral range instead: the kernel never hands those out on
// its own, so only a process that asks for that exact number can collide, and the pick is random so two harness
// runs rarely ask for the same one. Ports this process already handed out are never repeated.
//
// tests/free-port.test.ts checks the range and that no script or test brings back the bind-close-reuse pattern.
import { readFileSync } from "node:fs";
import { createServer } from "node:net";

/** The kernel's ephemeral port range: Linux reads it from /proc, other systems use IANA's 49152–65535 (macOS). */
export function ephemeralRange(read = () => readFileSync("/proc/sys/net/ipv4/ip_local_port_range", "utf8")) {
  try {
    const [low, high] = read().trim().split(/\s+/).map(Number);
    if (Number.isInteger(low) && Number.isInteger(high) && low > 1024 && high >= low) return { low, high };
  } catch { /* not Linux */ }
  return { low: 49152, high: 65535 };
}

/** Where picks come from: up to 12k ports just below the ephemeral range, never below 10000. */
export function pickRange(range = ephemeralRange()) {
  const high = range.low - 1;
  const low = Math.max(10_000, high - 12_000);
  if (high - low < 1000) throw new Error(`No room below the ephemeral port range (${range.low}–${range.high}) to pick a harness port`);
  return { low, high };
}

const given = new Set();
const bindable = (port, host) => new Promise(resolve => {
  const server = createServer();
  server.once("error", () => resolve(false));
  server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
});

/** A free port on `host` outside the ephemeral range, not handed out before in this process. */
export async function freePort({ host = "127.0.0.1", range = pickRange(), attempts = 200 } = {}) {
  for (let i = 0; i < attempts; i++) {
    const port = range.low + Math.floor(Math.random() * (range.high - range.low + 1));
    if (given.has(port)) continue;
    if (await bindable(port, host)) { given.add(port); return port; }
  }
  throw new Error(`No free port on ${host} between ${range.low} and ${range.high} after ${attempts} tries`);
}
