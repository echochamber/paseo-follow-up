// Focus mode (docs/needs-you.md#focus). Focus is Display's Project and Labels filter, named and carried to every count:
// Home's list, the sidebar view, the badge, Catch up's count and deck, "Sign off & next", the brief pane and Done while
// you were away. Two invariants:
// - focus-hides-nothing-silently (313): every Needs-you row is either kept by the focus or counted in "N need you
//   elsewhere", and every focused count (strip, badge, Catch up, the brief headline) reads only the kept rows.
// - focus-is-one-test (314): `focusKeeps` is the one rule; arrangeHome, the agent tools and any notification path
//   call it, so what pings is what the list keeps.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { activeLine, arrangeHome, arrangedCounts, DEFAULT_HOME_VIEW, type HomeView } from "../shared/home-arrange";
import { catchUpFocusLine, elsewhereText, focusedModel, focusKeeps, focusName, focusOf, focusWorkspaces, narrowParts, unfocused } from "../shared/focus";
import { briefPane, GROUP_TITLE, HOME_GROUPS, homeCounts, nextNeeds, type HomeModel, type PaseoWorkspaceLite, type Workstream } from "../shared/home";
import { deckCards } from "../shared/catch-up";
import { nextAfter, type InboxRow } from "../shared/inbox";

const row = (id: string, group: Workstream["group"], project: string, extra: Partial<Workstream> = {}): Workstream =>
  ({ key: `ws:${id}`, agentId: `ag-${id}`, workspaceId: id, title: `T ${id}`, agent: null, project, group, tier: 2, icon: "Circle", tone: "muted", line: "", word: null, badges: [], pr: null, at: null, readyToArchive: false, sig: id, ...extra }) as Workstream;
const model = (rows: Workstream[]): HomeModel => {
  const groups = HOME_GROUPS.map(id => ({ id, title: GROUP_TITLE[id], items: rows.filter(r => r.group === id) })).filter(g => g.items.length);
  return { groups, needs: rows.filter(r => r.group === "needs").length, running: rows.filter(r => r.group === "running").length, byKey: new Map(rows.map(r => [r.key, r])), hold: null, sort: "priority", rankedAt: null } as HomeModel;
};
// Two invented projects: app and web. b is pinned in web and needs you; e carries the label billing; w2 is background.
const rows = [
  row("a1", "needs", "app"), row("w1", "needs", "web"), row("b", "needs", "web"), row("a2", "running", "app"),
  row("w2", "needs", "web"), row("e", "waiting", "app"), row("a3", "quiet", "app"), row("w3", "running", "web"),
];
const facts = (id: string): PaseoWorkspaceLite => ({ id, name: id, project: rows.find(r => r.workspaceId === id)?.project ?? null, activityAt: null,
  pinnedAt: id === "b" ? "2026-11-02T00:00:00Z" : null, labels: id === "e" ? ["billing"] : [], background: id === "w2" } as PaseoWorkspaceLite);
const view = (patch: Partial<HomeView> = {}): HomeView => ({ ...DEFAULT_HOME_VIEW, ...patch });
const kept = (v: HomeView) => arrangeHome(model(rows), v, facts).byGroup.flatMap(g => g.items.map(s => s.workspaceId));

test("focus-is-one-test: projects and labels combine; Focus off keeps everything", () => {
  assert.equal(focusKeeps(view(), { project: "web" }), true);
  assert.equal(focusKeeps(view({ projects: ["app"] }), { project: "app" }), true);
  assert.equal(focusKeeps(view({ projects: ["app"] }), { project: "web" }), false);
  assert.equal(focusKeeps(view({ projects: ["app"] }), { project: null }), false, "a workspace with no project is outside a project focus");
  assert.equal(focusKeeps(view({ projects: ["app", "web"] }), { project: "web" }), true);
  assert.equal(focusKeeps(view({ projects: ["app"], labels: ["billing"] }), { project: "app", labels: ["billing"] }), true);
  assert.equal(focusKeeps(view({ projects: ["app"], labels: ["billing"] }), { project: "app", labels: [] }), false);
  assert.equal(focusKeeps(view({ labels: ["billing"] }), { project: "web", labels: ["billing"] }), true);
  assert.equal(focusKeeps(view({ projects: ["app"] }), undefined), false, "unknown facts are outside, as the list draws them");
});

