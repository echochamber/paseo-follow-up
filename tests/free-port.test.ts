import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, connect, type Server } from "node:net";
import { join } from "node:path";
import { ephemeralRange, freePort, pickRange } from "../scripts/free-port.mjs";

/**
 * a-harness-port-cannot-be-taken (2026-12-05, test:install on #535, run 47582214753): check-install bound port 0, read
 * the port, closed it and started the daemon on it; the daemon failed with `listen EADDRINUSE`. Port 0 comes from the
 * kernel's ephemeral range, which it also hands to every outgoing connection, so any connect() in the gap could take
 * it. Every harness port now comes from `freePort` (scripts/free-port.mjs), below that range.
 */
const listen = (port: number) => new Promise<Server>((resolve, reject) => {
  const server = createServer(); server.once("error", reject); server.listen(port, "127.0.0.1", () => resolve(server));
});
const close = (server: Server) => new Promise<void>(r => server.close(() => r()));

test("an outgoing connection's local port comes from the ephemeral range, where port 0 picks too", async () => {
  // The cause, shown: a connect() is given a port in the same range bind(0) uses, so a port bound and released there
  // is up for grabs by any connection on the machine until the daemon binds it.
  const range = ephemeralRange();
  const server = await listen(0);
  const port = (server.address() as { port: number }).port;
  const socket = connect((server.address() as { port: number }).port, "127.0.0.1");
  await new Promise<void>((resolve, reject) => { socket.once("connect", () => resolve()); socket.once("error", reject); });
  const local = socket.localPort!;
  socket.destroy(); await close(server);
  for (const p of [port, local]) assert.ok(p >= range.low && p <= range.high, `${p} is in the ephemeral range ${range.low}-${range.high}`);
});

test("freePort picks a bindable port below the ephemeral range and never repeats one", async () => {
  const range = ephemeralRange();
  const ports = new Set<number>();
  for (let i = 0; i < 20; i++) {
    const port = await freePort();
    assert.ok(port < range.low && port >= 10_000, `${port} sits below the ephemeral range (${range.low})`);
    assert.ok(!ports.has(port), `${port} handed out twice`);
    ports.add(port);
  }
  const server = await listen([...ports][0]); await close(server);
});

test("freePort skips a port something already holds", async () => {
  const held = await listen(await freePort());
  const port = (held.address() as { port: number }).port;
  try {
    await assert.rejects(freePort({ range: { low: port, high: port }, attempts: 5 }), /No free port on 127\.0\.0\.1 between/);
  } finally { await close(held); }
});

test("the ephemeral range falls back to IANA's off Linux, and a range with no room below refuses", () => {
  assert.deepEqual(ephemeralRange(() => { throw new Error("no /proc"); }), { low: 49152, high: 65535 });
  assert.deepEqual(ephemeralRange(() => "32768\t60999\n"), { low: 32768, high: 60999 });
  assert.deepEqual(pickRange({ low: 32768, high: 60999 }), { low: 20_767, high: 32767 });
  assert.throws(() => pickRange({ low: 10_500, high: 65535 }), /No room below the ephemeral port range/);
});

test("no script or test picks a port by binding 0 and closing it", () => {
  // The bind-close-reuse shape on one line or across a helper: a listen on port 0 and a close in the same statement
  // block, with the port read out in between. A server that stays open on port 0 (a fake GitHub, a fixture) is fine.
  const files: string[] = [];
  const walk = (dir: string) => { for (const name of readdirSync(dir)) { const path = join(dir, name); if (statSync(path).isDirectory()) { if (name !== "node_modules" && name !== "fixtures") walk(path); } else if (/\.(m?js|ts|cjs)$/.test(name)) files.push(path); } };
  walk("scripts"); walk("tests");
  const offenders = files.filter(path => {
    const source = readFileSync(path, "utf8");
    return /listen\(\s*0\b[^;]*\)[^\n]*\n?[^\n]*address\(\)[^\n]*\.port[^\n]*\n?[^\n]*\.close\(/.test(source)
      && !/^tests\/free-port\.test\.ts$/.test(path);
  });
  assert.deepEqual(offenders, [], "pick harness ports with freePort (scripts/free-port.mjs)");
  assert.ok(files.length > 100, `scanned only ${files.length} files; the walk is broken`);
});
