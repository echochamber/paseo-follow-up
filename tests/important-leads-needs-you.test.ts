// important-leads-needs-you (AGENTS.md invariant 315). 2026-12-08, Q251 = B: the developer marks a workspace Important
// from its row menu (or an agent does, confirmed); its Needs-you rows then lead Needs you on every surface that lists it
// (Home, the sidebar view, Catch up's deck), after blocking asks and before the ranker, which orders only within each
// group. A separate mark from Paseo's pin.
import { testStore, tempDir } from "./support/store-temp-dir";
import test from "node:test";
import assert from "node:assert/strict";
import { buildHome, resortHome, IMPORTANT_STAR, type Workstream } from "../shared/home";
import { compareFor, SORT_MODES, type SortMode } from "../shared/sort";
import { rowMenu, ROW_ACTIONS } from "../shared/row-menu";
import { deckCards } from "../shared/catch-up";
import { exportBundle, importWorkspace } from "../shared/workspace-transfer";
import { controlWorkspace, AgentActions, type AgentActionDeps } from "../server/agent-actions";
import { Store } from "../server/store";
import type { InboxRow, Reason } from "../shared/inbox";
import type { Priority } from "../shared/priorities";
import type { State, Workspace } from "../shared/model";
import { clock, workspace } from "./fixtures";

const NOW = Date.parse("2026-11-09T09:50:00.000Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const row = (agentId: string, patch: Partial<InboxRow> = {}): InboxRow => ({
  agentId, workspaceId: `w-${agentId}`, title: "Main", workspaceTitle: `Workspace ${agentId}`, multiRoot: false, status: "idle", delegatedFrom: null, resumesAt: null,
  lastActivityAt: at(5), needs: null, snooze: null, signedOffAt: null, undoable: false, seq: 1, muteTurn: false, enable_finish_flags: true, brief: null, ...patch,
});
const flagged = (agentId: string, reason: Reason, minutesAgo: number, patch: Partial<InboxRow> = {}) =>
  row(agentId, { needs: { reasons: [{ reason, at: at(minutesAgo), detail: `${reason} detail`, dedupeKey: reason }], since: at(minutesAgo) }, ...patch });
// An action the developer takes (tier 1): asks, but blocks nothing, so the sort decides among them.
const decision = (agentId: string, minutesAgo: number) => flagged(agentId, "finished", minutesAgo, { brief: { kind: "action", source: "agent", state: "open", ask: "Rotate the key?" } });
const ws = (agentId: string, patch: Partial<Workspace> = {}) => workspace({ id: `w-${agentId}`, title: `Tracked ${agentId}`, mainAgentId: agentId, updatedAt: at(60), prs: [], ...patch });
const marked = { at: at(1), by: "developer" };
const needsKeys = (model: { groups: { id: string; items: Workstream[] }[] }) => model.groups.find(g => g.id === "needs")!.items.map(i => i.agentId);

// Three decisions and a permission: "late" is the newest decision (urgency puts it last), the ranker scores it lowest.
const rows = [decision("old", 300), decision("mid", 120), decision("late", 5), flagged("perm", "permission", 2)];
const priorities = new Map<string, Priority>([
  ["w-old", { workspaceId: "w-old", score: 90, reason: "Due today", sources: [] } as unknown as Priority],
  ["w-mid", { workspaceId: "w-mid", score: 60, reason: "This week", sources: [] } as unknown as Priority],
  ["w-late", { workspaceId: "w-late", score: 10, reason: "Someday", sources: [] } as unknown as Priority],
]);
const tracked = (important: string[]) => ["old", "mid", "late", "perm"].map(id => ws(id, important.includes(id) ? { important: marked } : {}));

test("315: an Important workspace's Needs-you row leads Needs you, after blocking asks, by urgency", () => {
  const before = needsKeys(buildHome({ now: NOW, rows, tracked: tracked([]), paseo: [] }));
  assert.deepEqual(before, ["perm", "old", "mid", "late"], "without a mark: the blocking ask, then the oldest ask first");
  const after = buildHome({ now: NOW, rows, tracked: tracked(["late"]), paseo: [] });
  assert.deepEqual(needsKeys(after), ["perm", "late", "old", "mid"], "the Important row moves up to just under the blocking ask");
  assert.equal(after.groups.find(g => g.id === "needs")!.items.find(i => i.agentId === "late")!.important, true);
});

test("315: over the ranker too: the ranker orders only within the Important group and the rest", () => {
  const ranked = (important: string[]) => {
    const sorted = [...buildHome({ now: NOW, rows, tracked: tracked(important), paseo: [] }).groups.find(g => g.id === "needs")!.items]
      .sort(compareFor("priority", "needs", priorities));
    return sorted.map(i => i.agentId);
  };
  assert.deepEqual(ranked([]), ["perm", "old", "mid", "late"], "the ranker's order: 90, 60, 10");
  assert.deepEqual(ranked(["late"]), ["perm", "late", "old", "mid"], "Important beats a score of 90");
  assert.deepEqual(ranked(["late", "mid"]), ["perm", "mid", "late", "old"], "two Important rows keep the ranker's order between them");
});

