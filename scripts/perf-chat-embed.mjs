// Chat section vs Paseo 0.20's <AgentChat> (local, through harness-slot, HARNESS_PASEO=0.16 runs the global 0.20 CLI).
//   node scripts/perf-chat-embed.mjs <out-dir> --ours <tgz> --embed <tgz> [--runs 5] [--profiles desktop,phone] [--scale 1]
// One isolated daemon (scripts/perf-ui-setup.mjs, 3 workspaces) whose main agents get invented long chats from the fixture
// provider: A ~2,000 timeline items, B ~10,000, C ~1,000 with four helper agents of ~500 each in the same workspace. Every
// measurement runs first with --ours installed (Follow-up's own Chat body), then with --embed (Paseo's chat), on the same
// daemon and data. Per run (a fresh browser each, Home → the workspace's row → its Chat section):
//   cold visible / steady: the newest message on screen inside the Chat section; its position unchanged for 1 s
//   warm visible / steady: another row, then back
//   data: WebSocket bytes down from the tap until steady, by message type, and the timeline pages asked for
//   heap: JS heap after a forced GC, before the tap and after steady
//   older: reaching the message three turns back (Show earlier messages / scrolling up), its time and bytes
// Phone: 390x844, touch, CPU throttled 4x. Writes results.json and table.md to <out-dir>.
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, writeFileSync, mkdirSync, existsSync, mkdtempSync } from "node:fs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { createPaseoApi } from "@getpaseo/client";
import { harness } from "./harness.mjs";
import { launch } from "./perf-ui-lib.mjs";
import { openHome } from "./ui-home.mjs";

const exec = promisify(execFile);
await harness();
const OUT = resolve(process.argv[2] ?? "perf-chat-embed"); mkdirSync(OUT, { recursive: true });
const arg = (n, f) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : f; };
const OURS = resolve(arg("ours")); const EMBED = resolve(arg("embed"));
const RUNS = Number(arg("runs", "5")); const PROFILES = arg("profiles", "desktop,phone").split(",");
const SCALE = Number(arg("scale", "1")); // a smaller seed for a dry run (0.05)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---------- invented chats ----------
const PER_TURN = 20; // items a turn: reasoning, tool calls, a note, the final reply
const LOREM = ["The refunds export pages through the ledger 500 rows at a time and re-reads each customer row per page.", "Each customer is now read once per export and kept for the run.", "The CSV columns and their order are unchanged; only the timestamps moved in a full diff.", "The nightly reconciliation reads the same export and still passes against staging data.", "The gateway timeout stays at 30 minutes; the job now fits well inside it.", "A 20,000-refund account finishes in 38 s locally with the new page size.", "The retry policy caps the gap at 45 s, so a flaky gateway can't double-charge.", "The invoice test raced the timer; it now waits on the scheduler's tick."];
const para = (n, k) => Array.from({ length: n }, (_, i) => LOREM[(k + i) % LOREM.length]).join(" ");
// A reply carries its marker at its start (H) and its end (Z): Follow-up's body shows a long reply's first lines (Show
// more), Paseo's pins the reply's last line to the bottom, so "the newest message is on screen" is either one painted.
const marker = (S, t) => [`BENCH-${S}-T${t}H`, `BENCH-${S}-T${t}Z`];
function turnItems(S, t, T, wsDir) {
  const items = [{ type: "reasoning", text: `Turn ${t}: ${para(2, t)}` }];
  for (let i = 0; i < PER_TURN - 4; i++) {
    const f = `src/exports/module-${(t * 7 + i) % 211}.ts`;
    items.push([
      { type: "tool_call", callId: `c-${S}-${t}-${i}`, name: "Read", status: "completed", error: null, detail: { type: "read", filePath: f } },
      { type: "tool_call", callId: `c-${S}-${t}-${i}`, name: "Grep", status: "completed", error: null, detail: { type: "search", query: `loadCustomer${i}` } },
      { type: "tool_call", callId: `c-${S}-${t}-${i}`, name: "Edit", status: "completed", error: null, detail: { type: "edit", filePath: f } },
      { type: "tool_call", callId: `c-${S}-${t}-${i}`, name: "Bash", status: i % 9 === 8 ? "failed" : "completed", error: i % 9 === 8 ? { message: "exit 1" } : null, detail: { type: "shell", command: `pnpm test exports --filter module-${i}`, output: para(3, i + t) } },
    ][i % 4]);
  }
  items.push({ type: "assistant_message", text: `Checked step ${t}. ${para(1, t)}` });
  items.push({ type: "reasoning", text: para(1, t + 3) });
  const image = t % 40 === 0 ? `\n\n![Export timing, turn ${t}](${join(wsDir, "bench-chart.png")})` : "";
  items.push({ type: "assistant_message", text: `${t === T ? `BENCH-END-${S}. ` : ""}${marker(S, t)[0]} Turn ${t} of ${T} done.\n\n${para(6, t)}\n\n- ${para(1, t + 1)}\n- ${para(1, t + 2)}\n- ${para(1, t + 4)}${image}\n\nEnd of turn ${t}. ${marker(S, t)[1]}` });
  return items;
}
const SCEN = [
  { S: "A", ws: 0, turns: Math.max(4, Math.round(100 * SCALE)), label: "~2,000 items" },
  { S: "B", ws: 1, turns: Math.max(4, Math.round(500 * SCALE)), label: "~10,000 items" },
  { S: "C", ws: 2, turns: Math.max(4, Math.round(50 * SCALE)), helpers: 4, helperTurns: Math.max(2, Math.round(25 * SCALE)), label: "~1,000 items + 4 helpers × ~500" },
];
// A 1x1 PNG, scaled up by the renderer: the image path is real, so both sides can draw it.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

