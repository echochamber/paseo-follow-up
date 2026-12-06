import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { TabLink } from "../shared/tab-showing";

/**
 * panel-drives-tab (invariant 278): while a workspace's Follow-up tab is on screen, Paseo's right sidebar `follow-up`
 * panel draws the new view's own column (Needs you, Resources, Cards, Agents, PRs, Tasks, as the wide tab draws it), a
 * press there opens the row in the tab's reader, the row the tab shows is highlighted, and the tab gives its reader the
 * whole width only while the panel's column reports itself on screen. 2026-12-06, the developer: "Showing in the tab"
 * wasted the sidebar.
 */
const src = (f: string) => readFile(join(import.meta.dirname, "..", f), "utf8");

test("278: the tab publishes what it shows; the panel's pick waits until a tab takes it, once", () => {
  const link = new TabLink<{ kind: string }>();
  let heard = 0; const off = link.subscribe(() => heard++);
  assert.equal(link.shows("ws-a"), null, "nothing published: nothing highlighted");
  assert.equal(link.reading("ws-a"), false, "no wide tab: the panel keeps its one line");
  link.publish("ws-a", "need:q1");
  assert.equal(link.reading("ws-a"), true, "a wide tab draws its reader");
  assert.equal(link.shows("ws-a"), "need:q1");
  assert.equal(link.shows("ws-b"), null, "per workspace");
  const before = heard; link.publish("ws-a", "need:q1");
  assert.equal(heard, before, "the same row again tells no one");
  link.pick("ws-a", "pr:142");
  const p = link.pending("ws-a")!;
  assert.equal(p.key, "pr:142");
  link.pick("ws-a", null, { kind: "prs-all" });
  const q = link.pending("ws-a")!;
  assert.deepEqual([q.key, q.open], [null, { kind: "prs-all" }], "a page with no row: the latest pick wins");
  link.take("ws-a", p);
  assert.ok(link.pending("ws-a"), "taking an older pick leaves the newer one");
  link.take("ws-a", q);
  assert.equal(link.pending("ws-a"), null, "taken once");
  link.forget("ws-a");
  assert.equal(link.shows("ws-a"), null, "a closed tab highlights nothing");
  assert.equal(link.reading("ws-a"), false, "a tab gone narrow or closed: no column in the panel");
  off();
});

test("278: the panel's column reuses the index, highlights the tab's row and sends picks; it answers no keys", async () => {
  const view = await src("client/view-r.tsx");
  assert.match(view, /if \(column\) \{/, "the panel's column mode");
  const col = view.slice(view.indexOf("if (column) {"), view.indexOf("// The tab: the reader, then the index"));
  assert.match(col, /<IndexList index=\{index\} selected=\{tabShows\}/, "the same IndexList, not a fork, with the tab's row selected");
  assert.match(col, /tabLink\.pick\(w\.id/, "a press opens the row in the tab's reader");
  assert.match(col, /testID="follow-up-panel-column"/);
  assert.doesNotMatch(view, /function ShowingColumn|function PanelColumn/, "no second column component");
  assert.match(view, /useReportColumnShowing\(w\.id, columnRoot, column\)/, "the column reports whether it is on screen");
  assert.match(view, /if \(Platform\.OS !== "web" \|\| column\) return;/, "the column leaves the keys to the tab beside it");
  assert.match(view, /useIndexRows\(w, theme, now, rows, wide \|\| column,/, "the column lists what the wide tab lists, so keys match");
});

test("278: the tab drops its column only while the panel's column is on screen, takes picks and publishes its row", async () => {
  const view = await src("client/view-r.tsx");
  assert.match(view, /const columnShown = useColumnShowing\(w\.id\) && tab;/, "unknown or hidden: the tab keeps its column");
  assert.match(view, /if \(wide && columnShown\) return [^\n]*\n[^\n]*\{top\}\n[^\n]*\{header\}\n[^\n]*\{reader\}/, "the reader takes the whole width");
  assert.match(view, /if \(tab\) tabLink\.publish\(w\.id, shownKey\)/, "the tab says which row its reader shows");
  assert.match(view, /tabLink\.take\(w\.id, tabPick\)/, "the tab takes the panel's pick");
  const panel = await src("client/panel.tsx");
  assert.match(panel, /const besideTab = props\.place === "panel" && !props\.layout\.compact && tabShowing;/, "phones and a panel without the tab: unchanged");
  assert.match(panel, /const beside = besideTab && newView && tabReading;/, "the column only while the tab draws its reader");
  assert.match(panel, /if \(besideTab && !beside\) return <ShowingInTab /, "a narrow tab draws only its index: never a second one in the panel");
  assert.match(panel, /useTabReading\(props\.workspaceId, props\.place === "panel"\)/, "only the panel listens; the tab never redraws on its own publish");
});
