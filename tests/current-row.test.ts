// the-current-row-is-always-drawn and the-current-row-is-always-findable. 2026-12-08, the developer: "Sometimes I have
// a hard time finding where the workspace that I'm currently in, is in the sidebar". The list (Home's and the sidebar
// view's) draws the current row through a closed group, a closed project, a Quiet fold, a page, Updates' cap and the
// backlog line, and quietly where it would sit when Display's filters hide it; the edge marker says which way it is.
import test from "node:test";
import assert from "node:assert/strict";
import { listEntries, QUIET_PAGE, type Entry, type ListEntriesInput } from "../shared/list-entries";
import { GROUP_TITLE, type HomeGroupId, type HomeModel, type Workstream } from "../shared/home";
import { arrangeHome, DEFAULT_HOME_VIEW, type ArrangedHome } from "../shared/home-arrange";
import { currentIndex, currentSide, mayReveal, sideOfBox } from "../shared/current-row";

const ws = (n: string, group: HomeGroupId, extra: Partial<Workstream> = {}): Workstream => ({
  key: `ws:${n}`, agentId: null, workspaceId: n, title: `acme-${n}`, agent: null, project: "app", group, tier: null, icon: "Circle", tone: "muted",
  line: "", word: null, badges: [], pr: null, at: null, readyToArchive: false, sig: n, ...extra,
} as Workstream);
const modelOf = (rows: Workstream[]): HomeModel => {
  const ids = [...new Set(rows.map(r => r.group))];
  return { groups: ids.map(id => ({ id, title: GROUP_TITLE[id], items: rows.filter(r => r.group === id) })), byKey: new Map(rows.map(r => [r.key, r])) } as unknown as HomeModel;
};
const base = (model: HomeModel, patch: Partial<ListEntriesInput> = {}): ListEntriesInput => ({ model, closed: new Set(), openProjects: new Set(), pages: {}, briefLine: undefined,
  results: null, hits: null, filter: null, overseer: false, touch: false, afterNeeds: false, ...patch });
const rows = (out: Entry[]) => out.filter((e): e is Extract<Entry, { type: "row" }> => e.type === "row");
const keys = (out: Entry[]) => out.map(e => e.key);

const waiting = Array.from({ length: 6 }, (_, i) => ws(`w${i}`, "waiting"));
const quiet = Array.from({ length: QUIET_PAGE + 5 }, (_, i) => ws(`q${i}`, "quiet", { project: i % 2 ? "web" : "app" }));
const model = modelOf([ws("n0", "needs"), ...waiting, ...quiet]);

test("a closed group still draws the current row, right under its header", () => {
  const out = listEntries(base(model, { closed: new Set(["waiting"]), current: "ws:w3" }));
  const head = keys(out).indexOf("h:waiting");
  assert.equal(out[head + 1].key, "ws:w3");
  assert.equal(rows(out).find(r => r.key === "ws:w3")?.here, "folded");
  assert.equal(rows(out).filter(r => r.s.group === "waiting").length, 1, "only the current row, not the group");
  assert.equal((out[head] as { count: number }).count, 6, "the header's count is unchanged");
});

test("a closed Quiet fold and a row past its page draw the current row", () => {
  const q = quiet[3];
  const folded = listEntries(base(model, { current: q.key }));
  const fold = keys(folded).indexOf(`f:${q.project}`);
  assert.equal(folded[fold + 1].key, q.key);
  const many = modelOf([...Array.from({ length: QUIET_PAGE + 3 }, (_, i) => ws(`p${i}`, "quiet"))]);
  const last = [...many.byKey.values()].at(-1)!;
  const paged = listEntries(base(many, { openProjects: new Set(["app"]), current: last.key }));
  const more = keys(paged).indexOf("m:app");
  assert.ok(more > 0 && paged[more - 1].key === last.key, "drawn just above Show more");
});

test("without a current row, or with it already drawn, nothing changes", () => {
  const plain = listEntries(base(model, { closed: new Set(["waiting"]) }));
  assert.deepEqual(keys(listEntries(base(model, { closed: new Set(["waiting"]), current: "ws:n0" }))), keys(plain));
  assert.deepEqual(keys(listEntries(base(model, { closed: new Set(["waiting"]), current: "ws:none" }))), keys(plain));
});

test("a search's results and a status filter list only what was asked for", () => {
  const filtered = listEntries(base(model, { filter: "needs", current: "ws:w2" }));
  assert.ok(!keys(filtered).includes("ws:w2"));
  const hits = new Map();
  const searched = listEntries(base(model, { hits, closed: new Set(["waiting"]), current: "ws:q1" }));
  assert.ok(!rows(searched).some(r => r.here));
});