test("315: Priority keeps blocking asks above Important; Recent, Oldest and Name put Important first; other groups ignore it", () => {
  const s = (key: string, patch: Partial<Workstream>): Workstream => ({ key, group: "needs", tier: 2, icon: "Flag", tone: "warning", title: key, agent: null, line: "", badges: [], pr: null, at: at(10), readyToArchive: false, sig: key, ...patch } as Workstream);
  const items = [s("a-plain", { at: at(1) }), s("z-important", { important: true, at: at(400) }), s("m-block", { tier: 0, at: at(900) })];
  for (const mode of SORT_MODES as readonly SortMode[]) {
    const keys = [...items].sort(compareFor(mode, "needs")).map(i => i.key);
    if (mode === "priority" || mode === "project") assert.deepEqual(keys, ["m-block", "z-important", "a-plain"], `${mode}: blocking ask, then Important`);
    else assert.equal(keys[0], "z-important", `${mode}: Important first, the rest in the sort's own order`);
  }
  // Without a mark each sort is exactly as before (home-beta2's sort test pins those orders).
  const plain = items.map(i => ({ ...i, important: false }));
  assert.deepEqual([...plain].sort(compareFor("name", "needs")).map(i => i.key), ["a-plain", "m-block", "z-important"]);
  const waiting = items.map(i => ({ ...i, group: "waiting", tier: null }) as Workstream);
  assert.deepEqual([...waiting].sort(compareFor("name", "waiting")).map(i => i.key), ["a-plain", "m-block", "z-important"], "outside Needs you the sort alone decides");
});

test("315: the sidebar view's own sort and Catch up's deck follow the same order", () => {
  const model = buildHome({ now: NOW, rows, tracked: tracked(["late"]), paseo: [] });
  assert.equal(needsKeys(resortHome(model, "name"))[0], "late", "the sidebar's own sort (Name): Important first");
  assert.equal(needsKeys(resortHome(model, "recent"))[0], "late");
  const deck = deckCards({ model, rows, items: () => [] });
  assert.deepEqual(deck.map(c => c.s.agentId), ["perm", "late", "old", "mid"], "Catch up deals in Home's order");
});

test("315: the row menu offers Mark important and Not important, each an agent tool", () => {
  const s = { key: "agent:late", workspaceId: "w-late", agentId: "late", title: "Tracked late", agent: null, group: "needs" } as unknown as Workstream;
  const items = (w: Partial<Workspace> | null) => rowMenu({ s, flagged: true, w: w as never }).flatMap(sec => sec.items).map(i => `${i.action}:${i.label}`);
  assert.ok(items(ws("late")).includes("important:Mark important"));
  assert.ok(items(ws("late", { important: marked })).includes("not_important:Not important"));
  assert.ok(!items(ws("late", { archived: true })).some(i => i.startsWith("important") || i.startsWith("not_important")), "an archived workspace has no Needs you to lead");
  assert.ok(!items(null).some(i => i.startsWith("important")), "a row without a workspace record can't be marked");
  assert.equal(ROW_ACTIONS.important.tool, "mark_important");
  assert.equal(ROW_ACTIONS.not_important.tool, "mark_important");
});

test("315: the mark is the developer's: it needs no following, refuses an archived workspace, and moves no activity", () => {
  const state: State = { version: 1, workspaces: [ws("late", { enable_tracking: false })] } as State;
  const w = controlWorkspace(state, { workspaceId: "w-late", important: true }, NOW);
  assert.deepEqual(w.important, { at: new Date(NOW).toISOString(), by: "developer" });
  assert.equal(w.updatedAt, at(60), "marking moves no activity, so Recent doesn't reorder on it");
  assert.equal(controlWorkspace(state, { workspaceId: "w-late", important: false }, NOW).important, null);
  const archived: State = { version: 1, workspaces: [ws("gone", { archived: true })] } as State;
  assert.throws(() => controlWorkspace(archived, { workspaceId: "w-gone", important: true }, NOW), /archived/);
});

test("315: the row and the view's head wear a quiet star; the label says Important", () => {
  assert.equal(IMPORTANT_STAR.trim(), "★");
});

test("315: a Transfer move keeps the mark; a copy doesn't carry it", () => {
  const source = ws("late", { important: marked });
  const move = exportBundle(source, undefined, "move", "Tracked late");
  assert.equal(move.workspace.important, true);
  assert.equal(exportBundle(source, undefined, "copy", "Tracked late").workspace.important, undefined);
  const dest: State = { version: 1, workspaces: [] } as State;
  importWorkspace(dest, { workspaceId: "w-dest", title: "Tracked late", bundle: move, agentMap: { late: "late-2" }, now: NOW });
  assert.equal(!!dest.workspaces[0]!.important, true);
});

test("315: mark_important plans first, runs only with confirm, and records the agent", async t => {
  const store = testStore(Store, await tempDir(t, "follow-important-"));
  await store.mutate(s => { s.workspaces = [ws("late")]; });
  const notes: string[] = [];
  const deps = { store, prActions: {} as never, engine: { sendPending: async () => { throw Error("unused"); }, activate: async () => { throw Error("unused"); } },
    inbox: { list: async () => ({ enabled: true, rows: [] }), act: async () => ({ results: [] }), noteAction: async (_by: string, _id: string, action: string) => { notes.push(action); } },
    reviewersFor: () => [], now: () => clock } as unknown as AgentActionDeps;
  const agent = new AgentActions(deps);
  const plan = await agent.run("helper", "mark_important", { workspace: "w-late", important: true }) as { dryRun: boolean; planId: string; important: { from: boolean; to: boolean } };
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.important, { from: false, to: true });
  assert.equal((await store.snapshot()).workspaces[0]!.important ?? null, null, "a dry run changes nothing");
  await agent.run("helper", "mark_important", { confirm: true, planId: plan.planId });
  assert.equal((await store.snapshot()).workspaces[0]!.important?.by, "agent:helper");
  assert.deepEqual(notes, ["mark_important"]);
  const again = await agent.run("helper", "mark_important", { workspace: "w-late", important: true }) as { planId: string | null };
  assert.equal(again.planId, null, "already important: nothing to plan");
});