test("focus-is-one-test: the list keeps exactly what focusKeeps keeps (the notification path's answer)", () => {
  for (const v of [view(), view({ projects: ["app"] }), view({ projects: ["web"] }), view({ labels: ["billing"] }), view({ projects: ["app"], labels: ["billing"] })]) {
    const listed = new Set(kept(v));
    for (const r of rows) {
      if (facts(r.workspaceId!).background) continue;
      assert.equal(listed.has(r.workspaceId), focusKeeps(v, facts(r.workspaceId!)), `${r.workspaceId} under ${focusName(v) || "off"}`);
    }
  }
});

test("focus-hides-nothing-silently: kept Needs you plus elsewhere is every Needs-you row Display shows", () => {
  const m = model(rows);
  const all = arrangedCounts(m, arrangeHome(m, view(), facts)).needs;
  for (const v of [view({ projects: ["app"] }), view({ projects: ["web"] }), view({ labels: ["billing"] }), view({ projects: ["app", "web"] })]) {
    const a = arrangeHome(m, v, facts);
    assert.equal(arrangedCounts(m, a).needs + a.outsideFocus, all, focusName(v));
  }
  const app = arrangeHome(m, view({ projects: ["app"] }), facts);
  assert.equal(app.outsideFocus, 2, "w1 and the pinned b; the background w2 is Show background's, not the focus's");
  assert.deepEqual(app.pinned, [], "a pin outside the focus is hidden with its row");
  assert.equal(arrangeHome(m, view(), facts).outsideFocus, 0, "Focus off hides nothing");
});

test("focus-hides-nothing-silently: the brief pane, Sign off & next and Catch up read only the focus", () => {
  const m = model(rows);
  const v = view({ projects: ["app"] });
  const a = arrangeHome(m, v, facts);
  const fm = focusedModel(m, a.byGroup, v);
  assert.equal(fm.needs, 1);
  assert.equal(fm.running, 1, "web's running workspace isn't counted under app");
  const pane = briefPane({ model: fm, rows: [], tracked: [], now: Date.parse("2026-12-02T10:00:00Z"), counts: arrangedCounts(m, a) });
  assert.match(pane.headline, /^Start with T a1\./);
  assert.doesNotMatch(pane.headline, /other thing/, "the count after the first ask is the focus's");
  assert.equal(nextNeeds(fm, "ws:a1"), null, "no next needs-you outside the focus");
  assert.equal(nextNeeds(m, "ws:a1")?.workspaceId, "w1", "unfocused, next would leave the focus");
  const deck = deckCards({ model: { groups: a.byGroup }, rows: [], items: () => [], answers: () => [] });
  assert.deepEqual(deck.map(c => c.s.workspaceId), ["a1"]);
  assert.equal(focusedModel(m, a.byGroup, view()), m, "Focus off: the model itself");
  assert.equal(homeCounts(fm).needs, 1);
});

test("Sign off & next from the Command Center and /ok next stay in the focus", () => {
  const flagged = (agentId: string, workspaceId: string): InboxRow => ({ agentId, workspaceId, title: agentId, workspaceTitle: workspaceId, status: "idle", needs: { since: "2026-12-02T09:00:00Z", reasons: [{ reason: "finished", at: "2026-12-02T09:00:00Z" }] } } as unknown as InboxRow);
  const inbox = [flagged("ag-a1", "a1"), flagged("ag-w1", "w1"), flagged("ag-z9", "z9")];
  const now = Date.parse("2026-12-02T10:00:00Z");
  const keep = (r: InboxRow) => focusKeeps(view({ projects: ["app"] }), r.workspaceId === "z9" ? { project: "app" } : facts(r.workspaceId!));
  assert.equal(nextAfter(inbox, "ag-a1", now, new Set(), keep)?.agentId, "ag-z9");
  assert.equal(nextAfter(inbox, "ag-a1", now)?.agentId, "ag-w1", "unfocused it would leave");
});