// ---------- the daemon ----------
const infoPath = join(OUT, "info.json");
const setup = spawn(process.execPath, ["scripts/perf-ui-setup.mjs", infoPath, "--workspaces", "3", "--awake", "0", "--pack", OURS], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, HARNESS_SLOT_HELD: process.env.HARNESS_SLOT_HELD ?? "1", PERF_DAEMON_ENV: JSON.stringify({ FOLLOW_UP_HOOKED_PROVIDERS: "followup-fixture" }) } });
// FOLLOW_UP_HOOKED_PROVIDERS (server/turn-end.ts): the fixture stands in for Claude Code, whose turn-end checks are its
// Stop hook's, never a chat turn; without it every seeded turn is followed by a bookkeeping turn.
let ready = false; setup.stdout.on("data", d => { process.stdout.write(`[setup] ${d}`); if (/^ready /m.test(String(d))) ready = true; });
const stopSetup = () => { if (setup.exitCode === null) setup.kill("SIGTERM"); };
process.on("exit", stopSetup); process.on("SIGINT", () => { stopSetup(); process.exit(130); }); process.on("SIGTERM", () => { stopSetup(); process.exit(143); });
for (let i = 0; !ready; i++) { if (setup.exitCode !== null) throw new Error("perf-ui-setup exited"); if (i > 2400) throw new Error("perf-ui-setup never got ready"); await sleep(500); }
const info = JSON.parse(readFileSync(infoPath, "utf8"));
const env = { ...process.env };
const cli = async (...a) => (await exec("paseo", ["--home", info.home, "--json", ...a], { env, timeout: 300_000, maxBuffer: 16 << 20 })).stdout;
const client = new DaemonClient({ url: `ws://127.0.0.1:${info.port}/ws`, clientId: "perf-chat-embed", clientType: "cli", reconnect: { enabled: false }, suppressSendErrors: true });
await client.connect();
const api = createPaseoApi(client);

// ---------- seeding ----------
// No Follow-up sends into the measured chats: its repair batches would land after the seeded turns (the fixture fails
// them), and the newest message would be a batch, not the seed's last reply.
await client.invokePluginRpc("follow-up", "follow.set-follow-settings", { enable_auto_sends_default: false }).catch(e => log(`auto default: ${e}`));
for (const c of info.created) await client.invokePluginRpc("follow-up", "follow.control", { workspaceId: c.workspaceId, enable_auto_sends: false }).catch(e => log(`auto off: ${e}`));
await sleep(20_000); // a send already under way finishes before the seed starts

