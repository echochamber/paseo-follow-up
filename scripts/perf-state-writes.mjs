// follow-up.state bandwidth check (local, through harness-slot, Paseo 0.19+: HARNESS_PASEO=system): how many
// workspace_update messages Follow-up's workspace-state metadata causes, and how big each is, on perf-ui-setup's seed
// (default 20 followed workspaces) with scripted churn. docs/workspace-state.md, invariant 261.
//   1. start:   Follow-up's first reconcile and writes (the seed carries no key, so each workspace with a word gets one);
//   2. churn:   --minutes of task changes through follow.obligation: every --flip seconds one workspace's task goes
//               blocked-on-an-action (Needs you) or done (its word goes back), every --noise seconds a task's evidence
//               changes (no word changes: must write nothing);
//   3. restart: `paseo plugin reload follow-up` on the isolated home, then --settle seconds: a restart whose keys
//               already match must write nothing.
// Prints one JSON object: writes per phase, writes per hour during churn, flips, and the bytes of each
// state-changing workspace_update (the JSON message as the client receives it; median, p95, max).
//   HARNESS_PASEO=system ~/paseo-harness/tools/harness-slot node scripts/perf-state-writes.mjs [--workspaces 20]
//     [--minutes 10] [--flip 20] [--noise 5] [--settle 30] [--out <json>]
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile, rm, realpath } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { harness } from "./harness.mjs";
import { harnessEnv } from "./harness-env.mjs";

await harness();
const exec = promisify(execFile);
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const N = Number(arg("workspaces", "20")); const MINUTES = Number(arg("minutes", "10"));
const FLIP_S = Number(arg("flip", "20")); const NOISE_S = Number(arg("noise", "5")); const SETTLE_S = Number(arg("settle", "30"));
const OUT = arg("out", null);
const KEY = "follow-up.state";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.error("[state-writes]", ...a);

// The installed Paseo's own client (0.19 has subscribeRawMessages and workspace metadata; the dev dependency is older).
const paseoBin = await realpath((await exec("which", ["paseo"])).stdout.trim());
const require = createRequire(join(dirname(dirname(paseoBin)), "package.json"));
const { DaemonClient } = await import(require.resolve("@getpaseo/client/internal/daemon-client"));

const tmp = await mkdtemp(join(tmpdir(), "follow-state-writes-")); const infoPath = join(tmp, "info.json");
const setup = spawn(process.execPath, ["scripts/perf-ui-setup.mjs", infoPath, "--workspaces", String(N), "--awake", "2"], { stdio: ["ignore", "inherit", "inherit"], env: process.env });
const setupExit = new Promise(r => setup.once("exit", r));
const cleanup = async () => { if (setup.exitCode === null) { setup.kill("SIGTERM"); await Promise.race([setupExit, sleep(180_000)]); } if (setup.exitCode === null) setup.kill("SIGKILL"); await rm(tmp, { recursive: true, force: true }).catch(() => {}); };
process.once("SIGINT", () => cleanup().then(() => process.exit(130)));
process.once("SIGTERM", () => cleanup().then(() => process.exit(143)));

