// Feed bandwidth check (local, through harness-slot): WebSocket bytes a web client receives from Follow-up's feeds and
// Paseo's listings, on perf-ui-setup's live-sized seed (workspace 0 is the big one: long answered-question, merged-PR,
// batch history). Measures:
//   connect:  bytes received in the first --connect seconds after Home loads, split into follow.workspaces-feed, Paseo's
//             agent listing (fetch_agents responses), Paseo's workspace listing (fetch_workspaces) and everything else;
//   change:   one task changed in the big workspace through follow.obligation (an agent's update_obligation), --rounds
//             times; the bytes of each push that follows, per feed, with the seeded workspaces each push carries; then
//             the same in a small workspace;
//   coverage: which seeded agents (id, title) and workspaces reached the client, at connect and over the whole run;
//   renders:  with --renders <dir>, Home with the big workspace selected, Home searching an agent title, and the big
//             workspace's view with Follow-up's panel, at 1280x900 light and 390x844 dark (nothing should differ
//             between builds), plus how many search results each search drew.
// Prints one JSON object (and writes it to --out when given).
//   ~/paseo-harness/tools/harness-slot node scripts/perf-feed-bytes.mjs [--pack <tgz> | --plugin <dir>]
//     [--workspaces 300] [--connect 25] [--rounds 5] [--wait 8] [--profile desktop|phone] [--out <json>] [--keys]
//     [--renders <dir>]
// --plugin packs that checkout (default: this one), --pack installs a built tarball: the same run measures main and a
// branch. Needs PLAYWRIGHT_CORE and CHROMIUM (docs/testing.md) and Paseo 0.16+ (HARNESS_PASEO=0.16): 0.15 has no feeds.
// Paseo 0.19 sends a message over its frame budget as binary chunks (opcode 0x31, a 4-byte header: version, kind
// text/binary, start/end flags); they are put back together here, so a chunked message counts as one, by its wire bytes.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { harness } from "./harness.mjs";
import { launch } from "./perf-ui-lib.mjs";
import { homeUrl, openHome, homeRow } from "./ui-home.mjs";

await harness();
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const N = Number(arg("workspaces", "300")); const CONNECT_S = Number(arg("connect", "25"));
const ROUNDS = Number(arg("rounds", "5")); const WAIT_S = Number(arg("wait", "8")); const PROFILE = arg("profile", "desktop");
const OUT = arg("out", null); const KEYS = process.argv.includes("--keys"); const RENDERS = arg("renders", null);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.error("[feed-bytes]", ...a);

// ---------- held daemon on the live-sized seed ----------
const tmp = await mkdtemp(join(tmpdir(), "follow-feed-bytes-")); const infoPath = join(tmp, "info.json");
const setupArgs = ["scripts/perf-ui-setup.mjs", infoPath, "--workspaces", String(N)];
if (arg("pack", null)) setupArgs.push("--pack", arg("pack", null));
if (arg("plugin", null)) setupArgs.push("--plugin", arg("plugin", null));
const setup = spawn(process.execPath, setupArgs, { stdio: ["ignore", "inherit", "inherit"], env: process.env });
const setupExit = new Promise(r => setup.once("exit", r));
let setupRoot = null; // perf-ui-setup removes its root on SIGTERM; removed here too if it was cut short
const cleanup = async () => { if (setup.exitCode === null) { setup.kill("SIGTERM"); await Promise.race([setupExit, sleep(180_000)]); } if (setup.exitCode === null) setup.kill("SIGKILL"); await rm(tmp, { recursive: true, force: true }).catch(() => {}); if (setupRoot) await rm(setupRoot, { recursive: true, force: true }).catch(() => {}); };
process.once("SIGINT", () => cleanup().then(() => process.exit(130)));
process.once("SIGTERM", () => cleanup().then(() => process.exit(143)));

/** The innermost message object carrying `type` (frames may be wrapped in envelopes). */
const inner = (m, d = 0) => { if (!m || typeof m !== "object" || d > 4) return null; if (typeof m.type === "string" && (m.method || m.requestId || /plugin|agent|workspace/.test(m.type))) return m; for (const k of ["message", "payload", "data", "msg"]) { const r = inner(m[k], d + 1); if (r) return r; } return typeof m.type === "string" ? m : null; };
const CHUNK_OPCODE = 0x31;