const scripts = {}; const jobs = [];
for (const sc of SCEN) {
  const c = info.created[sc.ws]; const wsDir = join(info.root, "projects", `w${sc.ws}`);
  await writeFile(join(wsDir, "bench-chart.png"), PNG);
  const agents = [{ agentId: c.agentId, S: sc.S, turns: sc.turns }];
  for (let h = 0; h < (sc.helpers ?? 0); h++) {
    const a = await api.workspaces.ref(c.workspaceId).agents.create({ config: { provider: "followup-fixture/fixture", model: "fixture", modeId: "default" }, title: `Bench helper ${h + 1}` });
    agents.push({ agentId: a.id, S: `${sc.S}h${h + 1}`, turns: sc.helperTurns });
  }
  for (const a of agents) {
    const prompts = [];
    for (let t = 1; t <= a.turns; t++) {
      const prompt = `Bench ${a.S} turn ${t}: ${t % 10 === 1 ? para(4, t) : "keep going with the export fix."}`;
      scripts[prompt] = turnItems(a.S, t, a.turns, wsDir).map(item => ({ item }));
      prompts.push(prompt);
    }
    jobs.push({ ...a, prompts });
  }
}
await writeFile(join(info.home, "fixture-scripts.json"), JSON.stringify(scripts));
const historyLines = async agentId => (await readFile(join(info.home, `fixture-history-${agentId}.jsonl`), "utf8").catch(() => "")).split("\n").filter(Boolean).length;
const seedStart = Date.now();
await Promise.all(jobs.map(async j => {
  for (const [t, prompt] of j.prompts.entries()) {
    const before = await historyLines(j.agentId);
    await client.sendMessage(j.agentId, prompt, { messageId: `bench-${j.S}-${t}` });
    // The turn is done when its user message and every item are in the fixture's history.
    for (let i = 0; (await historyLines(j.agentId)) < before + 1 + PER_TURN; i++) { if (i > 1200) throw new Error(`${j.S} turn ${t + 1} never finished`); await sleep(100); }
    await sleep(150);
    if ((t + 1) % 50 === 0) log(`seed ${j.S}: ${t + 1}/${j.turns} turns`);
  }
}));
// The seed's last reply must be each chat's newest item.
for (const j of jobs) { const lines = (await readFile(join(info.home, `fixture-history-${j.agentId}.jsonl`), "utf8")).trim().split("\n"); const lastItem = JSON.parse(lines.at(-1)); if (!String(lastItem.text ?? "").includes(marker(j.S, j.turns)[1])) throw new Error(`${j.S}: the newest item isn't the seed's last reply: ${JSON.stringify(lastItem).slice(0, 200)}`); }
const itemCounts = Object.fromEntries(await Promise.all(jobs.map(async j => [j.S, await historyLines(j.agentId)])));
log(`seeded in ${Math.round((Date.now() - seedStart) / 1000)} s`, JSON.stringify(itemCounts));