test("Display's filters: the current row shows quietly among its group's rows, in the list's order", () => {
  const facts = (id: string) => ({ pinnedAt: null, labels: id === "w2" ? [] : ["blue"], background: false, branch: null });
  const view = { ...DEFAULT_HOME_VIEW, labels: ["blue"] };
  const arranged = arrangeHome(model, view, facts as never);
  const out = listEntries(base(model, { arranged, current: "ws:w2" }));
  const at = keys(out).indexOf("ws:w2");
  assert.equal(rows(out).find(r => r.key === "ws:w2")?.here, "filtered");
  assert.deepEqual([out[at - 1].key, out[at + 1].key], ["ws:w1", "ws:w3"], "where it would sit");
});

test("a filter that empties the current row's group draws a header that holds it, in Home's group order", () => {
  const facts = (id: string) => ({ pinnedAt: null, labels: id.startsWith("w") ? [] : ["blue"], background: false, branch: null });
  const arranged: ArrangedHome = arrangeHome(model, { ...DEFAULT_HOME_VIEW, labels: ["blue"] }, facts as never);
  const out = listEntries(base(model, { arranged, current: "ws:w4" }));
  const head = out.findIndex(e => e.key === "h:waiting");
  assert.ok(head >= 0);
  assert.equal((out[head] as { holds?: boolean }).holds, true);
  assert.equal(out[head + 1].key, "ws:w4");
  assert.ok(head > keys(out).indexOf("h:needs") && head < keys(out).indexOf("h:quiet"), "between Needs you and Quiet");
});

test("Grouping › Project: a closed project draws the current row under it", () => {
  const facts = () => ({ pinnedAt: null, labels: [], background: false, branch: null });
  const arranged = arrangeHome(model, { ...DEFAULT_HOME_VIEW, grouping: "project" }, facts as never);
  const out = listEntries(base(model, { arranged, closed: new Set(["project:web"]), current: quiet[1].key }));
  const head = keys(out).indexOf("h:project:web");
  assert.equal(out[head + 1].key, quiet[1].key);
  assert.equal(rows(out).filter(r => r.s.project === "web").length, 1);
});

test("the edge marker points at the current row; nothing before the list reports what it shows", () => {
  const data = [{ key: "a", type: "row" }, { key: "b", type: "row" }, { key: "c", type: "row" }, { key: "d", type: "row" }];
  assert.equal(currentIndex(data, "c"), 2);
  assert.equal(currentSide(data, "d", ["a", "b"]), "below");
  assert.equal(currentSide(data, "a", ["c", "d"]), "above");
  assert.equal(currentSide(data, "b", ["a", "b"]), null);
  assert.equal(currentSide(data, "b", []), null, "unknown is not off screen");
  assert.equal(currentSide(data, null, ["a"]), null);
  const results = [{ key: "r:ws:ws:x", type: "result", s: { key: "ws:x" } }];
  assert.equal(currentIndex(results, "ws:x"), 0, "a search result for it counts");
});

test("never-yank-a-list-being-scrolled: a switch scrolls only an untouched list to an off-screen row", () => {
  const o = { index: 5, visible: ["a"], key: "k", now: 10_000, ownScrollAt: 0, ownPickAt: 0, ownScrollMs: 2_000, ownPickMs: 1_000, measured: true };
  assert.equal(mayReveal(o), true);
  assert.equal(mayReveal({ ...o, ownScrollAt: 9_000 }), false, "scrolled a moment ago");
  assert.equal(mayReveal({ ...o, ownPickAt: 9_500 }), false, "picked in the list");
  assert.equal(mayReveal({ ...o, visible: ["k"] }), false, "already on screen");
  assert.equal(mayReveal({ ...o, measured: false }), false);
  assert.equal(mayReveal({ ...o, index: -1 }), false);
});

test("sideOfBox: a drawn row's box decides, inside, cut and past either edge", () => {
  const view = { top: 100, bottom: 500 };
  assert.equal(sideOfBox({ top: 200, bottom: 240 }, view), null, "inside");
  assert.equal(sideOfBox({ top: 470, bottom: 510 }, view), null, "30 of 40 inside");
  assert.equal(sideOfBox({ top: 485, bottom: 525 }, view), "below", "15 of 40 inside");
  assert.equal(sideOfBox({ top: 600, bottom: 640 }, view), "below");
  assert.equal(sideOfBox({ top: 20, bottom: 60 }, view), "above");
});

test("a filtered Quiet row sits under its own project's fold, never another project's", () => {
  const q = quiet.find(x => x.project === "app")!;
  const facts = (id: string) => ({ pinnedAt: null, labels: id === q.workspaceId ? [] : ["blue"], background: false, branch: null });
  const arranged = arrangeHome(model, { ...DEFAULT_HOME_VIEW, labels: ["blue"] }, facts as never);
  const out = listEntries(base(model, { arranged, openProjects: new Set(["app", "web"]), current: q.key }));
  const at = keys(out).indexOf(q.key);
  const owner = [...out.slice(0, at)].reverse().find(e => e.type === "fold");
  assert.equal(owner?.key, "f:app");
  // With its fold closed it sits right under the fold, like a folded row.
  const closed = listEntries(base(model, { arranged, current: q.key }));
  assert.equal(closed[keys(closed).indexOf("f:app") + 1].key, q.key);
});
