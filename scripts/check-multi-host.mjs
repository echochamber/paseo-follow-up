// One Paseo web app connected to two hosts, rendered: what Follow-up shows when the app has 2+ hosts.
// Host A serves the web UI; host B is a second isolated daemon the same page connects to (both listed in the page's
// `@paseo:daemon-registry`, scripts/multi-host.mjs). Each host gets synthetic workspaces with a fake ACP agent
// (scripts/fake-acp-agent.mjs: no model, no network), and each host with Follow-up gets an open question and a
// Needs-you item through Follow-up's own RPCs.
//
//   PLAYWRIGHT_CORE=<dir> CHROMIUM=<bin> HARNESS_PASEO=0.16 ~/paseo-harness/tools/harness-slot \
//     node scripts/check-multi-host.mjs [--follow-up both|a|b] [--out <dir>] [--pack <tgz>] [--viewport WxH] [--empty b] [--keep]
//
// --follow-up both (default): Home on A, Home on B's route, Paseo's sidebar, the "Follow-up: Needs you" sidebar view,
//   a host-B workspace and its Follow-up side panel, an answer to B's question from the UI (read back from B's
//   plugin-data), and Home + the sidebar view with B stopped and after B starts again.
// --follow-up a | b: only that host has Follow-up; Home, the sidebar view and a host-B workspace.
// Shots: <out>/<mode>-<step>.png at 1440x1000, light. Prints one JSON summary (also <out>/<mode>-summary.json): per
// surface, which seeded workspace titles it lists, by host, and any error text or console errors seen.
// It reports what the app shows; it asserts only that the harness itself came up.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { openSync } from "node:fs";
import * as fs from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { createPaseoApi } from "@getpaseo/client";
import { harness, spawnDaemon, waitUntil } from "./harness.mjs";
import { harnessEnv, harnessConfig, daemonCrashes } from "./harness-env.mjs";
import { freePort } from "./free-port.mjs";
import { launchBrowser } from "./harness-browser.mjs";
import { homeUrl } from "./ui-home.mjs";
import { REGISTRY_KEY, registryValue, pageOrigins, followUpHosts, titlesListed } from "./multi-host.mjs";

