import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { bundleStores, fakeHost, settle } from "./client-stores";
import { displayPreferences } from "../shared/display";
import { MODE } from "../shared/catch-up";
import { NEW_ICON, NEW_NAME } from "../shared/new-name";
import { ROW_ICONS, catchUpRowOn, countRow, followUpRowActive, ownedTitle } from "../shared/sidebar-rows";

/**
 * Invariant 332 (`sidebar-rows-live-in-one-card`) and 333 (`the-sidebar-count-shows-once`). The real client modules
 * run against a fake host that records the sidebar registrations (tests/client-stores.ts).
 */
const root = join(import.meta.dirname, "..");
const read = (f: string) => readFile(join(root, f), "utf8");

async function open() {
  const stores = await bundleStores();
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.parse("2026-11-25T10:00:00Z") });
  const host = fakeHost(true);
  const rows: { id: string; title: string; on: boolean }[] = [];
  host.client.addSidebarHeaderItem = (item: { id: string; title: string }) => { const r = { id: item.id, title: item.title, on: true }; rows.push(r); return () => { r.on = false; }; };
  const display = stores.contributeDisplay(host.client as never, { id: "follow-up-overview", title: "Follow-up", Component: () => null } as never);
  const key = { subscribe: () => () => undefined, label: () => null };
  const dispatch = stores.contributeNewRow(host.client as never, key as never, (() => undefined) as never);
  const catchUp = stores.contributeCatchUpRow(host.client as never, {} as never, "overview", () => undefined);
  const tick = async (ms: number) => { for (let t = 0; t < ms; t += 250) { mock.timers.tick(250); await settle(); } };
  await tick(500);
  const shown = (id: string) => rows.filter(r => r.id === id && r.on).length;
  const push = async (values: Record<string, unknown>) => { host.push("follow.display-feed", { status: "ready", revision: `r${Date.now()}`, values }); await tick(250); };
  const close = () => { catchUp(); dispatch(); display(); mock.timers.reset(); };
  return { rows, shown, push, close };
}

test("332: the Catch up row shows by default under an owned title, and an unreadable switch keeps it", { timeout: 60_000 }, async () => {
  const c = await open();
  try {
    assert.equal(c.shown("catch-up"), 1, "registered at start");
    assert.equal(c.rows.find(r => r.id === "catch-up")?.title, ownedTitle(MODE.name), "Paseo's Settings → Sidebar names the owner");
    assert.equal(c.rows.find(r => r.id === "new")?.title, `Follow-up: ${NEW_NAME}`);
    await c.push({});
    assert.equal(c.shown("catch-up"), 1, "a document without the field keeps the row (unknown is not off)");
  } finally { c.close(); }
});

test("332: each row's switch removes only its own row, live, and on brings back one", { timeout: 60_000 }, async () => {
  const c = await open();
  try {
    await c.push({ enable_catch_up_sidebar_row: false });
    assert.equal(c.shown("catch-up"), 0, "off: no Catch up row");
    assert.equal(c.shown("follow-up-overview"), 1, "Follow-up's row stays");
    assert.equal(c.shown("new"), 1, "Dispatch's row stays");
    await c.push({ enable_catch_up_sidebar_row: true });
    assert.equal(c.shown("catch-up"), 1, "on again: one row, never two");
    await c.push({ showSidebar: false, enable_catch_up_sidebar_row: true });
    assert.equal(c.shown("follow-up-overview"), 0, "Follow-up's row off");
    assert.equal(c.shown("catch-up"), 1, "Catch up is its own row: Home's off leaves it");
  } finally { c.close(); }
});

test("332: one Display field per row, on by default, so set_display reaches each", async () => {
  const d = displayPreferences.schema.parse({});
  assert.equal(d.showSidebar, true); assert.equal(d.enable_catch_up_sidebar_row, true); assert.equal(d.enable_new_sidebar_row, true);
  const mcp = await read("server/mcp.mjs");
  for (const f of ["showSidebar", "enable_catch_up_sidebar_row", "enable_new_sidebar_row"]) assert.match(mcp.split("\n").find(l => l.includes('["set_display"'))!, new RegExp(f), `set_display names ${f}`);
});

test("332: the three switches sit in one card, In the sidebar, and nowhere else in Chats & display", async () => {
  const display = await read("client/display.tsx");
  assert.match(display, /<SettingsSection title="In the sidebar"[^>]*>\s*<SidebarRowsCard /);
  assert.ok(!/label="Sidebar item"/.test(display), "the old lone switch is gone from Where it shows");
  const card = await read("client/sidebar-rows.tsx");
  for (const f of ["showSidebar", "enable_catch_up_sidebar_row", "enable_new_sidebar_row"]) assert.match(card, new RegExp(`save\\("${f}"`), `${f} has its switch in the card`);
  const entries = await read("shared/settings-index.mjs");
  for (const id of ["display.in-the-sidebar.follow-up", "display.in-the-sidebar.catch-up", "display.in-the-sidebar.dispatch"]) assert.ok(entries.includes(id), `Settings search finds ${id}`);
});

