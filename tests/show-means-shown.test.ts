import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_HOME_VIEW, rowDetail, SHOW_ITEMS, type HomeView, type ShowItem } from "../shared/home-arrange";
import type { PaseoWorkspaceLite, Workstream } from "../shared/home";

/**
 * show-means-shown (invariant 368): every item Display › Show offers changes what a row draws, in every layout. Wide
 * Home rows used to ignore Branch, Project and Labels, so their checkmark moved and nothing else did.
 */
const row = { key: "ws:w1", agentId: null, workspaceId: "w1", title: "Tidy the parser", agent: null, project: "orchard/kiln", group: "waiting", tier: null, icon: "Circle", tone: "muted", line: "", word: null, badges: [],
  pr: { label: "#77", tone: "muted" }, at: null, readyToArchive: false, sig: "w1" } as unknown as Workstream;
const facts = (id: string) => id === "w1" ? { id, name: id, project: null, activityAt: null, branch: "lark/parser", labels: ["slate"] } as unknown as PaseoWorkspaceLite : undefined;
const view = (show: Partial<Record<ShowItem, boolean>>, patch: Partial<HomeView> = {}): HomeView => ({ ...DEFAULT_HOME_VIEW, ...patch, show: { ...Object.fromEntries(SHOW_ITEMS.map(k => [k, false])) as Record<ShowItem, boolean>, ...show } });
// What a row draws for a Show item: the detail line's fields, the PR chip (rail or line) and the time.
const drawn = (d: ReturnType<typeof rowDetail>) => ({ branch: d.branch, project: d.project, labels: d.labels.join(","), pr: d.pr, time: d.time, meta: d.meta });

test("every Show item changes a row in every layout: wide Home, the sidebar view, a phone", () => {
  for (const narrow of [false, true]) for (const k of SHOW_ITEMS) {
    const off = rowDetail(row, view({}), facts, narrow), on = rowDetail(row, view({ [k]: true }), facts, narrow);
    assert.notDeepEqual(drawn(on), drawn(off), `${narrow ? "narrow" : "wide"} row: Show › ${k} draws nothing`);
    assert.notEqual(on.sig, off.sig, `${narrow ? "narrow" : "wide"} row: Show › ${k} doesn't redraw the row`);
  }
});

test("a wide row's detail line carries Branch, Project and Labels; its PR stays on the rail", () => {
  const d = rowDetail(row, view({ project: true }), facts, false);
  assert.equal(d.project, "orchard/kiln");
  assert.ok(d.meta, "the wide row draws its detail line");
  assert.ok(!rowDetail(row, view({ pr: true }), facts, false).meta, "the PR alone draws no wide detail line: it is the rail's chip");
  assert.ok(rowDetail(row, view({ pr: true }), facts, true).meta, "a narrow row puts the PR on its detail line");
});

test("under Grouping › Project the section head names the project, so no row repeats it", () => {
  for (const narrow of [false, true]) assert.equal(rowDetail(row, view({ project: true }, { grouping: "project" }), facts, narrow).project, null);
});

test("the wide row draws the detail line under its first line", async () => {
  const src = await readFile(join(import.meta.dirname, "..", "client/home-list.tsx"), "utf8");
  const wide = src.slice(src.indexOf(": <View style={{ flex: 1, minWidth: 0, gap: 1, paddingVertical"), src.indexOf("{!touch && !dense && showTime && <RowTime"));
  assert.ok(wide.length > 0, "the wide row is found");
  assert.match(wide, /detail\?\.meta && <View[^>]*><MetaLine d=\{detail\} chips=\{\[\]\}/, "the wide row draws Paseo's detail line, without the rail's chips again");
});
