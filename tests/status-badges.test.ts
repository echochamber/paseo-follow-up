// The sidebar view's status badges (client/home-chrome.tsx StatusBadges, client/sidebar-view.tsx). 2026-11-29, the
// developer: "for the sidebar view, maybe show a small row above the Pinned workspaces, below the filter bar, of small
// badges for each status, displaying how many of each and giving an easy way to filter statuses". A badge is a
// shortcut into the one-group filter Home's strip already sets (HomeList's `filter`), never a second filter: its count
// is `arrangedCounts` (Display's filters applied, pinned rows in their group, raised issues in Needs you) and its tap
// lists exactly those rows.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement } from "react";
import { arrangeHome, arrangedCounts, DEFAULT_HOME_VIEW, type HomeView } from "../shared/home-arrange";
import { listEntries } from "../shared/list-entries";
import { GROUP_TITLE, HOME_GROUPS, type HomeGroupId, type HomeModel, type PaseoWorkspaceLite, type Workstream } from "../shared/home";

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, unknown> };
const { create, act } = await import("react-test-renderer" as string) as {
  create: (el: unknown) => { root: { findAll(f: (n: Node) => boolean): Node[] }; update(el: unknown): void };
  act: (f: () => Promise<void> | void) => Promise<void>;
};
const { StatusBadges } = await import("../client/home-chrome");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (id: string, group: Workstream["group"], project: string, extra: Partial<Workstream> = {}): Workstream =>
  ({ key: `ws:${id}`, agentId: null, workspaceId: id, title: `T ${id}`, agent: null, project, group, tier: null, icon: "Circle", tone: "muted", line: "", word: null, badges: [], pr: null, at: null, readyToArchive: false, sig: id, ...extra }) as Workstream;
const model = (rows: Workstream[], raised = 0): HomeModel => {
  const groups = HOME_GROUPS.map(id => ({ id, title: GROUP_TITLE[id], items: rows.filter(r => r.group === id) })).filter(g => g.items.length);
  return { groups, needs: rows.filter(r => r.group === "needs").length, byKey: new Map(rows.map(r => [r.key, r])), hold: null, sort: "priority", rankedAt: null, raised } as HomeModel;
};
const rows = [
  row("a", "needs", "acme/app"), row("b", "needs", "acme/api"), row("c", "needs", "acme/app"),
  row("d", "running", "acme/app"), row("e", "running", "acme/api"), row("f", "waiting", "acme/api"),
  row("g", "quiet", "acme/app"), row("h", "quiet", "acme/app"), row("i", "later", "acme/api"),
];
// a and d are pinned (Paseo's pins), f is a background workspace, h carries a label.
const facts = (id: string): PaseoWorkspaceLite => ({ id, name: id, project: null, activityAt: null,
  pinnedAt: id === "a" ? "2026-11-02T00:00:00Z" : id === "d" ? "2026-11-01T00:00:00Z" : null, labels: id === "h" ? ["infra"] : [], background: id === "f" } as PaseoWorkspaceLite);
const view = (patch: Partial<HomeView> = {}) => ({ ...DEFAULT_HOME_VIEW, ...patch });
const entries = (m: HomeModel, v: HomeView, filter: HomeGroupId | null) =>
  listEntries({ model: m, closed: new Set(), openProjects: new Set(["acme/app", "acme/api"]), pages: {}, briefLine: undefined, results: null, hits: null, filter, overseer: true, touch: false, afterNeeds: false, arranged: arrangeHome(m, v, facts) });
const shownRows = (es: ReturnType<typeof entries>) => es.filter(e => e.type === "row").map(e => (e as { s: Workstream }).s.workspaceId);

for (const [name, v] of [["no filters", view()], ["Show background on", view({ show_background: true })], ["a Project filter", view({ projects: ["acme/app"] })],
  ["a Labels filter", view({ labels: ["infra"] })], ["Grouping › Project", view({ grouping: "project" })]] as const) {
  test(`status badges: each count equals the rows its tap lists (${name})`, () => {
    const m = model(rows);
    const counts = arrangedCounts(m, arrangeHome(m, v, facts));
    for (const g of HOME_GROUPS) {
      const listed = shownRows(entries(m, v, g));
      assert.equal(counts[g], listed.length, `${g}: badge ${counts[g]}, list ${listed.length}`);
      assert.ok(listed.every(id => rows.find(r => r.workspaceId === id)!.group === g), `${g} lists only its own rows`);
    }
  });
}

test("status badges: a pinned row counts in its group and its tap lists it there; the background row stays hidden", () => {
  const m = model(rows);
  const counts = arrangedCounts(m, arrangeHome(m, view(), facts));
  assert.equal(counts.needs, 3, "a (pinned) counts in Needs you");
  assert.equal(counts.running, 2, "d (pinned) counts in Working");
  assert.equal(counts.waiting, 0, "f is a background workspace, hidden by Display, so not counted");
  assert.deepEqual(shownRows(entries(m, view(), "needs")), ["a", "b", "c"]);
  assert.deepEqual(shownRows(entries(m, view(), "waiting")), [], "the filter keeps Display's hiding");
});