test("the focus line and Catch up's end say it plainly; End changes only the focus", () => {
  assert.deepEqual(narrowParts(view()), []);
  assert.deepEqual(narrowParts(view({ projects: ["app"] })), ["Focus: app"]);
  assert.deepEqual(narrowParts(view({ projects: ["app"], labels: ["billing"] })), ["Focus: app · billing"]);
  assert.equal(elsewhereText(1), "1 needs you elsewhere");
  assert.equal(elsewhereText(2), "2 need you elsewhere");
  assert.equal(catchUpFocusLine(view(), 3), null);
  assert.equal(catchUpFocusLine(view({ projects: ["app"] }), 2), "Focus: app. 2 more need you elsewhere, after the focus.");
  assert.equal(catchUpFocusLine(view({ projects: ["app"] }), 0), "Focus: app.");
  const v = view({ projects: ["app"], grouping: "project", show_background: true });
  assert.deepEqual(unfocused(v), { ...v, projects: [], labels: [] });
  assert.equal(focusOf(view()), null);
  assert.deepEqual(focusOf(view({ projects: ["app"] })), { projects: ["app"], labels: [], name: "app" });
});

test("Focus and the Active filter share one line: Focus first, Active's own hidden count, one Needs-you count", () => {
  // Display → Active (invariant 294) joins the focus line as a part; it never hides Needs you, so "elsewhere" stays the focus's.
  assert.equal(activeLine("any", 4), null);
  assert.equal(activeLine("7", 0), "Active in the last week");
  assert.deepEqual(narrowParts(view(), activeLine("7", 3)), ["Active in the last week · 3 hidden"]);
  assert.deepEqual(narrowParts(view({ projects: ["app"] }), activeLine("1", 2)), ["Focus: app", "Active in the last day · 2 hidden"]);
  const old = (id: string, group: Workstream["group"], project: string) => row(id, group, project, { activeAt: "2026-10-01T00:00:00Z" } as Partial<Workstream>);
  const m = model([old("q1", "quiet", "app"), old("q2", "quiet", "web"), old("n1", "needs", "web"), row("n2", "needs", "app", { activeAt: "2026-11-30T00:00:00Z" } as Partial<Workstream>)]);
  const a = arrangeHome(m, view({ projects: ["app"] }), facts, { within: "7", now: Date.parse("2026-12-01T00:00:00Z") });
  assert.equal(a.outsideFocus, 1, "the old Needs-you row in web counts as elsewhere, never as Active-hidden");
  assert.equal(a.inactive, 1, "only app's old quiet row is Active's to count; web's is outside the focus");
  assert.deepEqual(a.byGroup.flatMap(g => g.items.map(s => s.workspaceId)), ["n2"]);
});

test("Done while you were away lists only the focus's workspaces", () => {
  const ws = [{ id: "a1" }, { id: "w1" }, { id: "e" }];
  assert.deepEqual(focusWorkspaces(ws, view({ projects: ["web"] }), facts).map(w => w.id), ["w1"]);
  assert.deepEqual(focusWorkspaces(ws, view(), facts).map(w => w.id), ["a1", "w1", "e"]);
});

test("every focused surface goes through the focus: Home, the sidebar view, Catch up, the log", async () => {
  const home = await readFile(new URL("../client/home.tsx", import.meta.url), "utf8");
  assert.match(home, /focusedModel\(/, "Home's brief pane and Sign off & next read the focused model");
  assert.match(home, /focusWorkspaces\(/, "Done while you were away is scoped");
  assert.match(home, /outside=\{arranged\.outsideFocus\}/, "Home's line says how many need you elsewhere");
  const sidebar = await readFile(new URL("../client/sidebar-view.tsx", import.meta.url), "utf8");
  assert.match(sidebar, /outside=\{arranged\.outsideFocus\}/);
  const catchUp = await readFile(new URL("../client/catch-up.tsx", import.meta.url), "utf8");
  assert.match(catchUp, /groups: arranged\.byGroup/, "Catch up deals the arranged rows, the same deck Home counts");
  assert.match(catchUp, /catchUpFocusLine\(/);
});