let browser = null; let client = null;
try {
  for (let i = 0; !existsSync(infoPath); i++) { if (setup.exitCode !== null) throw new Error(`perf-ui-setup exited ${setup.exitCode}`); if (i > 3600) throw new Error("perf-ui-setup not ready after 60 min"); await sleep(1000); }
  const info = JSON.parse(await readFile(infoPath, "utf8")); setupRoot = info.root;
  log("daemon ready", info.origin);
  client = new DaemonClient({ url: `ws://127.0.0.1:${info.port}/ws`, clientId: "perf-feed-bytes", clientType: "cli", reconnect: { enabled: false }, suppressSendErrors: true });
  await client.connect();
  const call = (method, input) => client.invokePluginRpc("follow-up", method, input);

  // The seed this check relies on: workspace 0 has a long answered/merged history, workspace 5 is small.
  const big = info.created[0]; const small = info.created[5];
  // Counted from the stored state: follow.get bounds settled history (boundHistory), so it can't show the seed's size.
  const state = JSON.parse(await readFile(join(info.home, "plugin-data/follow-up/state.json"), "utf8"));
  const stored = id => (state.workspaces ?? []).find(w => w.id === id || w.workspaceId === id);
  const shape = ({ workspaceId }) => { const w = stored(workspaceId) ?? {};
    return { title: w.title, questions: w.questions?.length ?? 0, answered: (w.questions ?? []).filter(q => q.answer).length, prs: w.prs?.length ?? 0,
      merged: (w.prs ?? []).filter(p => p.snapshot?.state === "MERGED").length, tasks: w.obligations?.length ?? 0, batches: w.batches?.length ?? 0 };
  };
  const seed = { big: shape(big), small: shape(small) };
  if (seed.big.answered < 50 || seed.big.merged < 50) throw new Error(`workspace 0 lacks history: ${JSON.stringify(seed.big)}`);

  // What the client should learn: every seeded agent (id and title) and every seeded workspace.
  const agentTitle = new Map(); info.created.forEach(({ agentIds }, i) => { agentTitle.set(agentIds[0], `Synthetic agent ${i}`); agentTitle.set(agentIds[1], `Synthetic helper ${i}.1`); });
  const wsIds = new Set(info.created.map(c => c.workspaceId));
  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
  // Workspace ids aren't UUIDs (Paseo's own id form), so they're matched exactly.
  const WS = new RegExp("(?<![\\w-])(?:" + [...wsIds].map(id => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length).join("|") + ")(?![\\w-])", "g");
  const TITLE = /Synthetic (?:agent \d+|helper \d+\.1)(?![\d.])/g;
  const seen = { agentIds: new Set(), agentTitles: new Set(), feedWorkspaces: new Set(), listedWorkspaces: new Set() };
  const seenAtConnect = { agents: 0, titles: 0, feedWorkspaces: 0, listedWorkspaces: 0 };
  const note = (key, text) => {
    for (const id of text.match(UUID) ?? []) { if (agentTitle.has(id)) seen.agentIds.add(id); }
    for (const t of text.match(TITLE) ?? []) seen.agentTitles.add(t);
    if (/follow\.workspaces-feed/.test(key)) for (const id of text.match(WS) ?? []) seen.feedWorkspaces.add(id);
    if (/fetch_workspaces/.test(key)) for (const id of text.match(WS) ?? []) seen.listedWorkspaces.add(id);
  };

  // ---------- browser with per-message accounting (chunks reassembled) ----------
  const s = await launch({ profile: PROFILE }); browser = s.browser; s.rpc.on = false;
  const frames = []; const pending = new Map(); const subs = new Map(); const asked = new Map(); // requestId -> what a fetch_agents asked
  /** A workspaces-feed message's shape: one full list or a change, and how many workspace entries it carries. */
  const feedShape = m => { const e = m.payload?.event ?? m.payload?.value ?? m.payload?.result ?? m.payload ?? {};
    const lists = Object.entries(e).filter(([, v]) => Array.isArray(v)).map(([k, v]) => `${k}:${v.length}`);
    return { type: m.type, full: e.full ?? null, revision: e.revision ?? null, arrays: lists, fields: Object.keys(e).slice(0, 10) }; };
  const classify = (text, bytes) => {
    let m = null; if (text !== null) try { m = inner(JSON.parse(text)); } catch {}
    let key;
    if (m) {
      const rid = m.requestId ?? m.payload?.requestId;
      if (m.type === "plugin.rpc.event") key = `plugin.rpc.event:${subs.get(m.payload?.subscriptionId) ?? "?"}`;
      else key = rid && pending.has(rid) ? `${m.type}:${pending.get(rid)}` : m.type;
      if (/plugin\.rpc\.subscribe\.response/.test(m.type) && m.payload?.subscriptionId && rid) subs.set(m.payload.subscriptionId, pending.get(rid));
    } else key = text === null ? "binary" : "text/unparsed";
    const carries = text === null ? [] : [...new Set(text.match(WS) ?? [])];
    if (text !== null) note(key, text);
    const rid = m?.requestId ?? m?.payload?.requestId;
    const extra = /fetch_agents/.test(key) ? { asked: asked.get(rid) ?? null, entries: [m?.payload?.entries, m?.payload?.agents, m?.payload?.items].find(Array.isArray)?.length ?? null }
      : /follow\.workspaces-feed/.test(key) && m ? { shape: feedShape(m) } : {};
    frames.push({ t: Date.now(), key, bytes, workspaces: carries.length, big: carries.includes(big.workspaceId), small: carries.includes(small.workspaceId), ...extra });
  };
  s.page.on("websocket", ws => {
    let assembly = null; // { parts, kind, wire }
    ws.on("framesent", f => {
      if (typeof f.payload !== "string") return; let m = null; try { m = inner(JSON.parse(f.payload)); } catch {}
      const rid = m?.requestId ?? m?.payload?.requestId; if (rid) pending.set(rid, m.method ?? m.payload?.method ?? m.type);
      if (rid && /fetch_agents/.test(m.type)) { const q = m.payload && typeof m.payload === "object" && !m.page ? m.payload : m;
        asked.set(rid, { limit: q.page?.limit ?? q.limit ?? null, cursor: !!(q.page?.cursor ?? q.cursor), subscribe: q.subscribe !== undefined, filter: q.filter ? Object.keys(q.filter) : null, at: Date.now() }); }
    });
    ws.on("framereceived", f => {
      if (typeof f.payload === "string") { classify(f.payload, Buffer.byteLength(f.payload)); return; }
      const buf = Buffer.from(f.payload);
      if (buf[0] !== CHUNK_OPCODE || buf.length <= 4) { classify(null, buf.length); return; }
      const start = (buf[3] & 1) !== 0; const end = (buf[3] & 2) !== 0;
      if (start) assembly = { parts: [], kind: buf[2], wire: 0 };
      if (!assembly) { classify(null, buf.length); return; }
      assembly.parts.push(buf.subarray(4)); assembly.wire += buf.length;
      if (end) { const a = assembly; assembly = null; const whole = Buffer.concat(a.parts); classify(a.kind === 0 ? whole.toString("utf8") : null, a.wire); }
    });
  });
  const bucket = key => /follow\.workspaces-feed/.test(key) ? "workspacesFeed" : /fetch_agents/.test(key) ? "agentListing"
    : /fetch_workspaces/.test(key) ? "workspaceListing" : /plugin\.rpc\.event:follow\./.test(key) ? "otherFollowFeeds" : "other";
  const sum = list => { const out = { total: 0, workspacesFeed: 0, agentListing: 0, workspaceListing: 0, otherFollowFeeds: 0, other: 0, messages: list.length }; for (const f of list) { out.total += f.bytes; out[bucket(f.key)] += f.bytes; } return out; };
  const byKey = list => { const m = new Map(); for (const f of list) { const r = m.get(f.key) ?? { key: f.key, n: 0, bytes: 0 }; r.n += 1; r.bytes += f.bytes; m.set(f.key, r); } return [...m.values()].sort((a, b) => b.bytes - a.bytes); };
  const push = f => ({ bytes: f.bytes, workspaces: f.workspaces, big: f.big, small: f.small });

  // ---------- 1. connect ----------
  const t0 = Date.now();
  await s.page.goto(homeUrl(info.origin, info.serverId));
  await sleep(Math.max(0, CONNECT_S * 1000 - (Date.now() - t0)));
  const connectFrames = frames.filter(f => f.t - t0 <= CONNECT_S * 1000);
  Object.assign(seenAtConnect, { agents: seen.agentIds.size, titles: seen.agentTitles.size, feedWorkspaces: seen.feedWorkspaces.size, listedWorkspaces: seen.listedWorkspaces.size });
  const keys = byKey(connectFrames);
  const connect = { seconds: CONNECT_S, ...sum(connectFrames),
    pushes: { workspacesFeed: connectFrames.filter(f => bucket(f.key) === "workspacesFeed").map(push), agentListing: connectFrames.filter(f => bucket(f.key) === "agentListing").map(f => f.bytes) },
    // Each workspaces-feed message at connect: ms after load, bytes, its shape (full list or change) and entries carried.
    workspacesFeedEvents: connectFrames.filter(f => bucket(f.key) === "workspacesFeed").map(f => ({ ms: f.t - t0, key: f.key.replace(/^plugin\.rpc\./, ""), bytes: f.bytes, workspaces: f.workspaces, ...f.shape })),
    // Each fetch_agents answer: ms after load, what its request asked (page limit, cursor, subscribe), entries, bytes.
    agentRequests: connectFrames.filter(f => bucket(f.key) === "agentListing").map(f => ({ ms: f.t - t0, bytes: f.bytes, entries: f.entries, ...(f.asked ?? {}), at: undefined })),
    topOther: keys.filter(k => bucket(k.key) === "other" || bucket(k.key) === "otherFollowFeeds").slice(0, 10) };
  if (KEYS) connect.keys = keys;
  { const full = connect.workspacesFeedEvents.find(e => e.full === true || e.workspaces >= N * 0.9); connect.firstFullEvent = full ? { ms: full.ms, bytes: full.bytes, workspaces: full.workspaces } : null; }
  log("connect", JSON.stringify({ total: connect.total, workspacesFeed: connect.workspacesFeed, agentListing: connect.agentListing, workspaceListing: connect.workspaceListing }));
  log("connect feed events", JSON.stringify(connect.workspacesFeedEvents)); log("connect agent requests", JSON.stringify(connect.agentRequests));
  await sleep(10_000); // let late pages and the worker's first refresh land before the change rounds

  // ---------- 2/3. one task change, big then small workspace ----------
  const change = async (target, label, which) => {
    const title = `Synthetic measured task (${label})`;
    const first = await call("follow.obligation", { agentId: target.agentId, title, status: "waiting", afterPrs: [], evidence: "Synthetic baseline, round 0." });
    const id = first.obligations?.find(o => o.title === title)?.id;
    await sleep(WAIT_S * 1000);
    const rounds = [];
    for (let k = 1; k <= ROUNDS; k++) {
      const mark = Date.now();
      await call("follow.obligation", { agentId: target.agentId, ...(id ? { id } : {}), title, status: "waiting", afterPrs: [], evidence: `Synthetic evidence, round ${k}: re-checked the fixture output.` });
      await sleep(WAIT_S * 1000);
      const after = frames.filter(f => f.t >= mark);
      const feed = after.filter(f => bucket(f.key) === "workspacesFeed");
      rounds.push({ ...sum(after),
        // The pushes carrying the changed workspace; the rest are the worker's own ticks touching other workspaces.
        workspacesFeedTarget: feed.filter(f => f[which]).reduce((a, f) => a + f.bytes, 0),
        workspacesFeedPushes: feed.map(push),
        otherFollowFeeds: byKey(after.filter(f => bucket(f.key) === "otherFollowFeeds")).map(r => ({ key: r.key.replace("plugin.rpc.event:", ""), pushes: r.n, bytes: r.bytes })),
        ...(KEYS ? { keys: byKey(after) } : {}) });
      const r = rounds.at(-1);
      log(label, `round ${k}`, r.total, "B; feed pushes", r.workspacesFeedPushes.map(p => `${p.bytes}${p[which] ? "*" : ""}/${p.workspaces}ws`).join(","));
    }
    const avg = k => Math.round(rounds.reduce((a, r) => a + r[k], 0) / rounds.length);
    const median = k => { const v = rounds.map(r => r[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
    return { workspace: label, taskId: id ?? null,
      perRound: { total: avg("total"), workspacesFeed: avg("workspacesFeed"), workspacesFeedTarget: avg("workspacesFeedTarget"), workspacesFeedTargetMedian: median("workspacesFeedTarget"), agentListing: avg("agentListing"),
        otherFollowFeeds: Math.round(rounds.reduce((a, r) => a + r.otherFollowFeeds.reduce((b, x) => b + x.bytes, 0), 0) / rounds.length), other: avg("other") },
      rounds };
  };
  const changeBig = await change(big, "big (workspace 0)", "big");
  const changeSmall = await change(small, "small (workspace 5)", "small");
  const coverage = {
    expected: { agents: agentTitle.size, workspaces: wsIds.size },
    atConnect: seenAtConnect,
    wholeRun: { agents: seen.agentIds.size, titles: seen.agentTitles.size, feedWorkspaces: seen.feedWorkspaces.size, listedWorkspaces: seen.listedWorkspaces.size },
    missingTitles: [...agentTitle.values()].filter(t => !seen.agentTitles.has(t)).slice(0, 10),
  };
  log("coverage", JSON.stringify(coverage));
  await browser.close().catch(() => {}); browser = null;

  // ---------- 4. renders (same seed, same daemon) ----------
  let renders = null;
  if (RENDERS) {
    await mkdir(RENDERS, { recursive: true });
    renders = { dir: RENDERS, shots: [], searches: [], errors: [] };
    const SEARCH_TITLE = `Synthetic helper ${Math.min(N - 1, 287)}.1`; // past any first page of agents
    const searchBox = page => page.getByRole("textbox", { name: /^Search/ }).first();
    for (const [name, profile, theme, viewport] of [["desktop-light", "desktop", "light", { width: 1280, height: 900 }], ["phone-dark", "phone", "dark", { width: 390, height: 844 }]]) {
      const r = await launch({ profile, colorScheme: theme, cpu: 1 }); browser = r.browser;
      const page = r.page; await page.setViewportSize(viewport);
      const btn = re => page.getByRole("button", { name: re });
      const shot = async (label, fn, after) => {
        const file = join(RENDERS, `${label}-${name}.png`);
        try { await fn(); await page.waitForTimeout(2500); await page.screenshot({ path: file }); renders.shots.push(file); if (after) await after(); }
        catch (e) { renders.errors.push({ shot: `${label}-${name}`, error: String(e).slice(0, 300) }); await page.screenshot({ path: join(RENDERS, `${label}-${name}-error.png`) }).catch(() => {}); }
      };
      await shot("home-big-selected", async () => {
        await openHome(page, { origin: info.origin, serverId: info.serverId });
        await page.waitForTimeout(3000);
        await (await homeRow(page, "Synthetic workspace 0")).click();
      }, async () => {
        // Home's rows as drawn when the shot was taken (labels "<title>[ › agent]. <word>. <line>"), top first.
        const rows = await page.getByRole("button", { name: /^Synthetic workspace \d+( ›.*)?\. / }).evaluateAll(els => els.map(e => ({ label: e.getAttribute("aria-label") || e.innerText.replace(/\s+/g, " "), y: e.getBoundingClientRect().top })).sort((a, b) => a.y - b.y).map(r => r.label.slice(0, 140)));
        renders.homeRows ??= {}; renders.homeRows[name] = { top: rows.slice(0, 8), errorRows: rows.filter(r => /\bError\b|turn failed/i.test(r)) };
      });
      await shot("home-search-agent", async () => {
        await openHome(page, { origin: info.origin, serverId: info.serverId });
        await page.waitForTimeout(2000);
        const box = searchBox(page); await box.click(); await box.fill(SEARCH_TITLE);
        await page.waitForTimeout(3000);
        const n = SEARCH_TITLE.match(/\d+/)[0];
        renders.searches.push({ view: name, query: SEARCH_TITLE, resultRows: await btn(new RegExp(`^Synthetic workspace ${n}( ›|\\.)`)).count(), titleOnScreen: await page.getByText(SEARCH_TITLE).count() });
      });
      await shot("workspace-panel-big", async () => {
        await page.goto(`${info.origin}/h/${info.serverId}/workspace/${big.workspaceId}`); await page.waitForTimeout(5000);
        if (profile === "phone") { await btn(/^Workspace actions/).first().click(); await page.waitForTimeout(1500); await page.getByRole("menuitem", { name: /Follow-up$/ }).first().click(); }
        else await btn(/^Follow-up$/).last().click();
        await btn(/^Needs you, \d+ open/).first().waitFor({ state: "visible", timeout: 30_000 });
      });
      await browser.close().catch(() => {}); browser = null;
    }
    log("renders", JSON.stringify({ shots: renders.shots.length, searches: renders.searches, homeRows: renders.homeRows, errors: renders.errors }));
  }

  const out = { at: new Date().toISOString(), plugin: arg("pack", null) ?? arg("plugin", null) ?? process.cwd(),
    version: JSON.parse(await readFile(join(info.root, "plugin/package.json"), "utf8")).version, paseo: process.env.HARNESS_PASEO ?? "0.15.4",
    profile: PROFILE, workspaces: N, seed, connect, changeBig, changeSmall, coverage, renders };
  const json = JSON.stringify(out, null, 2);
  if (OUT) await writeFile(OUT, json + "\n");
  console.log(json);
} finally {
  await browser?.close().catch(() => {}); await client?.close().catch(() => {});
  await cleanup();
}
process.exit(0);
