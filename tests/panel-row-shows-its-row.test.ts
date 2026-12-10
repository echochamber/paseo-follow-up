// Invariant 387 `a-panel-row-tap-shows-its-row` (client/panel-row.ts). 2026-12-10, live QA of 2.8.0-beta.0: on the
// full-width Assistant page (`view=overseer`) a desktop tap on Your main tasks, Since yesterday, What's moving or an action
// item's workspace button did nothing: Home handed the panel its in-place select, and that page has no detail pane to
// show the selection. Every string here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { panelRowOpener } from "../client/panel-row";

const host = (alone: boolean, phone = false) => {
  const calls: string[] = [];
  const open = panelRowOpener({ alone, route: phone ? key => calls.push(`route ${key}`) : null, select: key => calls.push(`select ${key}`), openItem: key => calls.push(`openItem ${key}`) });
  return { open, calls };
};

test("Home's detail pane: a panel row selects in place, beside the list", () => {
  const h = host(false); h.open("ws:a1");
  assert.deepEqual(h.calls, ["select ws:a1"]);
});

test("the panel drawn alone (view=overseer) opens Home on the row: selecting there would draw nothing", () => {
  const h = host(true); h.open("ws:a1");
  assert.deepEqual(h.calls, ["openItem ws:a1"]);
});

test("a phone routes the row to its own screen wherever the panel is", () => {
  for (const alone of [false, true]) { const h = host(alone, true); h.open("ws:a1"); assert.deepEqual(h.calls, ["route ws:a1"]); }
});

test("Home hands the panel the opener, never its bare select, and the alone flag is the branch that draws the panel alone", () => {
  const src = readFileSync(new URL("../client/home.tsx", import.meta.url), "utf8");
  const tag = src.slice(src.indexOf("<OverseerPanel"), src.indexOf("/>", src.indexOf("<OverseerPanel")));
  assert.match(tag, /onRow=\{panelRow\}/, "the panel's onRow is the opener");
  assert.match(src, /panelRowOpener\(\{ alone: params\.view === "overseer"/, "alone is the view=overseer page");
  assert.match(src, /if \(params\.view === "overseer"\) return <View[^>]*>\s*\{panel\}/, "that page draws the panel with no detail pane");
  // The opener reaches an already-open Home: `at` makes the same row twice a second request (home.tsx's params.at effect).
  assert.match(src, /openItem!?\(key, \{ at: /);
  const index = readFileSync(new URL("../index.client.tsx", import.meta.url), "utf8");
  assert.match(index, /const openItem = [^\n]*extra\.at \? \{ at: extra\.at \}/, "openItem passes `at` through to Home");
});

// 2026-12-10, render of the fix: the day's message keeps the row keys it was built with (`ws:<id>`), and by the click the
// workspace's Home row was its agent's (`agent:<id>`), so Home got the key and drew nothing for it (the Assistant panel).
test("a row key that changed form since the message was built still finds its row", async () => {
  const { resolveRow } = await import("../client/panel-row");
  const row = { key: "agent:ag-7", agentId: "ag-7", workspaceId: "wk-3" };
  const byKey = new Map([[row.key, row]]);
  assert.equal(resolveRow(byKey, "ws:wk-3"), row, "a workspace key finds the workspace's row under its agent's key");
  assert.equal(resolveRow(byKey, "agent:ag-7"), row);
  assert.equal(resolveRow(byKey, "ws:wk-9"), null, "a workspace no row is about: nothing");
  assert.equal(resolveRow(byKey, null), null);
});

test("Home resolves its selection through resolveRow", () => {
  const home = readFileSync(new URL("../client/home.tsx", import.meta.url), "utf8");
  assert.match(home, /const resolve = \(key: string \| null\) => resolveRow\(model\.byKey, key\)/);
  assert.match(home, /const shownKey = current\?\.key \?\? selected;/);
  assert.match(home, /<HomeList [^>]*selectedKey=\{shownKey\}/, "the list marks the row the pane shows, not the stale key");
});