await harness();
const exec = promisify(execFile);
const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const mode = arg("--follow-up", "both");
const withFollowUp = followUpHosts(mode);
const out = resolve(arg("--out", join(tmpdir(), "follow-multi-host-shots")));
if (!process.env.PLAYWRIGHT_CORE || !process.env.CHROMIUM) throw new Error("set PLAYWRIGHT_CORE and CHROMIUM (docs/testing.md)");
await fs.mkdir(out, { recursive: true });
const root = await fs.mkdtemp(join(tmpdir(), "follow-multi-host-"));
const log = (...a) => console.error("[multi-host]", ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PROVIDER = "acme-acp";
// --viewport <w>x<h> (default 1440x1000; 390x844 draws the phone layout, the sidebar opened as Paseo's drawer).
const [vw, vh] = arg("--viewport", "1440x1000").split("x").map(Number);
const VIEWPORT = { width: vw, height: vh };
const PHONE = vw < 768;
const TAG = PHONE ? "-phone" : "";

// Invented data only. Host A and host B each hold two workspaces; the first of each has an open question.
const SEED = {
  a: [
    { title: "Acme billing exports", goal: "Stream large billing exports to a private bucket", question: { title: "Export format for finance", question: "Should the billing export default to CSV or to XLSX?", options: ["CSV", "XLSX"] }, need: { kind: "decision", ask: "Pick the export format", questions: ["Q1"] } },
    { title: "Acme search filters", goal: "Save search filters per account", need: { kind: "action", ask: "Approve the staging search index" } },
  ],
  b: [
    { title: "Acme push defaults", goal: "Pick push notification defaults for new accounts", question: { title: "Default for new accounts", question: "Should new accounts start with every push notification on, or only mentions?", options: ["Every notification", "Only mentions"] }, need: { kind: "decision", ask: "Pick the push default", questions: ["Q1"] } },
    { title: "Acme invoice PDFs", goal: "Attach invoice PDFs to receipt emails", need: { kind: "action", ask: "Send a test receipt from staging" } },
  ],
};
// --empty b: host B has nothing active (no workspaces), so it should add nothing to any list.
if (arg("--empty") === "b") SEED.b = [];
const TITLES = { a: SEED.a.map(w => w.title), b: SEED.b.map(w => w.title) };
const byHost = titles => ({ a: titles.filter(t => TITLES.a.includes(t)), b: titles.filter(t => TITLES.b.includes(t)) });

const hosts = {};
const summary = { mode, followUp: withFollowUp, paseo: null, hosts: {}, steps: [] };
let browser;

async function startDaemon(h) {
  h.daemon = spawnDaemon(["daemon", "run", "--home", h.home], { env: h.env, stdio: ["ignore", openSync(h.logFile, "a"), openSync(h.logFile, "a")] });
  await waitUntil(`host ${h.name}'s daemon`, async () => { assert.equal(h.daemon.exitCode, null, `host ${h.name}'s daemon exited`); try { await h.cli("workspace", "ls"); return true; } catch { return false; } }, { baseMs: Number(process.env.MULTI_HOST_DAEMON_WAIT_MS) || 60_000 });
}
async function stopDaemon(h) {
  await h.client?.close().catch(() => {}); h.client = null;
  if (h.daemon && h.daemon.exitCode === null) {
    h.daemon.kill("SIGTERM");
    for (let i = 0; i < 40 && h.daemon.exitCode === null; i++) await sleep(250);
    if (h.daemon.exitCode === null) h.daemon.kill("SIGKILL");
  }
}
async function connect(h) {
  h.client = new DaemonClient({ url: h.url, clientId: `follow-multi-host-${h.name}`, clientType: "cli", reconnect: { enabled: false }, suppressSendErrors: true });
  await h.client.connect();
}
const call = (h, method, input) => h.client.invokePluginRpc("follow-up", method, input);
const readState = async h => JSON.parse(await fs.readFile(join(h.home, "plugin-data", "follow-up", "state.json"), "utf8").catch(() => "null"));

try {
  const pack = arg("--pack") ? resolve(arg("--pack")) : join(root, JSON.parse((await exec("npm", ["pack", "--json", "--pack-destination", root], { timeout: 180_000 })).stdout)[0].filename);
  const plugin = join(root, "follow-up"); await fs.mkdir(plugin);
  await exec("tar", ["-xzf", pack, "--strip-components=1", "-C", plugin]);
  const bin = join(root, "bin"); await fs.mkdir(bin);
  await fs.copyFile("scripts/fake-acp-agent.mjs", join(bin, "fake-acp-agent.mjs"));
  const ports = { a: await freePort(), b: await freePort() };

  for (const name of ["a", "b"]) {
    const dir = join(root, name), home = join(dir, "home"); await fs.mkdir(home, { recursive: true });
    const port = ports[name], url = `ws://127.0.0.1:${port}/ws`;
    const acme = { extends: "acp", label: "Acme ACP", description: "A fictional ACP agent (harness only)", command: [process.execPath, join(bin, "fake-acp-agent.mjs")], env: { FAKE_ACP_RECORD: join(dir, "acp-record.jsonl") } };
    // The page is served by A; B accepts it as a browser origin.
    await fs.writeFile(join(home, "config.json"), JSON.stringify(harnessConfig({ port, webUi: name === "a", providers: { [PROVIDER]: acme }, cors: pageOrigins(ports.a) })));
    const env = harnessEnv(dir, { home, set: { PASEO_DAEMON_URL: url, PASEO_RELAY_ENABLED: "false", ...(name === "a" ? { PASEO_WEB_UI_ENABLED: "true" } : {}) } });
    const cli = async (...args) => JSON.parse((await exec("paseo", ["--home", home, "--json", ...args], { env, timeout: 600_000, maxBuffer: 8 << 20 })).stdout);
    const h = hosts[name] = { name, dir, home, port, url, env, cli, logFile: join(dir, "daemon.log"), followUp: withFollowUp.includes(name) };
    await startDaemon(h);
    if (h.followUp) await cli("plugin", "install", plugin);
    await connect(h);
    h.serverId = (await fs.readFile(join(home, "server-id"), "utf8")).trim();
    summary.hosts[name] = { label: `host-${name}`, followUp: h.followUp, workspaces: TITLES[name] };
  }
  summary.paseo = (await exec("paseo", ["--version"], { env: hosts.a.env })).stdout.trim();

  // Seed: workspaces and agents on both hosts (Paseo's own), Follow-up's question and Needs-you where it runs.
  for (const name of ["a", "b"]) {
    const h = hosts[name]; const api = createPaseoApi(h.client);
    if (h.followUp) {
      await waitUntil(`Follow-up's worker on ${name}`, async () => { try { await call(h, "follow.set-onboarding", { action: "finish" }); return true; } catch { return false; } }, { baseMs: 60_000 });
      await call(h, "follow.set-follow-settings", { enable_follow_every: false });
    }
    h.workspaces = [];
    for (const [i, w] of SEED[name].entries()) {
      const dir = join(h.dir, "projects", `acme-${name}-${i}`); await fs.mkdir(dir, { recursive: true });
      const ws = await api.workspaces.create({ title: w.title, source: { kind: "directory", path: dir } });
      const agent = await ws.agents.create({ config: { provider: `${PROVIDER}/acme-1`, modeId: "default" }, title: `${w.title} agent` });
      h.workspaces.push({ title: w.title, workspaceId: ws.id, agentId: agent.id });
      if (!h.followUp) continue;
      await waitUntil(`tracking ${w.title}`, async () => { try { await call(h, "follow.activate", { workspaceId: ws.id }); return true; } catch { return false; } }, { baseMs: 30_000 });
      await call(h, "follow.enroll", { workspaceId: ws.id, agentId: agent.id, goal: w.goal });
      if (w.question) await call(h, "follow.ask-question", { agentId: agent.id, ...w.question, options: w.question.options.map((label, k) => ({ letter: "AB"[k], label })), recommend: "A" });
      await call(h, "follow.needs-you", { agentId: agent.id, ...w.need });
    }
    summary.hosts[name].serverId = h.serverId;
  }
  log("seeded", JSON.stringify(Object.fromEntries(Object.entries(hosts).map(([n, h]) => [n, h.workspaces.map(w => w.title)]))));

  // The page: served by A, with both hosts in its registry before the app's first script.
  const ORIGIN = `http://localhost:${ports.a}`;
  const registry = registryValue([{ serverId: hosts.a.serverId, label: "host-a", port: ports.a }, { serverId: hosts.b.serverId, label: "host-b", port: ports.b }]);
  const { chromium } = createRequire(join(process.env.PLAYWRIGHT_CORE, "package.json"))("playwright-core");
  browser = await launchBrowser(chromium, { executablePath: process.env.CHROMIUM, headless: true });
  const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: "light", reducedMotion: "reduce", timezoneId: "UTC", locale: "en-US" });
  await context.addInitScript(([key, value]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, value); } catch {} }, [REGISTRY_KEY, registry]);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", m => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 300)); });
  page.on("pageerror", e => consoleErrors.push(`pageerror: ${String(e.message).slice(0, 300)}`));

  // What a region lists: the seeded titles found in visible text there, by host.
  const boxesIn = async scope => scope.locator("text=/Acme /").evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { text: (e.innerText || e.textContent || "").trim(), x: r.x, y: r.y, width: r.width, height: r.height }; }));
  const ALL = [...TITLES.a, ...TITLES.b];
  const sidebarRegion = async () => { const box = await page.getByTestId("sidebar-nav-scroll").first().boundingBox().catch(() => null); return box ? { left: box.x, right: box.x + box.width } : { left: 0, right: 320 }; };
  const listedIn = async (scope, region = null) => byHost(titlesListed(await boxesIn(scope), ALL, region));
  const errorText = async () => (await page.locator("text=/error|failed|not available|disconnected|offline|unreachable|couldn.t/i").evaluateAll(els => els.filter(e => e.getBoundingClientRect().width > 0).map(e => (e.innerText || "").trim().slice(0, 160)))).filter(Boolean).slice(0, 8);

  async function step(id, what, work) {
    const file = `${mode}${arg("--empty") ? "-empty" : ""}${arg("--squeeze") ? `-squeeze-${arg("--squeeze")}` : ""}-${id}${TAG}.png`; const entry = { id, what, shot: file };
    const errorsBefore = consoleErrors.length;
    try { Object.assign(entry, (await work()) ?? {}); }
    catch (error) { entry.error = String(error.message ?? error).split("\n")[0].slice(0, 400); }
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(out, file) }).catch(e => { entry.shotError = String(e.message).slice(0, 200); });
    entry.url = page.url().replace(ORIGIN, "");
    entry.errorText = await errorText().catch(() => []);
    entry.consoleErrors = [...new Set(consoleErrors.slice(errorsBefore))].slice(0, 6);
    for (const h of Object.values(hosts)) { const crashes = daemonCrashes(await fs.readFile(h.logFile, "utf8").catch(() => "")); if (crashes.length) entry[`crashes_${h.name}`] = crashes.slice(-3); }
    summary.steps.push(entry); log(JSON.stringify(entry));
    return entry;
  }
  const settle = (ms = 4000) => page.waitForTimeout(ms);
  const closeSheets = async () => { await page.getByRole("button", { name: "Close", exact: true }).last().click({ timeout: 1500 }).catch(() => {}); };
  const goHome = async serverId => { await page.goto(homeUrl(ORIGIN, serverId)); await closeSheets(); await settle(6000); };
  const homeList = async () => {
    const search = page.getByRole("textbox", { name: /Search/ }).first();
    const box = await search.boundingBox({ timeout: 10_000 }).catch(() => null);
    // The strip's text carries Home's Needs-you number (invariant 402: one number over every host).
    const strip = await page.getByRole("toolbar", { name: "Status", exact: true }).first().innerText({ timeout: 3000 }).catch(() => null);
    return { onHome: !!box, strip: strip?.replace(/\s+/g, " ") ?? null, home: box ? await listedIn(page, { left: box.x - 40, right: VIEWPORT.width }) : null, paseoSidebar: await listedIn(page, await sidebarRegion()) };
  };
  // Catch up on a host's route: how many cards its deck deals, and which seeded titles it shows.
  const catchUp = async serverId => {
    await page.goto(`${homeUrl(ORIGIN, serverId)}?param.view=catchup&param.n=${Date.now()}`); await closeSheets(); await settle(5000);
    const text = (await page.locator("body").innerText({ timeout: 5000 }).catch(() => "")).replace(/\s+/g, " ");
    return { deck: text.match(/\b\d+ of \d+\b/)?.[0] ?? null, nothingNeeds: /Nothing needs you/i.test(text), catchUp: await listedIn(page, { left: 0, right: VIEWPORT.width }) };
  };
  const pickSidebarView = async () => {
    await page.goto(`${ORIGIN}/settings/sidebar`); await settle(3000);
    await page.getByText("Default view", { exact: true }).first().click({ timeout: 15_000 });
    await settle(800);
    const options = await page.getByText(/^Follow-up: Needs you/).filter({ visible: true }).allInnerTexts();
    const menu = await page.getByRole("menuitem").filter({ visible: true }).allInnerTexts().catch(() => []);
    await page.getByText("Follow-up: Needs you", { exact: true }).filter({ visible: true }).last().click({ timeout: 10_000 });
    await settle(1000);
    return { viewOptions: options.length, menu: menu.map(t => t.trim()).filter(Boolean) };
  };
  // Phones: the sidebar is Paseo's drawer, opened from its menu button.
  // A plugin screen shows a back arrow, not the menu button: from one, go to Paseo's main page and open the drawer there.
  const openDrawer = async () => { if (!PHONE) return;
    const view = page.getByTestId("plugin-sidebar-view").first();
    if (await view.isVisible().catch(() => false)) return;
    let menu = page.getByRole("button", { name: /sidebar|menu|navigation/i }).first();
    if (!(await menu.isVisible().catch(() => false))) { await page.goto(ORIGIN); await closeSheets(); await settle(4000); menu = page.getByRole("button", { name: /sidebar|menu|navigation/i }).first(); }
    if (await menu.isVisible().catch(() => false)) await menu.click({ timeout: 5000 }).catch(() => {});
    else await page.mouse.click(34, 36); // Paseo's phone header: the menu glyph sits top left
    await settle(1500); };
  // --squeeze auto|short|zero: the sidebar view's frame with no definite height (auto), a very short one (120px) or none (1px), as a
  // desktop app's sidebar may give it; what the view draws must still be one list, nothing drawn over anything.
  const SQUEEZE = arg("--squeeze");
  const squeeze = async () => { if (!SQUEEZE) return; await page.evaluate(how => {
    const el = document.querySelector('[data-testid="plugin-sidebar-view"]'); if (!el) return;
    el.style.flex = "none"; el.style.height = how === "short" ? "120px" : how === "zero" ? "1px" : "auto"; el.style.overflow = "visible";
  }, SQUEEZE); await settle(800); };
  // Visible texts in the view drawn over one another: what #627's stacked host headers looked like.
  const overlaps = async view => view.evaluate(root => {
    const boxes = [...root.querySelectorAll("div, span")].filter(e => e.childElementCount === 0 && (e.textContent || "").trim())
      .map(e => ({ t: e.textContent.trim().slice(0, 40), r: e.getBoundingClientRect() })).filter(b => b.r.width > 0 && b.r.height > 0);
    const out = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].r, b = boxes[j].r;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 4 && h > Math.min(a.height, b.height) * 0.5) out.push([boxes[i].t, boxes[j].t]);
    }
    return out.slice(0, 10);
  });
  const viewList = async () => {
    await squeeze();
    const view = page.getByTestId("plugin-sidebar-view").first();
    const present = await view.isVisible().catch(() => false);
    const box = present ? await view.boundingBox().catch(() => null) : null;
    return { sidebarView: present, listed: present ? await listedIn(view) : null, viewHeight: box?.height ?? null,
      hostHeaders: present ? await view.getByText(/^host-[ab]$/).count().catch(() => 0) : null, overlaps: present ? await overlaps(view).catch(e => String(e)) : null };
  };
  // Opens a workspace by its title in whatever sidebar shows; when that sidebar doesn't list it (the sidebar view lists
  // only one host's Follow-up workspaces), it goes to the workspace's route and says so.
  const openSidebarTitle = async title => {
    const view = page.getByTestId("plugin-sidebar-view").first();
    const scope = (await view.isVisible().catch(() => false)) ? view : page;
    const row = scope.getByText(title).first();
    if (await row.isVisible().catch(() => false)) { await row.click({ timeout: 15_000 }); await settle(5000); return { via: "sidebar" }; }
    const ws = Object.values(hosts).flatMap(h => h.workspaces.map(w => ({ ...w, serverId: h.serverId }))).find(w => w.title === title);
    await page.goto(`${ORIGIN}/h/${ws.serverId}/workspace/${ws.workspaceId}`); await settle(6000);
    return { via: "route (not in the sidebar)" };
  };
  const openSidePanel = async () => {
    await page.keyboard.press("Control+k"); await page.keyboard.type("Follow-up: open in the side panel");
    const item = page.getByText("Follow-up: open in the side panel").first();
    const found = await item.waitFor({ timeout: 8000 }).then(() => true, () => false);
    if (found) await page.keyboard.press("Enter"); else await page.keyboard.press("Escape");
    await settle(5000);
    return { commandFound: found };
  };
  const [bQuestion] = SEED.b; const bTitle = bQuestion?.title ?? TITLES.a[0];
  const bQ1 = async () => (await readState(hosts.b))?.workspaces?.find(w => w.id === hosts.b.workspaces[0].workspaceId)?.questions?.find(q => q.id === "Q1") ?? null;
  const aQ1 = async () => (await readState(hosts.a))?.workspaces?.find(w => w.id === hosts.a.workspaces[0].workspaceId)?.questions?.find(q => q.id === "Q1") ?? null;

  await page.goto(ORIGIN); await closeSheets(); await settle(8000);
  summary.registryAfterLoad = await page.evaluate(key => { try { return JSON.parse(localStorage.getItem(key) ?? "null")?.map(h => ({ serverId: h.serverId, label: h.label, connections: h.connections?.map(c => c.endpoint ?? c.type) })); } catch { return "unreadable"; } }, REGISTRY_KEY);

  if (mode === "both") {
    // 1. Home on A, Home on B's route, Paseo's own sidebar.
    await step("1a-home-host-a", "Follow-up Home on host A's route", async () => { await goHome(hosts.a.serverId); return await homeList(); });
    await step("1b-home-host-b", "Follow-up Home on host B's route (/h/<B>/plugin/follow-up/...)", async () => { await goHome(hosts.b.serverId); return await homeList(); });
    await step("1d-catch-up-host-a", "Catch up on host A's route", async () => catchUp(hosts.a.serverId));
    await step("1e-catch-up-host-b", "Catch up on host B's route", async () => catchUp(hosts.b.serverId));
    await step("1c-paseo-sidebar", "Paseo's own workspace sidebar (default view)", async () => { await page.goto(ORIGIN); await closeSheets(); await settle(6000); return { paseoSidebar: await listedIn(page, await sidebarRegion()) }; });
    // 2. The "Follow-up: Needs you" sidebar view.
    await step("2-sidebar-view", "Sidebar view picker → Follow-up: Needs you, on Home (host A)", async () => { const picked = await pickSidebarView(); await goHome(hosts.a.serverId); await openDrawer(); return { ...picked, ...(await viewList()) }; });
    // 3. A host-B workspace from the sidebar view, then its Follow-up side panel.
    await step("3a-host-b-workspace", `Host B's "${bTitle}" opened from the sidebar view`, async () => ({ ...(await openSidebarTitle(bTitle)), onHostB: page.url().includes(hosts.b.serverId) }));
    await step("3b-host-b-panel", `Follow-up side panel on host B's "${bTitle}"`, async () => { const r = await openSidePanel(); const panelText = (await page.locator("text=/Needs you|Default for new accounts|Only mentions/").allInnerTexts().catch(() => [])).slice(0, 6); return { ...r, onHostB: page.url().includes(hosts.b.serverId), panelText }; });
    // 4. Answer B's question from where it shows; read back from both hosts' plugin-data.
    await step("4-answer-host-b", "Answer host B's Q1 (Only mentions) from the UI", async () => {
      const tried = [];
      const chip = async (where) => {
        const scope = where === "view" ? page.getByTestId("plugin-sidebar-view").first() : page;
        const option = scope.getByRole("button", { name: /Only mentions/ }).filter({ visible: true }).first();
        if (!(await option.count())) { tried.push(`${where}: no "Only mentions" button`); return false; }
        await option.click({ timeout: 5000 }); tried.push(`${where}: clicked "Only mentions"`);
        const send = page.getByRole("button", { name: /^Send/ }).filter({ visible: true }).first();
        if (await send.count()) { await send.click({ timeout: 5000 }).catch(() => {}); tried.push(`${where}: clicked Send`); }
        return true;
      };
      let clicked = await chip("page");
      if (!clicked) { await goHome(hosts.b.serverId); clicked = await chip("home-b"); }
      if (!clicked) { await goHome(hosts.a.serverId); clicked = await chip("view"); }
      const landed = await waitUntil("B's Q1 answer", async () => (await bQ1())?.answer ?? null, { baseMs: 15_000 }).catch(() => null);
      return { tried, answerOnB: landed, aQ1Answer: (await aQ1())?.answer ?? null };
    });
    // 5. B stopped, then started again.
    await stopDaemon(hosts.b);
    await step("5a-home-b-stopped", "Home on host A with host B stopped", async () => { await goHome(hosts.a.serverId); await settle(5000); return await homeList(); });
    // An unreachable host's section says so, never that it has no workspaces (app-wide-surfaces-cover-every-host).
    await step("5a2-catch-up-b-stopped", "Catch up on host A with host B stopped", async () => catchUp(hosts.a.serverId));
    await step("5b-view-b-stopped", "Sidebar view with host B stopped", async () => {
      const view = page.getByTestId("plugin-sidebar-view").first();
      const said = async re => (await view.locator(`text=${re}`).count().catch(() => 0)) > 0;
      await openDrawer();
      return { ...(await viewList()), saysUnreachable: await said("/Can.t reach (this host right now|host-b)/"), saysEmpty: await said("/No workspaces on this host/") };
    });
    await step("5c-home-b-route-stopped", "Home on host B's route with host B stopped", async () => { await goHome(hosts.b.serverId); return await homeList(); });
    await startDaemon(hosts.b); await connect(hosts.b);
    await step("5d-home-b-restarted", "Home on host A after host B started again (30 s)", async () => { await goHome(hosts.a.serverId); await settle(30_000); return await homeList(); });
    await step("5e-view-b-restarted", "Sidebar view after host B started again", async () => viewList());
  } else {
    // 6. Only one host has Follow-up.
    const fu = hosts[withFollowUp[0]];
    await step("6a-home", `Follow-up Home on host ${fu.name}'s route (the only host with Follow-up)`, async () => { await goHome(fu.serverId); return await homeList(); });
    await step("6a3-catch-up", `Catch up on host ${fu.name}'s route`, async () => catchUp(fu.serverId));
    if (mode === "b") await step("6a2-home-host-a-route", "Follow-up Home on host A's route (A has no Follow-up)", async () => { await goHome(hosts.a.serverId); return await homeList(); });
    await step("6b-sidebar-view", "Sidebar view picker → Follow-up: Needs you", async () => { const picked = await pickSidebarView(); await goHome(fu.serverId); await openDrawer(); return { ...picked, ...(await viewList()) }; });
    await step("6c-host-b-workspace", `Host B's "${bTitle}" workspace`, async () => ({ ...(await openSidebarTitle(bTitle)), onHostB: page.url().includes(hosts.b.serverId) }));
    await step("6d-host-b-panel", `Follow-up side panel on host B's "${bTitle}"`, async () => ({ ...(await openSidePanel()), onHostB: page.url().includes(hosts.b.serverId) }));
  }
  summary.consoleErrorCount = consoleErrors.length;
  const json = JSON.stringify(summary, null, 2);
  await fs.writeFile(join(out, `${mode}-summary.json`), json);
  console.log(json);
} finally {
  await browser?.close().catch(() => {});
  for (const h of Object.values(hosts)) await stopDaemon(h);
  if (!argv.includes("--keep")) await fs.rm(root, { recursive: true, force: true }); else log(`kept ${root}`);
}