// ---------- measuring ----------
const INIT = () => { try { localStorage.setItem("@paseo:onboarding", JSON.stringify({ completedAt: "2026-03-04T09:00:00.000Z" })); localStorage.setItem("@paseo:plugin-execution-approval-bypass", "true"); } catch {} };
/** In-page: watches one marker text inside the Chat section ([data-follow-steps]) on every frame. */
const TRACKER = () => {
  const b = window.__bench = { armed: false, t0: null, target: null, visibleAt: null, lastMove: null, lastKey: null, grows: null, lastHeight: null };
  document.addEventListener("pointerdown", () => { if (b.armed && b.t0 === null) b.t0 = performance.now(); }, true);
  const scroller = box => [box, ...box.querySelectorAll("*")].find(n => n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY));
  const find = () => {
    for (const box of document.querySelectorAll("[data-follow-steps]")) {
      const br = box.getBoundingClientRect(); if (!br.height) continue;
      const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        for (const t of b.target) {
          const i = n.data.indexOf(t); if (i < 0) continue;
          const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + t.length);
          const rr = r.getBoundingClientRect();
          if (!(rr.height && rr.bottom > br.top && rr.top < br.bottom && rr.top < innerHeight && rr.bottom > 0)) continue;
          // Painted, not just laid out: the point must hit this text's element (clipped, clamped or covered fails).
          const hit = document.elementFromPoint(rr.left + Math.min(4, rr.width / 2), rr.top + rr.height / 2);
          const own = n.parentElement;
          if (hit && own && (hit === own || own.contains(hit) || hit.contains(own))) return { rr, box };
        }
      }
    }
    return null;
  };
  const tick = () => {
    if (b.armed && b.target) {
      const now = performance.now(); const hit = find();
      if (hit && b.visibleAt === null) { b.visibleAt = now; b.lastMove = now; }
      if (hit) { const sc = scroller(hit.box); const key = `${Math.round(hit.rr.top)}:${sc ? Math.round(sc.scrollTop) : 0}`; if (key !== b.lastKey) { b.lastKey = key; b.lastMove = now; } }
      const box = [...document.querySelectorAll("[data-follow-steps]")].find(x => x.getBoundingClientRect().height);
      const sc = box && scroller(box); const h = sc ? sc.scrollHeight : null;
      if (h !== null && b.lastHeight !== null && h > b.lastHeight + 1 && b.t0 !== null && b.grows === null) b.grows = now;
      if (h !== null) b.lastHeight = h;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
const arm = (page, target) => page.evaluate(t => { const b = window.__bench; Object.assign(b, { armed: true, t0: null, target: t, visibleAt: null, lastMove: null, lastKey: null, grows: null }); }, target);
const state = page => page.evaluate(() => { const b = window.__bench; return { t0: b.t0, visibleAt: b.visibleAt, lastMove: b.lastMove, grows: b.grows, now: performance.now() }; });
/** Waits for the marker on screen, then for it to hold still 1 s; returns ms from the tap. */
async function visibleAndSteady(page, timeout = 45_000) {
  const end = Date.now() + timeout; let s;
  for (;;) { s = await state(page); if (s.visibleAt !== null && s.now - s.lastMove >= 1000) break; if (Date.now() > end) return { visibleMs: s.visibleAt === null ? null : Math.round(s.visibleAt - s.t0), steadyMs: null, timeout: true }; await sleep(50); }
  return { visibleMs: Math.round(s.visibleAt - s.t0), steadyMs: Math.round(s.lastMove - s.t0) };
}
/** The workspace view's index → Agents → the main agent's row, whose reader holds the Chat section. The last tap starts the clock. */
async function openMainChat(page, sc) {
  const main = page.getByRole("button", { name: /^Main agent\b/ }).filter({ visible: true }).last();
  if (!await main.count()) { const agents = page.getByRole("button", { name: /^Agents\b/ }).filter({ visible: true }).last(); if (await agents.count()) await agents.click(); }
  await main.click({ timeout: 20_000 });
}
/** Home's list on screen again: on a phone the workspace view covers it (browser back returns). */
async function toList(page, ws) {
  for (let i = 0; i < 3 && !await row(page, ws).isVisible().catch(() => false); i++) { await page.goBack().catch(() => {}); await page.waitForTimeout(800); }
}
const row = (page, ws) => page.getByRole("button", { name: new RegExp(`^Synthetic workspace ${ws}( ›|\\.)`) }).first();
const heap = async cdp => { await cdp.send("HeapProfiler.collectGarbage"); return (await cdp.send("Runtime.getHeapUsage")).usedSize; };
const bytes = rpc => { const rows = [...rpc.rows.values()]; return { down: rows.reduce((a, r) => a + r.downBytes, 0), top: rows.sort((a, b) => b.downBytes - a.downBytes).slice(0, 6).map(r => [r.key, r.recv, r.downBytes]) }; };

async function runOne(side, sc, profile, n) {
  const s = await launch({ profile, cpu: profile === "phone" ? 4 : 1 });
  const { page, cdp, context, rpc } = s;
  const pages = []; // timeline page requests on the wire (JSON frames only)
  page.on("websocket", ws => ws.on("framesent", f => { if (typeof f.payload !== "string" || !/fetch_agent_timeline|follow\.agent-turn/.test(f.payload)) return; try { const m = JSON.parse(f.payload); const p = m.message ?? m.payload ?? m; pages.push(JSON.stringify(p).match(/"(direction|limit|turns)":("?\w+"?)/g)?.join(" ") ?? "?"); } catch { pages.push("?"); } }));
  await context.addInitScript(INIT); await context.addInitScript(TRACKER);
  const out = { side, S: sc.S, profile, n };
  try {
    await openHome(page, { origin: info.origin, serverId: info.serverId, timeout: 60_000 });
    await row(page, sc.ws).waitFor({ timeout: 60_000 }); await page.waitForTimeout(3000);
    const h0 = await heap(cdp);
    const last = marker(sc.S, sc.turns);
    // Cold: this workspace's view opened for the first time in this browser.
    await row(page, sc.ws).click(); await page.waitForTimeout(1500);
    await s.reset(); pages.length = 0; await arm(page, last);
    await openMainChat(page, sc);
    Object.assign(out, { cold: await visibleAndSteady(page) });
    await page.waitForTimeout(1500);
    out.cold.bytes = bytes(rpc); out.cold.pages = [...pages];
    out.heap = { beforeMb: +(h0 / 1048576).toFixed(1), afterMb: +((await heap(cdp)) / 1048576).toFixed(1) };
    if (n === 0) await page.screenshot({ path: join(OUT, `${side}-${sc.S}-${profile}.png`) });
    // Warm: another row, then back.
    const other = SCEN.find(x => x.ws !== sc.ws).ws;
    await toList(page, other); await row(page, other).click(); await page.waitForTimeout(2500);
    await toList(page, sc.ws);
    await s.reset(); pages.length = 0; await arm(page, last);
    await row(page, sc.ws).click(); await page.waitForTimeout(800);
    // The view may come back on the agent's reader (then the row tap started the clock) or on its index.
    if (!await page.locator("[data-follow-steps]").filter({ visible: true }).count()) { await arm(page, last); await openMainChat(page, sc); }
    out.warm = await visibleAndSteady(page); await page.waitForTimeout(1000);
    out.warm.bytes = bytes(rpc);
    // Older: the reply three turns back, by Show earlier messages (ours) or scrolling up (Paseo's chat).
    const target = marker(sc.S, sc.turns - 3);
    await s.reset(); pages.length = 0; await arm(page, target);
    const box = page.locator("[data-follow-steps]").filter({ visible: true }).first();
    const bb = await box.boundingBox({ timeout: 5_000 });
    const t0 = await page.evaluate(() => { const b = window.__bench; b.t0 = performance.now(); return b.t0; });
    const end = Date.now() + 60_000; let clicks = 0;
    for (;;) {
      const st = await state(page); if (st.visibleAt !== null) break;
      if (Date.now() > end) break;
      await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.wheel(0, -2500);
      const more = box.getByRole("button", { name: "Show earlier messages" }).first();
      if (await more.isVisible().catch(() => false)) { await more.click().catch(() => {}); clicks++; }
      await sleep(120);
    }
    const st = await state(page);
    out.older = { ms: st.visibleAt === null ? null : Math.round(st.visibleAt - t0), firstGrowMs: st.grows === null ? null : Math.round(st.grows - t0), clicks, pages: [...pages] };
    await page.waitForTimeout(1000); out.older.bytes = bytes(rpc);
    // Still on screen: which body drew it.
    out.body = await page.evaluate(() => document.querySelector("[data-follow-embed]") ? "embed" : document.querySelector("[data-follow-steps]") ? "ours" : "none");
  } catch (e) {
    out.error = String(e).slice(0, 300); await page.screenshot({ path: join(OUT, `error-${side}-${sc.S}-${profile}-${n}.png`) }).catch(() => {});
  } finally { await s.browser.close().catch(() => {}); }
  log(side, sc.S, profile, n, JSON.stringify({ cold: out.cold && [out.cold.visibleMs, out.cold.steadyMs, out.cold.bytes?.down], warm: out.warm && [out.warm.visibleMs, out.warm.steadyMs], older: out.older && [out.older.ms, out.older.clicks], heap: out.heap, body: out.body, error: out.error }));
  return out;
}

const results = { at: new Date().toISOString(), paseo: (await exec("paseo", ["--version"])).stdout.trim(), itemCounts, runs: [] };
const save = () => writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 2));
for (const [side, tgz] of [["ours", OURS], ["embed", EMBED]]) {
  if (side === "embed") {
    const dir = mkdtempSync(join(tmpdir(), "follow-embed-")); await exec("tar", ["-xzf", tgz, "--strip-components=1", "-C", dir]);
    await cli("plugin", "remove", "follow-up").catch(e => log(`remove: ${String(e.stderr ?? e).slice(0, 200)}`));
    await cli("plugin", "install", dir);
    for (let i = 0; i < 240; i++) { const r = await client.invokePluginRpc("follow-up", "follow.list", {}).catch(() => null); if (r?.workspaces?.length) break; await sleep(500); }
    await sleep(3000);
  }
  for (const j of jobs) { const lines = (await readFile(join(info.home, `fixture-history-${j.agentId}.jsonl`), "utf8")).trim().split("\n"); if (!String(JSON.parse(lines.at(-1)).text ?? "").includes(marker(j.S, j.turns)[1])) throw new Error(`${side}: something wrote into ${j.S}'s chat after the seed`); }
  for (const profile of PROFILES) {
    await runOne(side, SCEN[0], profile, -1); // warm-up, not counted (bundle and daemon caches)
    for (const sc of SCEN) for (let n = 0; n < RUNS; n++) { results.runs.push(await runOne(side, sc, profile, n)); save(); }
  }
}