let client = null;
try {
  for (let i = 0; !existsSync(infoPath); i++) { if (setup.exitCode !== null) throw new Error(`perf-ui-setup exited ${setup.exitCode}`); if (i > 3600) throw new Error("setup not ready after 60 min"); await sleep(1000); }
  const info = JSON.parse(await readFile(infoPath, "utf8"));
  client = new DaemonClient({ url: `ws://127.0.0.1:${info.port}/ws`, clientId: "perf-state-writes", clientType: "cli", reconnect: { enabled: false }, suppressSendErrors: true });
  await client.connect();
  const features = client.getLastServerInfoMessage?.()?.features ?? {};
  if (features.entityMetadata !== true) throw new Error("this Paseo has no entityMetadata: run with HARNESS_PASEO=system on Paseo 0.19+");
  const call = (method, input) => client.invokePluginRpc("follow-up", method, input);

  // Every workspace_update: whether it moved follow-up.state, and its size as received.
  const held = new Map(); let phase = "start";
  const updates = []; // { phase, t, workspaceId, bytes, state: "set" | "removed" | "other", label }
  client.subscribeRawMessages(m => {
    if (m?.type !== "workspace_update") return;
    const ws = m.payload?.workspace ?? m.payload?.descriptor ?? m.payload;
    const id = ws?.id ?? m.payload?.workspaceId; if (!id) return;
    const before = JSON.stringify(held.get(id) ?? null); const now = ws?.metadata?.[KEY] ?? null; const after = JSON.stringify(now);
    held.set(id, now);
    updates.push({ phase, t: Date.now(), workspaceId: id, bytes: Buffer.byteLength(JSON.stringify(m)), state: before === after ? "other" : now ? "set" : "removed", label: now?.label ?? null });
  });
  const first = await client.fetchWorkspaces({ subscribe: {}, page: { limit: 200 } });
  for (const w of first.entries ?? []) held.set(w.id, w.metadata?.[KEY] ?? null);
  log(`subscribed: ${first.entries?.length ?? 0} workspaces, ${[...held.values()].filter(Boolean).length} with a key`);

  // 1. start: the worker's first reconcile and its writes.
  await sleep(SETTLE_S * 1000);
  const keyed = () => [...held.values()].filter(Boolean).length;
  const afterStart = { keyed: keyed(), labels: Object.fromEntries([...new Set([...held.values()].filter(Boolean).map(v => v.label))].map(l => [l, [...held.values()].filter(v => v?.label === l).length])) };
  log("after start", afterStart);

  // 2. churn.
  phase = "churn";
  const mains = info.created.map(c => ({ workspaceId: c.workspaceId, agentId: c.agentId }));
  const blocked = new Map(); // workspaceId -> task id
  let flips = 0; let noise = 0; let seed = 7;
  const rand = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const churnStart = Date.now(); const end = churnStart + MINUTES * 60_000;
  let nextFlip = churnStart; let nextNoise = churnStart;
  while (Date.now() < end) {
    const now = Date.now();
    if (now >= nextFlip) {
      nextFlip += FLIP_S * 1000;
      const target = mains[rand(mains.length)];
      const id = blocked.get(target.workspaceId);
      try {
        if (id) { await call("follow.obligation", { agentId: target.agentId, id, title: "Synthetic: confirm the fixture deploy", status: "done", evidence: "Synthetic: confirmed." }); blocked.delete(target.workspaceId); }
        else { const r = await call("follow.obligation", { agentId: target.agentId, title: "Synthetic: confirm the fixture deploy", status: "blocked", need: "action", ask: "Confirm the fixture deploy finished.", new: true }); blocked.set(target.workspaceId, r.updatedObligationId); }
        flips++;
      } catch (error) { log("flip failed", String(error?.message ?? error)); }
    }
    if (now >= nextNoise) {
      nextNoise += NOISE_S * 1000;
      const target = mains[rand(mains.length)];
      await call("follow.obligation", { agentId: target.agentId, title: "Synthetic: keep the fixture notes current", status: "waiting", afterPrs: [], evidence: `Synthetic evidence ${noise}.` }).then(() => noise++, () => undefined);
    }
    await sleep(250);
  }
  await sleep(SETTLE_S * 1000);
  const churnMinutes = (Date.now() - churnStart) / 60_000;

  // 3. restart: a reload whose keys already match writes nothing.
  phase = "restart";
  const env = harnessEnv(info.root, { home: info.home });
  await exec("paseo", ["--home", info.home, "plugin", "reload", "follow-up"], { env, timeout: 120_000 }).catch(error => log("reload failed", String(error?.message ?? error)));
  await sleep(SETTLE_S * 2000);

  const stateUpdates = updates.filter(u => u.state !== "other");
  const by = p => stateUpdates.filter(u => u.phase === p);
  const sizes = stateUpdates.map(u => u.bytes).sort((a, b) => a - b);
  const q = f => sizes.length ? sizes[Math.min(sizes.length - 1, Math.floor(f * sizes.length))] : null;
  const result = {
    paseo: client.getLastServerInfoMessage?.()?.version ?? null, workspaces: N,
    start: { writes: by("start").length, ...afterStart },
    churn: { minutes: Math.round(churnMinutes * 10) / 10, flips, noiseChanges: noise, writes: by("churn").length, writesPerHour: Math.round(by("churn").length / churnMinutes * 60), set: by("churn").filter(u => u.state === "set").length, removed: by("churn").filter(u => u.state === "removed").length },
    restart: { writes: by("restart").length },
    bytesPerStateUpdate: { median: q(0.5), p95: q(0.95), max: sizes.at(-1) ?? null },
    otherWorkspaceUpdates: updates.filter(u => u.state === "other").length,
  };
  console.log(JSON.stringify(result, null, 2));
  if (OUT) await writeFile(OUT, JSON.stringify({ ...result, updates }, null, 2));
} finally {
  await client?.close().catch(() => {});
  await cleanup();
}
