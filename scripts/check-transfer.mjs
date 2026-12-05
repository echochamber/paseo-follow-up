// What a Transfer Move (or Copy) does to Follow-up's state, on two isolated daemons (both ends on the harness): the
// source workspace has a timed task, an untimed task, a linked item and a registered PR; Transfer moves it to the
// second host through its connected path (the same calls the app makes), and the check reads Follow-up's files on
// both hosts afterwards and prints what each host holds.
//   npx tsx scripts/check-transfer.mjs --transfer <paseo-transfer checkout> [--mode move|copy] [--pack <tgz>] [--expect carried|lost]
// --expect carried: the destination has the tasks (ids remapped), links and PR, and a Move marks the source's tasks moved.
// --expect lost: the old behaviour (the before run). Without --expect it only reports.
// --without-follow-up: Transfer alone on both hosts; the move or copy finishes as it always has, with no Follow-up line.
// No provider runs: the one Claude conversation is a written transcript Paseo imports, and nothing ever sends to it.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { openSync, existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { harness, spawnDaemon } from "./harness.mjs";
import { harnessEnv, harnessConfig } from "./harness-env.mjs";
await harness();
const exec = promisify(execFile);
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const transferDir = arg("--transfer") ? resolve(arg("--transfer")) : null;
if (!transferDir || !existsSync(join(transferDir, "client/connected-transfer.ts"))) throw new Error("--transfer <paseo-transfer checkout> is required");
const mode = arg("--mode", "move"), expect = arg("--expect", null), without = process.argv.includes("--without-follow-up");
const { createTransferClient } = await import(join(transferDir, "client/connected-transfer.ts"));
const root = await fs.mkdtemp(join(tmpdir(), "follow-transfer-"));
// Claude stays a real provider only so `paseo import` accepts the written transcript; nothing ever sends to it and the
// isolated homes have no login.
const REAL = ["claude"];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = async () => { const s = createServer(); await new Promise(r => s.listen(0, "127.0.0.1", r)); const p = s.address().port; await new Promise(r => s.close(r)); return p; };
const hosts = [];
const clients = [];
try {
  const pack = arg("--pack") ? resolve(arg("--pack")) : join(root, JSON.parse((await exec("npm", ["pack", "--json", "--pack-destination", root], { timeout: 120000 })).stdout)[0].filename);
  const plugin = join(root, "follow-up"); await fs.mkdir(plugin);
  await exec("tar", ["-xzf", pack, "--strip-components=1", "-C", plugin]);
  for (const name of ["source", "target"]) {
    const dir = join(root, name), home = join(dir, "home"); await fs.mkdir(home, { recursive: true });
    const port = await freePort(), url = `ws://127.0.0.1:${port}/ws`;
    // Claude stays a real provider so `paseo import` accepts the written transcript; the isolated home has no login.
    await fs.writeFile(join(home, "config.json"), JSON.stringify(harnessConfig({ port, real: REAL })));
    const env = harnessEnv(dir, { home, real: REAL, set: { PASEO_DAEMON_URL: url, PASEO_RELAY_ENABLED: "false" } });
    const cli = async (...args) => JSON.parse((await exec("paseo", ["--home", home, "--json", ...args], { env, timeout: 180000, maxBuffer: 8 << 20 })).stdout);
    const daemon = spawnDaemon(["daemon", "run", "--home", home], { env, stdio: ["ignore", openSync(join(dir, "daemon.log"), "a"), openSync(join(dir, "daemon.log"), "a")] });
    hosts.push({ name, dir, home, env, cli, daemon, url });
    for (let i = 0; ; i++) { try { await cli("workspace", "ls"); break; } catch { assert.equal(daemon.exitCode, null, `${name} daemon exited`); if (i > 120) throw new Error(`${name} daemon did not start`); await sleep(250); } }
    await cli("plugin", "install", transferDir);
    if (!without) await cli("plugin", "install", plugin);
    const client = new DaemonClient({ url, clientId: `follow-transfer-${name}`, clientType: "cli", reconnect: { enabled: false }, suppressSendErrors: true });
    await client.connect(); clients.push(client);
    hosts.at(-1).client = client;
    hosts.at(-1).serverId = (await fs.readFile(join(home, "server-id"), "utf8")).trim();
  }
  const [source, target] = hosts;
  const rpc = (host, plugin, method, input) => host.client.invokePluginRpc(plugin, method, input);
  const follow = async (host, method, input) => { for (let i = 0; ; i++) { try { return await rpc(host, "follow-up", method, input); } catch (error) { if (i > 120) throw error; await sleep(500); } } };

  // The source workspace: a git repo with one commit and one Claude conversation (a written transcript).
  const repo = join(source.dir, "acme-app");
  await fs.mkdir(repo);
  for (const args of [["init", "-q", "-b", "main"], ["config", "user.name", "Acme Dev"], ["config", "user.email", "dev@example.com"]]) await exec("git", ["-C", repo, ...args]);
  await fs.writeFile(join(repo, "README.md"), "acme app\n");
  await exec("git", ["-C", repo, "add", "."]); await exec("git", ["-C", repo, "commit", "-qm", "first"]);
  const workspace = await source.cli("workspace", "create", "--isolation", "local", "--path", repo, "--title", "Acme checkout flow");
  const sessionId = randomUUID();
  const projectDir = join(source.env.CLAUDE_CONFIG_DIR, "projects", repo.replace(/[^a-zA-Z0-9]/g, "-"));
  await fs.mkdir(projectDir, { recursive: true });
  const at = new Date(Date.now() - 60_000).toISOString(), userId = randomUUID();
  const line = (o) => JSON.stringify({ parentUuid: null, isSidechain: false, userType: "external", cwd: repo, sessionId, version: "2.1.0", gitBranch: "main", timestamp: at, ...o });
  await fs.writeFile(join(projectDir, `${sessionId}.jsonl`), [
    line({ type: "user", uuid: userId, message: { role: "user", content: "Add the checkout retry banner." } }),
    line({ type: "assistant", uuid: randomUUID(), parentUuid: userId, message: { id: "msg_fixture", type: "message", role: "assistant", model: "claude-fixture", content: [{ type: "text", text: "Added the banner." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } } }),
  ].join("\n") + "\n");
  const imported = await source.cli("import", sessionId, "--provider", "claude", "--cwd", repo);
  const agentId = imported.agentId; assert.ok(agentId, `import returned an agent: ${JSON.stringify(imported)}`);
  for (let i = 0; i < 60; i++) { const a = (await source.cli("ls", "-a")).find(x => x.id === agentId); if (a && !["running", "initializing"].includes(a.status)) break; await sleep(500); }

  const readState = async host => {
    const dir = join(host.home, "plugin-data", "follow-up");
    const json = async f => JSON.parse(await fs.readFile(join(dir, f), "utf8").catch(() => "null"));
    return { state: await json("state.json"), linked: await json("linked.json") };
  };
  const describe = (files, workspaceId) => {
    const w = files.state?.workspaces?.find(x => x.id === workspaceId);
    const links = files.linked?.workspaces?.[workspaceId]?.items ?? files.linked?.byWorkspace?.[workspaceId]?.items ?? null;
    return w ? { tracked: w.enable_tracking, archived: w.archived, mainAgentId: w.mainAgentId, tasks: w.obligations.map(o => ({ id: o.id, title: o.title, status: o.status, trigger: o.trigger ?? null, movedTo: o.movedTo ?? null })), prs: w.prs.map(p => `${p.repo}#${p.number}`), links: (links ?? []).map(l => l.key ?? l.ref ?? l.url) } : { tracked: false, tasks: [], prs: [], links: (links ?? []).map(l => l.key ?? l.ref ?? l.url) };
  };
  // Follow-up's state for it: tracked, two tasks (one timed), a linked item and a PR.
  let timed = null, before = null;
  if (!without) {
    await follow(source, "follow.enroll", { workspaceId: workspace.workspaceId, agentId, goal: "Ship the checkout retry banner" });
    timed = await follow(source, "follow.obligation", { agentId, title: "Check the retry banner's error rate", status: "pending", enable_follow_up: true, trigger: { event: "at", inMinutes: 1 } });
    await follow(source, "follow.obligation", { agentId, title: "Tell support the banner shipped", status: "pending" });
    await follow(source, "follow.link-item", { agentId, ref: "https://example.com/acme/checkout/issues/123", title: "Checkout retry banner", why: "the issue this ships" });
    await follow(source, "follow.register-pr", { agentId, repo: "acme/app", number: 12, stack: "checkout-retry" });
    await sleep(1500);
    before = describe(await readState(source), workspace.workspaceId);
    console.log(`source before: ${JSON.stringify(before)}`);
    assert.equal(before.tasks.length, 2, "seeded two tasks");
    assert.equal(before.links.length, 1, "seeded one linked item");
  }

  // The transfer, through Transfer's connected client (what the app runs), against both daemons.
  const connected = createTransferClient(id => {
    const host = hosts.find(h => h.serverId === id); if (!host) throw new Error("unexpected host");
    return async (contract, input) => contract.output.parse(await host.client.invokePluginRpc("transfer", contract.name, input));
  });
  const plan = await connected.preview({ sourceId: source.serverId, targetId: target.serverId, workspaceId: workspace.workspaceId, destination: join(target.dir, "acme-app"), mode, sourceLabel: "laptop", targetLabel: "dev-box" });
  console.log(`preview: ${JSON.stringify({ ...plan, connected: undefined })}`);
  const { runId } = connected.start(plan);
  while (connected.status(runId).state === "running") await sleep(500);
  const run = connected.status(runId);
  assert.equal(run.state, "done", run.message);
  console.log(`transfer: ${run.message} ${JSON.stringify(run.result)}`);
  const destWorkspace = run.result.workspaceId;
  if (without) {
    assert.equal(run.message, `Workspace ${mode === "move" ? "moved" : "copied"} and verified.`);
    assert.equal(run.result.followUp, undefined, "no Follow-up line");
    assert.equal(run.result.sourceArchived, mode === "move");
    console.log(`PASS (without Follow-up): the ${mode} ran as it always has.`);
  } else {
    // Past the timed task's time and one engine pass, so a Not-sent mark (or not) has landed on the source.
    const due = Date.parse(timed.obligations.find(o => o.id === timed.updatedObligationId).trigger.at);
    while (Date.now() < due + 20_000) await sleep(1000);
    await follow(source, "follow.refresh", {}).catch(() => {});
    await sleep(5000);
    const after = { source: describe(await readState(source), workspace.workspaceId), target: describe(await readState(target), destWorkspace) };
    console.log(`source after: ${JSON.stringify(after.source)}`);
    console.log(`target after: ${JSON.stringify(after.target)}`);
    console.log(`agents: source ${agentId} -> target ${JSON.stringify(run.result.agents)}`);

    if (expect === "lost") {
      assert.equal(after.target.tasks.length, 0, "before the fix the destination starts with no tasks");
      console.log("PASS (before): the destination has none of the source's Follow-up state.");
    } else if (expect === "carried") {
      const want = mode === "move" ? 2 : 0;
      assert.equal(after.target.tasks.length, want, `${mode} carries ${want} tasks`);
      if (mode === "move") {
        assert.equal(after.target.mainAgentId, run.result.agents[0], "the main agent is remapped to the imported agent");
        assert.ok(after.target.tasks.some(t => t.trigger?.event === "at"), "the timed task keeps its time");
        assert.ok(after.source.tasks.every(t => t.movedTo?.host === "dev-box"), `every source task says where it moved: ${JSON.stringify(after.source.tasks)}`);
        assert.match(run.result.followUp?.text ?? "", /^Follow-up brought 2 tasks \(1 timed\), 1 linked item and 1 PR\.$/);
        assert.ok(after.source.tasks.every(t => !t.trigger?.notSent), "no source task reads Not sent");
      }
      assert.deepEqual(after.target.prs, mode === "move" ? ["acme/app#12"] : [], "a move brings the PR; a copy leaves it with the source");
      if (mode === "copy") assert.equal(run.result.followUp?.text, "Follow-up brought 1 linked item.");
      assert.deepEqual(after.target.links, before.links, "the linked items follow the workspace");
      console.log(`PASS (after): the ${mode} carried Follow-up's state.`);
    }
  }
} finally {
  for (const c of clients) await c.close().catch(() => {});
  for (const h of hosts) if (h.daemon.exitCode === null) { h.daemon.kill("SIGTERM"); await sleep(1500); if (h.daemon.exitCode === null) h.daemon.kill("SIGKILL"); }
  if (!process.argv.includes("--keep")) await fs.rm(root, { recursive: true, force: true }); else console.log(`kept ${root}`);
}