// ---------- table ----------
const q = (xs, p) => { const v = xs.filter(x => typeof x === "number").sort((a, b) => a - b); if (!v.length) return null; return v[Math.min(v.length - 1, Math.ceil(p * v.length) - 1)]; };
const fmt = (xs, unit = "") => { const m = q(xs, 0.5), p = q(xs, 0.9); return m === null ? "n/a" : `${m}${unit} / ${p}${unit}`; };
const kb = x => typeof x === "number" ? Math.round(x / 1024) : null;
const lines = ["| Workspace | Device | Body | Cold visible | Cold steady | Warm visible | Warm steady | Data down, cold (KB) | Heap after (MB) | 3 turns back | Data, 3 back (KB) |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"];
for (const sc of SCEN) for (const profile of PROFILES) for (const side of ["ours", "embed"]) {
  const rs = results.runs.filter(r => r.S === sc.S && r.profile === profile && r.side === side && !r.error);
  lines.push(`| ${sc.S} (${sc.label}) | ${profile} | ${side === "ours" ? "Follow-up's" : "AgentChat"} | ${fmt(rs.map(r => r.cold?.visibleMs), " ms")} | ${fmt(rs.map(r => r.cold?.steadyMs), " ms")} | ${fmt(rs.map(r => r.warm?.visibleMs), " ms")} | ${fmt(rs.map(r => r.warm?.steadyMs), " ms")} | ${fmt(rs.map(r => kb(r.cold?.bytes?.down)))} | ${fmt(rs.map(r => r.heap?.afterMb))} | ${fmt(rs.map(r => r.older?.ms), " ms")} | ${fmt(rs.map(r => kb(r.older?.bytes?.down)))} |`);
}
const errs = results.runs.filter(r => r.error).length;
writeFileSync(join(OUT, "table.md"), `Median / p90 of ${RUNS} runs (p90 is the nearest rank, so with 5 runs it is the slowest). Paseo ${results.paseo}. Items: ${JSON.stringify(itemCounts)}. Errors: ${errs}.\n\n${lines.join("\n")}\n`);
log(`done: ${join(OUT, "table.md")}`);
await client.close().catch(() => {}); stopSetup(); await sleep(2000); process.exit(0);
