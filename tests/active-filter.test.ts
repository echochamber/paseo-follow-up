import { test } from "node:test";
import assert from "node:assert/strict";
import { activeFilterPatch, activeWindows, arrangeHome, DEFAULT_HOME_VIEW, newestActivity, type ActiveWindow, type AgentActivityFacts } from "../shared/home-arrange";
import { displayPreferences } from "../shared/display";
import { buildHome, GROUP_TITLE, HOME_GROUPS, type HomeModel, type PaseoWorkspaceLite, type Workstream } from "../shared/home";

/**
 * each-surface-keeps-its-own-active-filter (invariant 294): Display's Active filter (Any time, Last day, Last week,
 * Last month) is per surface like Sort: Home's is `home_active`, the sidebar view's `sidebar_active`, each surface's
 * menu writes only its own, and neither follows the other. It thins only rows that ask nothing (Waiting, Quiet): Needs
 * you, Older, Sending, Working, Later and pinned rows always show, so no badge or phone count moves.
 */
const NOW = Date.parse("2026-12-06T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const row = (id: string, group: Workstream["group"], days: number, extra: Partial<Workstream> = {}): Workstream =>
  ({ key: `ws:${id}`, agentId: null, workspaceId: id, title: id, agent: null, project: "app", group, tier: null, icon: "Circle", tone: "muted", line: "", word: null, badges: [], pr: null, at: ago(days), activeAt: ago(days), readyToArchive: false, sig: id, ...extra }) as Workstream;
const model = (rows: Workstream[]): HomeModel => ({
  groups: HOME_GROUPS.map(id => ({ id, title: GROUP_TITLE[id], items: rows.filter(r => r.group === id) })).filter(g => g.items.length),
  needs: rows.filter(r => r.group === "needs").length, byKey: new Map(rows.map(r => [r.key, r])), hold: null, sort: "priority", rankedAt: null,
}) as HomeModel;
const facts = (pinned: string[]) => (id: string) => ({ id, name: id, project: "app", activityAt: null, pinnedAt: pinned.includes(id) ? ago(1) : null }) as PaseoWorkspaceLite;
const shown = (m: HomeModel, within: ActiveWindow, pinned: string[] = []) => {
  const a = arrangeHome(m, DEFAULT_HOME_VIEW, facts(pinned), { within, now: NOW });
  return { ids: [...(a.pinned ?? []), ...a.sections.flatMap(s => s.items)].map(s => s.workspaceId).sort(), inactive: a.inactive };
};

const rows = [
  row("old-question", "needs", 20), row("old-older", "older", 30), row("old-sending", "sending", 15), row("old-working", "running", 12),
  row("old-snoozed", "later", 40), row("old-pinned", "quiet", 25), row("old-waiting", "waiting", 10), row("old-quiet", "quiet", 9),
  row("new-quiet", "quiet", 2), row("new-waiting", "waiting", 0.5),
];

test("Later always shows: a snoozed workspace untouched for 40 days stays under Last day", () => {
  const out = shown(model(rows), "1", ["old-pinned"]);
  assert.ok(out.ids.includes("old-snoozed"));
});

test("Active hides only quiet old rows: Needs you, Older, Sending, Working, Later and pinned always show", () => {
  const out = shown(model(rows), "7", ["old-pinned"]);
  assert.deepEqual(out.ids, ["new-quiet", "new-waiting", "old-older", "old-pinned", "old-question", "old-sending", "old-snoozed", "old-working"]);
  assert.equal(out.inactive, 2, "the line counts what Active hid");
  assert.equal(shown(model(rows), "any", ["old-pinned"]).inactive, 0, "Any time hides nothing");
  assert.deepEqual(shown(model(rows), "30").ids.length, rows.length, "Last month keeps every row here but the 40-day snoozed one, which Later keeps anyway");
  assert.equal(shown(model(rows), "1").inactive, 4, "Last day: the 2-day quiet row, the old waiting and quiet rows and the unpinned 25-day row");
});

test("each surface keeps its own Active: a choice on one never changes the other", () => {
  assert.deepEqual(activeWindows({}), { home: "any", sidebar: "any" }, "unset reads Any time on both (existing installs see everything)");
  assert.deepEqual(activeFilterPatch("sidebar", "7"), { sidebar_active: "7" });
  assert.deepEqual(activeFilterPatch("home", "30"), { home_active: "30" });
  const values = { ...activeFilterPatch("sidebar", "7") };
  assert.deepEqual(activeWindows(values), { home: "any", sidebar: "7" }, "the sidebar's choice leaves Home on Any time");
  assert.deepEqual(activeWindows({ ...values, ...activeFilterPatch("home", "1") }), { home: "1", sidebar: "7" });
  assert.deepEqual(activeWindows({ home_active: "bogus", sidebar_active: 7 }), { home: "any", sidebar: "any" }, "unknown is not off: an unreadable value reads Any time");
  const parsed = displayPreferences.schema.parse({ home_active: "30", sidebar_active: "7" });
  assert.deepEqual([parsed.home_active, parsed.sidebar_active], ["30", "7"], "both are Display fields, so set_display and display_settings reach them");
});

test("a signed-off workspace counts its agents' activity: no Needs-you row and no Paseo activityAt is not 'never active'", () => {
  // Paseo 0.19's workspace descriptor sends activityAt: null, and a signed-off agent has no inbox row, so the agents'
  // own lastActivityAt (newestActivity) is the only fact left. 2026-12-06 renders: every signed-off workspace hid.
  const paseo = [
    { id: "ws-recent", name: "acme-sitemap", project: "acme", activityAt: null },
    { id: "ws-stale", name: "acme-old-docs", project: "acme", activityAt: null },
  ] as PaseoWorkspaceLite[];
  const agentActivity = newestActivity([
    { workspaceId: "ws-recent", lastUserMessageAt: ago(0.25), attentionTimestamp: ago(0.2) }, { workspaceId: "ws-recent", lastUserMessageAt: ago(12) },
    // A sign-off, rename or label moves Paseo's updatedAt to now: it is not activity (Paseo 0.19's payload has no lastActivityAt).
    { workspaceId: "ws-stale", lastUserMessageAt: ago(20), updatedAt: ago(0.01) } as AgentActivityFacts,
  ]);
  assert.deepEqual(agentActivity, { "ws-recent": ago(0.2), "ws-stale": ago(20) }, "the newest prompt or finished turn per workspace, never updatedAt");
  const m = buildHome({ rows: [], tracked: [], paseo, now: NOW, agentActivity });
  const byId = new Map(paseo.map(p => [p.id, p]));
  const a = arrangeHome(m, DEFAULT_HOME_VIEW, id => byId.get(id), { within: "7", now: NOW });
  const ids = a.sections.flatMap(s => s.items).map(s => s.workspaceId);
  assert.deepEqual(ids, ["ws-recent"], "active 5 hours ago shows under Last week; 20 days ago is hidden");
  assert.equal(a.inactive, 1);
});

test("fail open: without the agents' activity map (an older worker, or not read yet) Active hides nothing", () => {
  const paseo = [{ id: "ws-quiet", name: "acme-quiet-docs", project: "acme", activityAt: null }] as PaseoWorkspaceLite[];
  const byId = new Map(paseo.map(p => [p.id, p]));
  const ids = (agentActivity: Record<string, string> | null | undefined) => {
    const a = arrangeHome(buildHome({ rows: [], tracked: [], paseo, now: NOW, agentActivity }), DEFAULT_HOME_VIEW, id => byId.get(id), { within: "1", now: NOW });
    return { ids: a.sections.flatMap(s => s.items).map(s => s.workspaceId), inactive: a.inactive };
  };
  assert.deepEqual(ids(undefined), { ids: ["ws-quiet"], inactive: 0 }, "no map: unknown is not old (invariant 7)");
  assert.deepEqual(ids(null), { ids: ["ws-quiet"], inactive: 0 }, "the client's 'not read yet'");
  assert.deepEqual(ids({}), { ids: [], inactive: 1 }, "with the map, a workspace with no known activity stays hidden");
});
