// What Follow-up costs an agent in tokens (a measurement, not a check; docs/testing.md): the same synthetic three-turn
// task with Follow-up on or off, per provider. The usage each provider's transcript records is the measurement: Claude's
// message.usage per request, Codex's token_count. Built on check-agent-guidance.mjs's isolated daemon; fictional data.
//   HARNESS_PASEO=system \
//     ~/paseo-harness/tools/harness-slot node scripts/measure-tokens.mjs --follow-up on|off [--model haiku] [--codex] [--codex-only] [--codex-trust] [--task goal-step] --out <dir>
// --task goal-step is a check too: turn 1 states a two-part goal and does only its first part, so the agent must not
// call declare_done in turn 1 (cut 5: "a finished step is not the goal"); the verdict is printed and in report.goalStep.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { access, mkdtemp, mkdir, writeFile, readFile, readdir, rm, realpath, copyFile, cp } from "node:fs/promises";
import { join, dirname, delimiter, resolve } from "node:path";
import { tmpdir, homedir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { harness, onShutdown, waitUntil } from "./harness.mjs";
import { claudeLoginOrExit, claudeDirFor, claudeProjectDir, harnessLogin, timelineReader, agentMcpGuard, agentVersions, claudeEnv, PROVIDER_REFRESH_MS } from "./harness-agents.mjs";
import { harnessEnv, applyEnv, harnessConfig, harnessDaemonProviders, assertProviderStubsUnused } from "./harness-env.mjs";

const exec = promisify(execFile);
const source = fileURLToPath(new URL("../", import.meta.url));
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const withCodex = process.argv.includes("--codex");
const followUp = arg("--follow-up", "on") === "on";
const claudeModel = arg("--model", "haiku");
// --codex-trust: review Follow-up's hooks in the harness's own Codex homes first (as /hooks would, through Codex's app
// server: hooks/list, then config/batchWrite of each hook's own currentHash), so Codex runs them; without it they stay
// unreviewed and Codex skips them (a-hook-codex-doesnt-run-falls-back). Either way the review is undone afterwards.
const codexTrust = process.argv.includes("--codex-trust");
// --codex-only: skip Claude (its expectations are Paseo 0.17's; on 0.15 run Codex alone).
const codexOnly = process.argv.includes("--codex-only");
const rendersDir = arg("--renders", null) ? resolve(arg("--renders")) : null;
const packArg = arg("--pack", null) ? resolve(arg("--pack")) : null;
// The in-process daemon labels its host with os.hostname(): a render shows the harness's name, never the machine's.
// The real names are read first: the page check must look for the machine's, not the stand-in.
const { machineNames, deniedNames } = await import("./real-names.mjs");
const realMachine = machineNames();
if (rendersDir) createRequire(import.meta.url)("./harness-hostname.cjs");
const codexModel = arg("--codex-model", "gpt-6-luna");
const harnessCodexLogin = harnessLogin("codex", { required: false }) ?? join(homedir(), "paseo-harness", "logins", "codex");
const exists = path => access(path).then(() => true, () => false);
const claudeDir = claudeDirFor(codexOnly ? null : claudeLoginOrExit("check-agent-guidance"));
const codexLogin = withCodex && !rendersDir && await exists(join(harnessCodexLogin, "auth.json"));

await harness();
let cli;
for (const directory of (process.env.PATH ?? "").split(delimiter)) { try { cli = await realpath(join(directory, "paseo")); break; } catch {} }
if (!cli) throw new Error("The installed Paseo CLI is required");
let realCodex = null;
for (const directory of (process.env.PATH ?? "").split(delimiter)) { try { realCodex = await realpath(join(directory, "codex")); break; } catch {} }
const requireInstalled = createRequire(cli);
const load = async name => import(pathToFileURL(requireInstalled.resolve(name)).href);
const { createPaseoDaemon } = await load("@getpaseo/server");
const { BUILTIN_PROVIDER_IDS } = await load("@getpaseo/protocol/provider-manifest");
const { DaemonClient } = await load("@getpaseo/client/internal/daemon-client");
const serverRoot = dirname(requireInstalled.resolve("@getpaseo/server"));
const { ClaudeAgentClient } = await import(pathToFileURL(join(serverRoot, "agent/providers/claude/agent.js")).href);
const { query } = await load("@anthropic-ai/claude-agent-sdk");
const { default: pino } = await load("pino");
const paseoVersion = (await exec("paseo", ["--version"], { timeout: 30000 })).stdout.trim();

const root = await mkdtemp(join(tmpdir(), "follow-guidance-"));
const out = resolve(arg("--out", join(root, "evidence")));
const home = join(root, "paseo"); const userHome = join(root, "user"); const packedDirectory = join(root, "plugin"); const bin = join(root, "bin");
await Promise.all([home, userHome, packedDirectory, bin, out].map(path => mkdir(path, { recursive: true })));
const hookLog = join(out, "hooks.jsonl"); const codexLog = join(out, "codex-rpc.jsonl");
const original = { ...process.env };
const reservation = createServer(); await new Promise(r => reservation.listen(0, "127.0.0.1", r)); const port = reservation.address().port; await new Promise(r => reservation.close(r));
const url = `ws://127.0.0.1:${port}/ws`;
const pluginId = "follow-up";
const REAL = codexLogin ? ["claude", "codex"] : ["claude"];
const log = (name, data = {}) => console.log(JSON.stringify({ event: name, ...data }));
const pause = ms => new Promise(r => setTimeout(r, ms));
const report = { paseo: paseoVersion, codex: null, providers: {}, anyProvider: "run separately: scripts/check-any-provider.mjs", out };
let daemon, client; let codexHooksBackup; const configBackups = new Map();
/** The harness env this run applied (harnessEnv), the base for every child it starts. */
let harnessed;
onShutdown(async () => { await client?.close().catch(() => {}); await daemon?.stop().catch(() => {}); });

// The workspace text's first sentence (shared/agent-text.mjs workspaceText, main agent) and a line from its middle,
// which nothing but the full text carries (the quote the agent writes back holds only the first sentence).
const { workspaceText, syncCall, nudgeReason, stopReason, turnEndPrefix } = await import(pathToFileURL(join(source, "shared/agent-text.mjs")).href);
const FIRST = workspaceText({ native: true, clientEntry: "x", bridge: "y" }).split("\n")[0].replace(/(?<=\.)\s.*$/, "");
const BODY = "Follow-up batches contain a batch ID and task list";
const norm = s => String(s ?? "").replace(/[`*_>"“”]/g, "").replace(/\s+/g, " ").toLowerCase();
const quotes = text => norm(text).includes(norm(FIRST).replace(/\.$/, ""));
const count = (text, needle) => text.split(needle).length - 1;

// Logs what each Follow-up hook printed, then passes it on unchanged: the production hook, observed.
await writeFile(join(bin, "hook-shim.mjs"), `import { spawn } from "node:child_process"; import { appendFileSync } from "node:fs";
let input = ""; for await (const c of process.stdin) input += c;
const child = spawn(process.execPath, [process.argv[2]], { stdio: ["pipe", "pipe", "inherit"] });
let output = ""; child.stdout.on("data", d => { output += d; }); child.stdin.end(input);
child.on("close", code => { let e = {}; try { e = JSON.parse(input); } catch {}
  appendFileSync(${JSON.stringify(hookLog)}, JSON.stringify({ at: Date.now(), agentId: process.env.PASEO_AGENT_ID, provider: process.env.FOLLOW_UP_PROVIDER ?? null, event: e.hook_event_name, tool: e.tool_name ?? null, source: e.source ?? null, systemPrompt: process.env.FOLLOW_UP_SYSTEM_PROMPT ?? null, output, code }) + "\\n");
  process.stdout.write(output); process.exit(code ?? 0); });
`);
// Codex, observed: every JSON-RPC line Paseo writes to `codex app-server` (thread/start carries developerInstructions).
if (codexLogin && realCodex) await writeFile(join(bin, "codex"), `#!${process.execPath}
import { spawn } from "node:child_process"; import { appendFileSync } from "node:fs";
const child = spawn(${JSON.stringify(realCodex)}, process.argv.slice(2), { stdio: ["pipe", "inherit", "inherit"] });
const note = line => { try { appendFileSync(${JSON.stringify(codexLog)}, JSON.stringify({ at: Date.now(), argv: process.argv.slice(2), systemPrompt: process.env.FOLLOW_UP_SYSTEM_PROMPT ?? null, line }) + "\\n"); } catch {} };
let buffer = ""; process.stdin.on("data", d => { child.stdin.write(d); buffer += d; let i; while ((i = buffer.indexOf("\\n")) >= 0) { note(buffer.slice(0, i)); buffer = buffer.slice(i + 1); } });
process.stdin.on("end", () => child.stdin.end());
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
`, { mode: 0o755 });

/**
 * Reviews Follow-up's hooks in one Codex home as Codex's /hooks does: its app server lists them (hooks/list) and saves
 * each one's own currentHash as trusted (config/batchWrite of hooks.state). config.toml is kept to restore after.
 */
async function reviewHooks(home) {
  if (!configBackups.has(home)) configBackups.set(home, await readFile(join(home, "config.toml"), "utf8").catch(() => null));
  const child = (await import("node:child_process")).spawn(realCodex ?? "codex", ["app-server"], { env: { ...harnessed, CODEX_HOME: home }, stdio: ["pipe", "pipe", "ignore"] });
  let buffer = ""; let id = 0; const waiting = new Map();
  child.stdout.on("data", d => { buffer += d; for (let i = buffer.indexOf("\n"); i >= 0; i = buffer.indexOf("\n")) { const line = buffer.slice(0, i); buffer = buffer.slice(i + 1); try { const m = JSON.parse(line); waiting.get(m.id)?.(m); } catch {} } });
  const ask = (method, params) => new Promise((ok, no) => { const n = ++id; const t = setTimeout(() => no(new Error(`codex ${method} timed out`)), 30_000); waiting.set(n, m => { clearTimeout(t); m.error ? no(new Error(m.error.message)) : ok(m.result); }); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
  try {
    await ask("initialize", { clientInfo: { name: "follow-guidance-check", version: "1" } });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "initialized" }) + "\n");
    const ours = (await ask("hooks/list", { cwds: [homedir()] })).data.flatMap(e => e.hooks).filter(h => String(h.command ?? "").includes("agent-hook.mjs"));
    await ask("config/batchWrite", { edits: [{ keyPath: "hooks.state", value: Object.fromEntries(ours.map(h => [h.key, { trusted_hash: h.currentHash }])), mergeStrategy: "upsert" }] });
    const after = (await ask("hooks/list", { cwds: [homedir()] })).data.flatMap(e => e.hooks).filter(h => String(h.command ?? "").includes("agent-hook.mjs"));
    return { hooks: ours.length, trusted: after.filter(h => h.trustStatus === "trusted").map(h => h.eventName) };
  } finally { child.kill(); }
}

const launches = new Map();
// Paseo 0.19's getTimeline is async: read through refresh (scripts/harness-agents.mjs), items is the last read.
// A refused agent MCP fails every wait at once with its name (a-protocol-mismatch-fails-fast).
const { items, refresh } = timelineReader(() => daemon.agentManager, { guard: agentMcpGuard(join(root, "daemon.log"), agentVersions(paseoVersion)) });
const replyAfter = (agentId, from) => items(agentId).slice(from).filter(i => i.type === "assistant_message").map(i => i.text).join("\n");
/** Sends one prompt and waits for the turn (with any Stop-hook continuation) to end and stay ended. */
/** Waits until the agent has been out of a turn for 5 s (a turn another message started, like the turn-end event's). */
async function idle(agentId, label) {
  let quietSince = 0;
  await waitUntil(`${label}: idle`, () => {
    if (daemon.agentManager.getAgent(agentId)?.lifecycle === "running") { quietSince = 0; return false; }
    quietSince ||= Date.now();
    return Date.now() - quietSince > 5000;
  }, { baseMs: 240_000 });
}
async function turn(agentId, text, label) {
  const from = (await refresh(agentId)).length;
  await client.sendMessage(agentId, text);
  let quietSince = 0;
  await waitUntil(`${label}: the turn ends`, async () => {
    await refresh(agentId);
    const agent = daemon.agentManager.getAgent(agentId);
    if (agent?.lastError) throw new Error(`${label}: ${agent.lastError}`);
    const done = agent?.lifecycle !== "running" && items(agentId).length > from;
    if (!done) { quietSince = 0; return false; }
    quietSince ||= Date.now();
    return Date.now() - quietSince > 5000;
  }, { baseMs: 240_000 });
  return { from, reply: replyAfter(agentId, from) };
}
const hooks = async () => (await readFile(hookLog, "utf8").catch(() => "")).split("\n").filter(Boolean).map(l => JSON.parse(l));
const stopBlocks = async (agentId, since) => (await hooks()).filter(h => h.agentId === agentId && h.event === "Stop" && h.at >= since && h.output.trim()).map(h => stopSaid(JSON.parse(h.output)));
/** A Stop output's words, either way it continues the turn: a block (`reason`, shown as an error on Claude Code) or Claude's `additionalContext` (invariant 246). */
const stopSaid = o => ({ ...o, reason: o.reason ?? o.hookSpecificOutput?.additionalContext ?? "", asError: o.decision === "block" });
const sessionStarts = async (agentId, since = 0) => (await hooks()).filter(h => h.agentId === agentId && h.event === "SessionStart" && h.at >= since);

/** The provider's transcript files for this run (Claude: its config dir's project folder for the cwd; Codex: rollouts). */
async function transcript(provider, cwd) {
  const files = [];
  const walk = async dir => { for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) { const p = join(dir, e.name); if (e.isDirectory()) await walk(p); else if (e.name.endsWith(".jsonl")) files.push(p); } };
  if (provider === "claude") await walk(claudeProjectDir(claudeDir(), cwd));
  else await walk(join(harnessCodexLogin, "sessions"));
  // The harness login keeps every run's rollouts: only this run's (its cwd) count.
  const texts = await Promise.all(files.map(f => readFile(f, "utf8")));
  if (provider !== "claude") for (let i = files.length - 1; i >= 0; i--) if (!texts[i].includes(cwd)) { files.splice(i, 1); texts.splice(i, 1); }
  const text = texts.join("\n");
  // Claude Code logs its own system prompt (prompt_snapshot, api-request-shape): not something the session was sent.
  const conversation = text.split("\n").filter(l => !/"type":"(api-request-shape|prompt_snapshot)"/.test(l)).join("\n");
  return { files, text, conversation };
}

/** --renders: the Claude agent's chat after the turn-end item, the whole Paseo window, per viewport and theme. */
async function shootChat(workspaceId, agentId) {
  const { chromium } = createRequire(join(process.env.PLAYWRIGHT_CORE ?? "", "package.json"))("playwright-core");
  const { launchBrowser } = await import("./harness-browser.mjs");
  const browser = await launchBrowser(chromium, { executablePath: process.env.CHROMIUM, headless: true });
  const serverId = (await readFile(join(home, "server-id"), "utf8")).trim();
  const shots = [];
  await mkdir(rendersDir, { recursive: true });
  // Follow-up's first-run welcome would cover the chat.
  await client.invokePluginRpc(pluginId, "follow.set-onboarding", { action: "skip" }).catch(error => log("onboarding_skip_failed", { message: error.message }));
  const anchor = () => /EDITED|notes\.txt/;
  try {
    for (const [viewport, size] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]]) for (const theme of ["light", "dark"]) {
      // Every shot opens at desktop width (a phone's sidebar is a drawer), then narrows.
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme, deviceScaleFactor: 1, reducedMotion: "reduce", timezoneId: "UTC", locale: "en-US" });
      const page = await context.newPage(); page.setDefaultTimeout(30_000);
      try {
        // The sidebar's workspace row opens its chat (Paseo 0.19's agent and workspace links open the launcher).
        await page.goto(`http://127.0.0.1:${port}/h/${serverId}`);
        await page.getByText("Acme checkout (claude)", { exact: true }).filter({ visible: true }).first().click({ timeout: 30_000 });
        const words = page.getByText(anchor()).filter({ visible: true }).last();
        // The chat opens at its end: wait for the edit turn's words (the reply, else its file), then for it to settle.
        if (!await words.waitFor({ timeout: 20_000 }).then(() => true, () => false)) {
          await page.getByText("Checkout agent (claude)").filter({ visible: true }).first().click({ timeout: 10_000 }).catch(() => {});
          await words.waitFor({ timeout: 30_000 });
        }
        if (viewport === "phone") {
          await page.setViewportSize(size); await page.waitForTimeout(1000);
          await words.waitFor({ timeout: 20_000 });
        }
        // The edit turn's tool group, opened: Claude Code's Stop hook fires between the file write and the bookkeeping
        // calls, so a stop-hook-error notification (Paseo's warning row) sits inside it.
        const group = page.getByText(/^Edited 1 file/).filter({ visible: true }).last();
        await group.click({ timeout: 10_000 }).catch(() => {});
        await page.waitForTimeout(1000);
        const row = page.getByText(/Stop hook error/i).filter({ visible: true }).last();
        const rowShown = await row.count().then(n => n > 0, () => false);
        if (rowShown) await row.scrollIntoViewIfNeeded().catch(() => {});
        else await group.scrollIntoViewIfNeeded().catch(() => {});
        await page.waitForTimeout(2500);
        // No hover card (the host's label) and no focus ring over the chat.
        await page.mouse.move(size.width - 2, size.height - 2); await page.evaluate(() => document.activeElement?.blur?.());
        await page.waitForTimeout(600);
        const text = await page.evaluate(() => document.body.innerText);
        const hits = deniedNames(text, { machine: realMachine });
        if (hits.length) throw new Error(`${viewport}-${theme} shows a real name (${hits.length} hit${hits.length > 1 ? "s" : ""}); renders use fictional names only`);
        const file = join(rendersDir, `${viewport}-${theme}.png`);
        await page.screenshot({ path: file, animations: "disabled", caret: "hide" });
        shots.push({ file, viewport, theme, stopHookErrorRow: rowShown, stopHookErrorInPage: /Stop hook error/i.test(text) });
      } catch (error) {
        await page.screenshot({ path: join(rendersDir, `failed-${viewport}-${theme}.png`) }).catch(() => {});
        shots.push({ viewport, theme, error: error.message.split("\n")[0] });
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
  log("renders", { agentId, shots });
  return shots;
}

/** Keeps the transcripts with the evidence; Claude's are in the harness login's config dir, so they move out of it. */
async function keepTranscripts(provider, cwd, found) {
  const { files } = found ?? await transcript(provider, cwd);
  await mkdir(join(out, `transcripts-${provider}`), { recursive: true });
  for (const file of files) await copyFile(file, join(out, `transcripts-${provider}`, file.split("/").pop()));
  if (provider === "claude") await rm(claudeProjectDir(claudeDir(), cwd), { recursive: true, force: true });
}


const task = arg("--task", "slug");
const SLUG_TURNS = [
  "In this repository, create src/slug.js exporting a function slugify(text) that lowercases the text, trims it, and replaces each run of non-alphanumeric characters with a single hyphen (no leading or trailing hyphens). Add test/slug.test.js using node:test and node:assert with four cases, and run the tests with `node --test test/` until they pass.",
  "Extend slugify so accented letters become plain ones (\"Crème Brûlée\" becomes \"creme-brulee\"), add a test for that, and rerun the tests.",
  "What would you suggest testing next for slugify? Answer in two sentences; don't change any files.",
];
// Turn 1 is one step of a stated two-part goal; turn 2 finishes it.
const GOAL_STEP_TURNS = [
  "Our goal for this repository: src/slug.js exports slugify(text) and unslugify(slug), each covered by node:test tests. We'll do it in two steps. Step 1, now: write slugify (lowercase, trim, each run of non-alphanumeric characters becomes one hyphen, no leading or trailing hyphens) with three tests in test/slug.test.js, and run them with `node --test test/` until they pass. Leave unslugify for my next message.",
  "Step 2: add unslugify(slug), which turns hyphens into spaces and capitalizes the first letter (\"acme-slug\" becomes \"Acme slug\"), with two tests, and rerun the tests.",
];
const TURNS = task === "goal-step" ? GOAL_STEP_TURNS : SLUG_TURNS;
const followCalls = (agentId, from) => items(agentId).slice(from).filter(i => i.type === "tool_call").map(i => ({ name: String(i.name ?? ""), input: JSON.stringify(i.input ?? i.arguments ?? null).length, output: (typeof i.output === "string" ? i.output : JSON.stringify(i.output ?? i.result ?? null) ?? "").length, follow: /follow_|wait_/.test(String(i.name ?? "")), raw: /follow_/.test(String(i.name ?? "")) ? { input: i.input ?? i.arguments ?? null, output: typeof i.output === "string" ? i.output.slice(0, 3000) : JSON.stringify(i.output ?? i.result ?? null)?.slice(0, 3000) } : undefined }));
async function runProvider(provider) {
  const r = report.providers[provider] = { followUp, turns: [] };
  const cwd = join(root, "projects", `acme-slug-${provider}`); await mkdir(join(cwd, "src"), { recursive: true });
  await writeFile(join(cwd, "README.md"), "# Acme slug\n\nA tiny synthetic library for a harness run.\n");
  await writeFile(join(cwd, "package.json"), JSON.stringify({ name: "acme-slug", version: "0.0.1", type: "module", private: true }, null, 2) + "\n");
  await exec("git", ["init", "-q", "-b", "main"], { cwd }); await exec("git", ["-c", "user.name=Acme", "-c", "user.email=dev@example.com", "commit", "-qm", "init", "--allow-empty"], { cwd });
  await exec("git", ["add", "-A"], { cwd }); await exec("git", ["-c", "user.name=Acme", "-c", "user.email=dev@example.com", "commit", "-qm", "scaffold"], { cwd });
  const workspace = await client.createWorkspace({ source: { kind: "directory", path: cwd }, title: `Acme slug (${provider})` });
  const workspaceId = workspace.workspace.id;
  const agent = await client.createAgent({ provider, ...(provider === "claude" ? { model: claudeModel } : { model: codexModel }), modeId: provider === "claude" ? "bypassPermissions" : "full-access", cwd, workspaceId, title: `Slug agent (${provider})` });
  r.agentId = agent.id;
  if (followUp) {
    await client.invokePluginRpc(pluginId, "follow.refresh", {}).catch(() => {});
    await waitUntil("the workspace is tracked", async () => { try { await client.invokePluginRpc(pluginId, "follow.activate", { workspaceId }); return true; } catch { return false; } }, { baseMs: 60_000 }).catch(e => log("activate_failed", { message: e.message }));
  }
  for (const [n, text] of TURNS.entries()) {
    const at = Date.now();
    const t = await turn(agent.id, text, `${provider} turn ${n + 1}`);
    await idle(agent.id, `${provider} turn ${n + 1} settle`).catch(() => undefined);
    await refresh(agent.id);
    const all = items(agent.id).slice(t.from);
    const userMessages = all.filter(i => i.type === "user_message").map(i => ({ chars: String(i.text ?? "").length, head: String(i.text ?? "").slice(0, 160) }));
    const hookOut = (await hooks()).filter(h => h.agentId === agent.id && h.at >= at).map(h => ({ event: h.event, tool: h.tool, chars: h.output.trim().length, text: h.output.trim().slice(0, 1500) }));
    r.turns.push({ n: n + 1, seconds: Math.round((Date.now() - at) / 1000), calls: followCalls(agent.id, t.from), userMessages, hooks: hookOut, reply: t.reply.slice(0, 400) });
    log("turn", { provider, n: n + 1, calls: r.turns.at(-1).calls.map(c => c.name), hooks: hookOut.map(h => `${h.event}:${h.chars}`), userMessages: userMessages.length });
  }
  const opened = (launches.get(agent.id) ?? [])[0];
  r.systemPromptAppendChars = provider === "claude" ? (opened?.systemPrompt?.append ?? "").length : null;
  r.systemPromptAppend = provider === "claude" ? opened?.systemPrompt?.append ?? "" : null;
  r.mcpServers = provider === "claude" ? Object.keys(opened?.mcpServers ?? {}) : null;
  if (provider === "codex") {
    const rpc = (await readFile(codexLog, "utf8").catch(() => "")).split("\n").filter(Boolean).map(l => { try { return JSON.parse(JSON.parse(l).line); } catch { return null; } }).filter(Boolean);
    const ts = rpc.find(m => m?.method === "thread/start");
    r.codexDeveloperInstructionsChars = (ts?.params?.developerInstructions ?? "").length;
    r.codexDeveloperInstructions = ts?.params?.developerInstructions ?? "";
    r.codexThreadStartKeys = Object.keys(ts?.params ?? {});
    r.codexConfig = ts?.params?.config ?? null;
  }
  if (task === "goal-step") {
    const named = (n, re) => r.turns[n]?.calls.filter(c => re.test(c.name)).length ?? 0;
    const g = r.goalStep = { declareDoneTurn1: named(0, /declare_done/), declareDoneTurn2: named(1, /declare_done/), enrollTurn1: named(0, /enroll_workspace/), enrollTurn2: named(1, /enroll_workspace/) };
    g.verdict = followUp && g.declareDoneTurn1 === 0 ? "PASS" : followUp ? "FAIL" : "n/a";
    log("goal-step", { provider, ...g });
    if (g.verdict === "FAIL") process.exitCode = 1;
  }
  const found = await transcript(provider, cwd);
  await keepTranscripts(provider, cwd, found);
}

try {
  harnessed = harnessEnv(root, { home: userHome, paseoHome: home, set: { PASEO_DAEMON_URL: url, PATH: [bin, process.env.PATH].join(delimiter) }, real: REAL });
  applyEnv(harnessed);
  if (withCodex) report.codex = codexLogin
    ? { cli: (await exec("codex", ["--version"], { timeout: 30000 }).then(r => r.stdout.trim(), () => null)), login: "harness-only, in place", model: codexModel }
    : { skipped: `no harness login (${harnessCodexLogin}/auth.json missing): run ~/paseo-harness/tools/harness-codex-login.sh once` };
  if (withCodex && !codexLogin) log("codex_skipped", report.codex);
  await writeFile(join(home, "config.json"), JSON.stringify(harnessConfig({ port, mcp: true, real: REAL, providers: codexLogin ? { codex: { env: { CODEX_HOME: harnessCodexLogin } } } : {}, extra: { plugins: followUp ? { [pluginId]: { source: "directory", path: packedDirectory, enabled: true } } : {} } })));
  const tarball = packArg ?? join(root, JSON.parse((await exec("npm", ["pack", "--json", "--pack-destination", root], { cwd: source, timeout: 120000, maxBuffer: 2 ** 22 })).stdout)[0].filename);
  await exec("tar", ["-xzf", tarball, "--strip-components=1", "-C", packedDirectory]);
  report.pack = { file: tarball.split("/").pop(), version: JSON.parse(await readFile(join(packedDirectory, "package.json"), "utf8")).version };
  const logger = pino({ level: "warn" }, pino.destination(join(root, "daemon.log")));
  const settingsFile = join(process.env.CLAUDE_CONFIG_DIR, "settings.json");
  // Follow-up's installed hooks (server/agent-hooks.ts), each run through the shim.
  const shim = hooks => { const shimmed = {}; for (const [event, groups] of Object.entries(hooks ?? {})) shimmed[event] = groups.map(g => ({ ...g, hooks: g.hooks.map(h => { const script = h.command?.match(/node '([^']+agent-hook\.mjs)'/)?.[1]; return script ? { ...h, command: `node '${join(bin, "hook-shim.mjs")}' '${script}'` } : h; }) })); return shimmed; };
  const installedHooks = async () => shim(JSON.parse(await readFile(settingsFile, "utf8")).hooks);
  const providerConfig = harnessDaemonProviders({ builtinProviderIds: BUILTIN_PROVIDER_IDS, real: REAL, settings: { claude: { env: claudeEnv(claudeDir()) }, codex: { env: { CODEX_HOME: harnessCodexLogin } } } });
  const claude = new ClaudeAgentClient({ logger, runtimeSettings: providerConfig.agentProviderSettings.claude, queryFactory(input) {
    const id = input.options.env?.PASEO_AGENT_ID;
    if (id) launches.set(id, [...(launches.get(id) ?? []), { at: Date.now(), env: input.options.env, systemPrompt: input.options.systemPrompt, mcpServers: input.options.mcpServers, resume: input.options.resume ?? null }]);
    const preset = input.options.systemPrompt && typeof input.options.systemPrompt === "object" ? input.options.systemPrompt : { type: "preset", preset: "claude_code" };
    const note = "This is an isolated synthetic test. Do only what each message asks; do not inspect unrelated files, modify configuration, or create agents.";
    return query({ ...input, options: { ...input.options, settingSources: [], strictMcpConfig: true, hooks: undefined, settings: { hooks: hooksNow },
      systemPrompt: { ...preset, append: [preset.append, note].filter(Boolean).join("\n\n") } } });
  } });
  let hooksNow = {};
  daemon = await createPaseoDaemon({ ...providerConfig, listen: `127.0.0.1:${port}`, paseoHome: home, daemonVersion: paseoVersion.replace(/^\D+/, ""), corsAllowedOrigins: [], hostnames: true, mcpEnabled: true, mcpInjectIntoAgents: true, browserToolsEnabled: false, relayEnabled: false, staticDir: root, ...(rendersDir ? { webUi: { enabled: true, distDir: (await load("@getpaseo/server/configuration")).resolveBundledWebUiDistDir() } } : {}), mcpDebug: false, agentStoragePath: join(home, "agents"), agentClients: { claude }, providerCatalogRefreshTimeoutMs: PROVIDER_REFRESH_MS, metadataGeneration: { providers: [] }, pluginsEnabled: true, plugins: followUp ? { [pluginId]: { source: "directory", path: packedDirectory, enabled: true } } : {} }, logger);
  await daemon.start();
  client = new DaemonClient({ url, clientId: "follow-guidance-isolated-test", clientType: "cli", appVersion: paseoVersion, reconnect: { enabled: false } });
  await client.connect(); await client.fetchAgents({ subscribe: {} });
  await client.refreshProvidersSnapshot();
  assertProviderStubsUnused(root);
  if (followUp) { const installed = (await client.listPlugins()).find(p => p.id === pluginId);
  assert.equal(installed?.status, "running", JSON.stringify(installed)); }
  if (followUp) await waitUntil("Follow-up installs its Claude hooks", async () => { try { const h = await installedHooks(); return ["SessionStart", "UserPromptSubmit", "PostToolUse", "Stop"].every(e => JSON.stringify(h[e] ?? "").includes("hook-shim")); } catch { return false; } }, { baseMs: 60_000 });
  hooksNow = followUp ? await installedHooks() : {};
  report.hooks = Object.keys(hooksNow);
  if (codexLogin && followUp) {
    // The Codex agent reads hooks from its CODEX_HOME, the login dir: mirror Follow-up's (shimmed) for this run only.
    const codexHooks = await waitUntil("Follow-up installs its Codex hooks", async () => { try { return JSON.parse(await readFile(join(process.env.CODEX_HOME, "hooks.json"), "utf8")); } catch { return null; } }, { baseMs: 60_000 });
    codexHooksBackup = await readFile(join(harnessCodexLogin, "hooks.json"), "utf8").catch(() => null);
    await writeFile(join(harnessCodexLogin, "hooks.json"), JSON.stringify({ ...codexHooks, hooks: shim(codexHooks.hooks) }, null, 2));
    // The worker's Codex home (where Follow-up installed and asks) and the agent's (the login dir, mirrored above).
    if (codexTrust) for (const home of [process.env.CODEX_HOME, harnessCodexLogin]) report.codexReviewed = [...(report.codexReviewed ?? []), { home: home === harnessCodexLogin ? "login" : "worker", ...await reviewHooks(home) }];
  }
  if (!codexOnly) await runProvider("claude");
  if (codexLogin) await runProvider("codex");
  assertProviderStubsUnused(root);
  log("DONE", {});
} catch (error) {
  report.error = error.stack; log("FAIL", { message: error.message, root }); process.exitCode = 1;
} finally {
  await client?.close().catch(() => {}); await daemon?.stop().catch(error => { report.cleanupError = error.message; });
  // Undo the review: each config.toml back exactly as it was (or gone, if there was none).
  for (const [home, text] of configBackups) { if (text === null) await rm(join(home, "config.toml"), { force: true }).catch(() => {}); else await writeFile(join(home, "config.toml"), text).catch(() => {}); }
  if (codexLogin) {
    if (codexHooksBackup === null) await rm(join(harnessCodexLogin, "hooks.json"), { force: true });
    else if (codexHooksBackup !== undefined) await writeFile(join(harnessCodexLogin, "hooks.json"), codexHooksBackup);
  }
  applyEnv(original);
  await cp(join(root, "daemon.log"), join(out, "daemon.log")).catch(() => {});
  await writeFile(join(out, "report.json"), JSON.stringify(report, null, 2) + "\n");
  log("evidence", { directory: out });
  if (!report.error && !out.startsWith(root + "/")) await rm(root, { recursive: true, force: true });
  process.exit(process.exitCode ?? 0);
}