test("status badges: raised issues count in Needs you, as its list draws them", () => {
  const m = model(rows, 2);
  assert.equal(arrangedCounts(m, arrangeHome(m, view(), facts)).needs, 5);
  const es = entries(m, view(), "needs");
  assert.ok(es.some(e => e.type === "raised"), "the raised rows are drawn under the filter");
});

test("status badges: clearing the filter brings back the whole list, Pinned and the Overseer on top", () => {
  const m = model(rows);
  const filtered = entries(m, view(), "running");
  assert.ok(!filtered.some(e => e.type === "overseer" || (e.type === "section" && e.title === "Pinned")), "filtered: one group only");
  const all = entries(m, view(), null);
  assert.equal(all[0]!.type, "section");
  assert.equal((all[0] as { title: string }).title, "Pinned");
  assert.ok(all.some(e => e.type === "overseer"));
  assert.equal(shownRows(all).length, 8, "every row but the background one");
});

test("status badges: a filtered group that empties says so instead of a blank list", () => {
  const m = model(rows.filter(r => r.group !== "later"));
  const es = entries(m, view(), "later");
  assert.deepEqual(es.map(e => e.type), ["label"]);
  assert.match((es[0] as { text: string }).text, /^Nothing in Later right now\.$/);
});

// ---------- the component ----------

const colors = new Proxy({}, { get: () => "#888888" });
const theme = { colors } as never;
const counts = (patch: Partial<Record<HomeGroupId, number>>) => ({ ...Object.fromEntries(HOME_GROUPS.map(g => [g, 0])), archivable: 0, ...patch }) as never;
// The outermost element per badge (Follow-up's Pressable wraps the host one, which carries the same props).
const badges = (r: { root: { findAll(f: (n: Node) => boolean): Node[] } }) => {
  const seen = new Set<unknown>();
  return r.root.findAll(n => typeof n.props.testID === "string" && (n.props.testID as string).startsWith("follow-up-status-badge-") && typeof n.props.onPress === "function")
    .filter(n => !seen.has(n.props.testID) && !!seen.add(n.props.testID));
};

test("status badges: one badge per group with rows, in list order, zero counts hidden, accessible labels", async () => {
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(createElement(StatusBadges as never, { theme, counts: counts({ needs: 30, running: 10, quiet: 4 }), filter: null, onFilter: () => {}, touch: false } as never)); });
  assert.deepEqual(badges(r).map(b => b.props.accessibilityLabel), ["30 Needs you. Show only these", "10 Working. Show only these", "4 Quiet. Show only these"]);
  const bar = r.root.findAll(n => typeof n.type === "string" && n.props.accessibilityLabel === "Filter by status")[0];
  assert.ok(bar, "a toolbar named Filter by status");
  assert.equal((Object.assign({}, ...[bar!.props.style].flat(Infinity).filter(Boolean)) as Record<string, unknown>).flexWrap, "wrap", "wraps in the narrow sidebar, never scrolls sideways");
});

test("status badges: tap filters, tap again clears; the filtered badge stays at zero so it can be cleared", async () => {
  const picks: (HomeGroupId | null)[] = [];
  const el = (filter: HomeGroupId | null, c: never) => createElement(StatusBadges as never, { theme, counts: c, filter, onFilter: (g: HomeGroupId | null) => picks.push(g), touch: true } as never);
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(el(null, counts({ needs: 3, running: 2 }))); });
  await act(() => { (badges(r)[1]!.props.onPress as () => void)(); });
  assert.deepEqual(picks, ["running"], "a tap filters to that group");
  await act(() => { r.update(el("running", counts({ needs: 3, running: 2 }))); });
  const on = badges(r)[1]!;
  assert.deepEqual(on.props.accessibilityState, { selected: true });
  assert.equal(on.props.accessibilityLabel, "2 Working. Showing only these; press to show all");
  await act(() => { (on.props.onPress as () => void)(); });
  assert.deepEqual(picks, ["running", null], "a second tap shows everything again");
  await act(() => { r.update(el("running", counts({ needs: 3 }))); });
  assert.deepEqual(badges(r).map(b => b.props.testID), ["follow-up-status-badge-needs", "follow-up-status-badge-running"], "the badge on stays while its group is empty");
  await act(() => { r.update(el(null, counts({}))); });
  assert.equal(badges(r).length, 0, "nothing to count: no row at all");
});