test("332: Dispatch has one plain icon, on every Dispatch surface and on no other", async () => {
  assert.equal(ROW_ICONS.dispatch, NEW_ICON);
  for (const taken of ["Send", "Plus", "ListPlus", "SquarePen"]) assert.notEqual(NEW_ICON, taken, `${taken} is another thing's icon`);
  for (const metaphor of ["Pickaxe", "Hammer", "Wand", "WandSparkles", "Rocket", "Sparkles"]) assert.notEqual(NEW_ICON, metaphor, "a plain shape, never a metaphor");
  const files = ["index.client.tsx", ...(await readdir(join(root, "client"))).filter(f => /\.tsx?$/.test(f)).map(f => `client/${f}`),
    ...(await readdir(join(root, "shared"))).filter(f => /\.ts$/.test(f) && f !== "new-name.ts").map(f => `shared/${f}`),
    ...(await readdir(join(root, "server"))).filter(f => /\.(ts|mjs)$/.test(f) && !f.endsWith("-source.ts")).map(f => `server/${f}`)];
  const literal: string[] = [];
  for (const f of files) if ((await read(f)).includes(`"${NEW_ICON}"`)) literal.push(f);
  assert.deepEqual(literal, [], `${NEW_ICON} is spelled once, as NEW_ICON in shared/new-name.ts`);
  // Every Dispatch surface draws it: the row, Home's three buttons, ⌘K and its Settings tab.
  assert.match(await read("client/new-entry.tsx"), /icon=\{ROW_ICONS\.dispatch\}/);
  const home = await read("client/home.tsx");
  assert.equal((home.match(/icon=\{NEW_ICON\} (title|label)=\{NEW_NAME\}/g) ?? []).length, 3, "Home's Dispatch buttons");
  assert.ok(!/icon="Plus" (title|label)=\{NEW_NAME\}/.test(home), "no Dispatch button on Plus");
  assert.match(await read("index.client.tsx"), /id: "follow-up-new"[^\n]*icon: NEW_ICON/, "⌘K");
  assert.match(await read("shared/settings-nav.ts"), /id: "new", title: NEW_WORK, icon: NEW_ICON/, "its Settings tab");
});

test("333: the count shows once, on Catch up while its row is on, else on Follow-up's", async () => {
  assert.equal(countRow({ home: true, catchUp: true }), "catchUp");
  assert.equal(countRow({ home: true, catchUp: false }), "home");
  assert.equal(countRow({ home: false, catchUp: true }), "catchUp");
  assert.equal(countRow({ home: false, catchUp: false }), null);
  assert.equal(catchUpRowOn(null), true, "unread: on");
  assert.equal(catchUpRowOn({}), true);
  assert.equal(catchUpRowOn({ enable_catch_up_sidebar_row: false }), false);
  const live = await read("client/live.tsx");
  assert.match(live, /const shown = count > 0 && !inSidebarView && !catchUpRowOn\(display\);/, "Follow-up's row yields the count to Catch up");
  const card = await read("client/sidebar-rows.tsx");
  assert.match(card, /function FollowCatchUpRow[\s\S]*?useHomeCounts\(sources\)\.needs/, "Catch up counts what Follow-up's row counted");
  assert.match(card, /function CountedPreview[\s\S]*?useHomeCounts\(sources\)\.needs/, "Settings' picture shows the sidebar's own count");
  assert.ok(!/share\.data\?\.rows/.test(await read("client/display.tsx")), "never the inbox's row count, which counts what the sidebar doesn't");
});

test("332: one row lit at a time: Catch up's view lights Catch up's row, not Follow-up's, while that row is on", async () => {
  const catchUp = { screenId: "overview", params: { view: "catchup" } };
  assert.equal(followUpRowActive(catchUp, "overview", true), false, "Catch up open: only its own row is lit");
  assert.equal(followUpRowActive(catchUp, "overview", false), true, "no Catch up row: Follow-up's row stands for it");
  assert.equal(followUpRowActive({ screenId: "overview", params: { section: "needs" } }, "overview", true), true, "Home lights Follow-up's row");
  assert.equal(followUpRowActive({ screenId: "settings" }, "overview", true), false);
  assert.match(await read("client/live.tsx"), /active=\{followUpRowActive\(currentScreen, screenId, catchUpRowOn\(display\)\)\}/);
});

test("332: every row Follow-up registers in the sidebar is in the one card, under an owned title", async () => {
  const rows = ((await import("../shared/sidebar-rows")) as { SIDEBAR_CARD_ROWS?: readonly { id: string; field: string }[] }).SIDEBAR_CARD_ROWS ?? [];
  const files = (await readdir(join(root, "client"))).filter(f => /\.tsx?$/.test(f)).map(f => `client/${f}`);
  const registered: { id: string; title: string; file: string }[] = [];
  for (const f of files) for (const m of (await read(f)).matchAll(/addSidebarHeaderItem\(\{ id: "([^"]+)", title: ([^,]+),/g)) registered.push({ id: m[1]!, title: m[2]!, file: f });
  assert.ok(registered.length >= 3, `the scan finds the rows: ${registered.map(r => r.id).join(", ")}`);
  const card = new Map(rows.map(r => [r.id, r.field]));
  for (const r of registered) {
    assert.ok(card.has(r.id), `the "${r.id}" row (${r.file}) is in the sidebar but not in Settings → Chats & display → In the sidebar`);
    assert.match(r.title, /^ownedTitle\(/, `the "${r.id}" row's title names Follow-up in Paseo's Settings → Sidebar`);
  }
  assert.ok(card.has("follow-up-overview"), "Follow-up's own row (registered by index.client.tsx) is in the card");
  const src = await read("client/sidebar-rows.tsx");
  for (const [id, field] of card) assert.ok(src.includes(`save("${field}"`), `the card has a switch for "${id}" (${field})`);
});