// ---------- one row on a phone (2.7.0 polish) ----------
// 2026-12-06, the developer on beta.24's phone sidebar: under "Filter workspaces" the six badges wrapped to two rows
// with a big gap, about a fifth of the screen before the first workspace. "vertical space is very important… make it
// smaller, also the spacing between the badges rows, and also make them fit in one row?" On a phone the badges are one
// row that scrolls sideways under an edge fade (nothing-hides-past-the-edge's visible sign of more), each a smaller
// pill in a 44 touch box; the desktop sidebar still wraps.
const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean)) as Record<string, number | string>;
const six = counts({ needs: 12, updates: 3, older: 5, running: 4, waiting: 2, quiet: 9 });
const phone = async (filter: HomeGroupId | null = null, c = six) => {
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(createElement(StatusBadges as never, { theme, counts: c, filter, onFilter: () => {}, touch: true } as never)); });
  return r;
};
const scroller = (r: ReturnType<typeof create>) => r.root.findAll(n => n.type === "ScrollView" && !!n.props.horizontal);
const fades = (r: ReturnType<typeof create>) => r.root.findAll(n => typeof n.type === "string" && typeof n.props.testID === "string" && (n.props.testID as string).startsWith("follow-up-status-badges-fade-")).map(n => n.props.testID as string).sort();

test("status badges on a phone: one row in a sideways scroller, Needs you first, list order kept", async () => {
  const r = await phone();
  const s = scroller(r);
  assert.equal(s.length, 1, "one sideways scroller");
  assert.notEqual(flat(s[0]!.props.contentContainerStyle).flexWrap, "wrap", "its badges never wrap onto a second row");
  assert.equal(flat(s[0]!.props.contentContainerStyle).flexDirection, "row");
  assert.equal(flat(s[0]!.props.contentContainerStyle).columnGap, 4, "compact spacing fits more badges before the fade");
  assert.deepEqual(badges(r).map(b => b.props.testID), ["needs", "updates", "older", "running", "waiting", "quiet"].map(g => `follow-up-status-badge-${g}`));
  // Zero counts stay hidden, as before.
  assert.ok(!badges(r).some(b => b.props.testID === "follow-up-status-badge-sending" || b.props.testID === "follow-up-status-badge-later"));
});

test("status badges on a phone: a smaller pill in a 44 touch box", async () => {
  const r = await phone();
  for (const b of badges(r)) {
    const box = flat(typeof b.props.style === "function" ? (b.props.style as (s: object) => unknown)({}) : b.props.style);
    const pill = r.root.findAll(n => n.type === "View" && n.props.testID === `${b.props.testID}-pill`)[0];
    assert.ok(pill, `${b.props.testID} draws its pill`);
    const h = flat(pill!.props.style).height as number;
    assert.equal(flat(pill!.props.style).paddingHorizontal, 8, "trim the phone pill's side padding");
    assert.ok(h <= 24, `the pill is smaller than beta.24's 28 (${h})`);
    assert.ok(h + 2 * (box.paddingVertical as number) >= 44, `the touch box is 44 tall (${h} + 2 × ${box.paddingVertical})`);
    assert.equal(box.paddingHorizontal ?? 0, 0, "the touch box never grows sideways into its neighbour");
    assert.equal(b.props.hitSlop, undefined, "no sideways hit slop on phones");
  }
});

test("status badges on a phone: the fade shows only on the side with more", async () => {
  const r = await phone();
  const s = () => scroller(r)[0]!;
  assert.deepEqual(fades(r), [], "nothing measured yet: no fade");
  await act(() => { (s().props.onLayout as (e: object) => void)({ nativeEvent: { layout: { width: 300, height: 44 } } }); });
  await act(() => { (s().props.onContentSizeChange as (w: number, h: number) => void)(520, 44); });
  assert.deepEqual(fades(r), ["follow-up-status-badges-fade-right"], "more past the right edge");
  await act(() => { (s().props.onScroll as (e: object) => void)({ nativeEvent: { contentOffset: { x: 100 } } }); });
  assert.deepEqual(fades(r), ["follow-up-status-badges-fade-left", "follow-up-status-badges-fade-right"], "mid-way: both edges");
  await act(() => { (s().props.onScroll as (e: object) => void)({ nativeEvent: { contentOffset: { x: 220 } } }); });
  assert.deepEqual(fades(r), ["follow-up-status-badges-fade-left"], "at the end: only what's behind");
  await act(() => { (s().props.onContentSizeChange as (w: number, h: number) => void)(280, 44); });
  await act(() => { (s().props.onScroll as (e: object) => void)({ nativeEvent: { contentOffset: { x: 0 } } }); });
  assert.deepEqual(fades(r), [], "everything fits: no fade");
});

test("status badges on the desktop sidebar: still wrap, no scroller", async () => {
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(createElement(StatusBadges as never, { theme, counts: six, filter: null, onFilter: () => {}, touch: false } as never)); });
  assert.equal(scroller(r).length, 0);
  assert.equal(flat(r.root.findAll(n => typeof n.type === "string" && n.props.accessibilityLabel === "Filter by status")[0]!.props.style).flexWrap, "wrap");
  for (const b of badges(r)) {
    const pill = flat((b.props.style as (s: object) => unknown)({}));
    assert.equal(pill.paddingHorizontal, 7, "desktop padding stays unchanged");
    assert.equal(pill.height, 20, "desktop height stays unchanged");
  }
});
