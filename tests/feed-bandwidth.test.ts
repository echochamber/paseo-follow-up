import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stateSchema, type State, type Workspace } from "../shared/model";
import { applyEntryPatch, diffEntry, listEntry, listEntrySchema, splitReadStamps, withReadStamps, type EntryPatch, type ListEntry } from "../shared/list";
import { ListCache } from "../server/list-cache";
import { WorkspacesFeed, type WorkspacesEvent } from "../server/feeds";
import { workspacesFeed } from "../shared/contracts";
import { rm } from "./support/store-temp-dir";
import { bundleStores, fakeHost, settle } from "./client-stores";
import { until } from "./support/until";

/**
 * Invariant 253, a-change-sends-only-what-changed (issue #503). On a big install over a slow phone link, Follow-up's
 * feeds were a large share of everything the app received:
 * - a change inside one busy workspace (one task) resent that workspace's whole list entry (its settled history, every
 *   merged PR's title), to every client, every time;
 * - at connect, Home listed every agent Paseo has, page after page, only to know their titles for search.
 * Now a client that asks for patches gets a change inside an entry by item id (shared/list.ts diffEntry), and Home
 * subscribes to Paseo's agent updates with a one-agent first page, takes titles from the worker
 * (follow.agent-titles: id, title, workspace), and counts an agent's first update as activity.
 */
/** One task changed in the big workspace: the push a patch-reading client receives. */
export const TASK_CHANGE_BUDGET_BYTES = 2048;
/** Home's agent listing at connect: Paseo's first page plus the worker's titles, at AGENTS agents. */
export const CONNECT_AGENTS_BUDGET_BYTES = 48 * 1024;
const WORKSPACES = 300;
const AGENTS = 600;

let seeded: Promise<State> | null = null;
/** test:scale's live-sized seed at WORKSPACES workspaces: workspace 0 holds a long history. Synthetic names only. */
function seed(): Promise<State> {
  return seeded ??= (async () => {
    const dir = await mkdtemp(join(tmpdir(), "follow-feed-bandwidth-"));
    try {
      const created = Array.from({ length: WORKSPACES }, (_, i) => ({ workspaceId: `ws-${i}`, agentId: `agent-${i}`, agentIds: [`agent-${i}`, `helper-${i}`] }));
      await writeFile(join(dir, "created.json"), JSON.stringify(created));
      const run = spawnSync(process.execPath, ["--import", "tsx", "scripts/scale-seed.ts", join(dir, "state.json"), join(dir, "created.json"), "3", "0", "--live-sized"], { encoding: "utf8", timeout: 120_000 });
      assert.equal(run.status, 0, run.stderr);
      const state = stateSchema.parse(JSON.parse(await readFile(join(dir, "state.json"), "utf8")));
      state.workspaces = state.workspaces.map(w => Object.freeze(w));
      return state;
    } finally { await rm(dir, { recursive: true, force: true }); }
  })();
}
const withWorkspace = (s: State, id: string, change: (w: Workspace) => Workspace): State => ({ ...s, workspaces: s.workspaces.map(w => w.id === id ? Object.freeze(change(structuredClone(w))) : w) });
const retitleTask = (w: Workspace, title: string): Workspace => { const [o, ...rest] = w.obligations; return { ...w, obligations: [{ ...o!, title }, ...rest], updatedAt: new Date(Date.parse(w.updatedAt) + 60_000).toISOString() }; };
const sub = () => { const c = new AbortController(); const got: WorkspacesEvent[] = []; return { signal: c.signal, got, push: async (e: WorkspacesEvent) => { got.push(e); } }; };
const tick = () => new Promise(r => setImmediate(r));
/** What a client holds after an event: the entry as the host parses it from the wire, with its stamps filled back in. */
const wire = (e: ListEntry) => listEntrySchema.parse(JSON.parse(JSON.stringify(e)));

test("a-change-sends-only-what-changed: one task changed in the big workspace pushes under TASK_CHANGE_BUDGET_BYTES", async () => {
  let state = await seed();
  const feed = new WorkspacesFeed(new ListCache(), async () => state, () => null);
  const a = sub();
  feed.serve(undefined, a.push, a.signal, { patch: true }); await tick();
  const first = a.got[0]!;
  assert.equal(first.full, true);
  const big = first.workspaces.find(w => w.id === "ws-0")!;
  const entryBytes = JSON.stringify(big).length;
  assert.ok(entryBytes > 50 * TASK_CHANGE_BUDGET_BYTES, `the seed's big workspace is big (${entryBytes} B)`);
  for (let i = 1; i <= 5; i++) {
    state = withWorkspace(state, "ws-0", w => retitleTask(w, `Check the rollout, pass ${i}`));
    await feed.changed();
    const push = a.got.at(-1)!;
    const bytes = JSON.stringify(push).length;
    assert.ok(bytes <= TASK_CHANGE_BUDGET_BYTES, `change ${i}: the push is ${bytes} B (the whole entry is ${entryBytes} B)`);
    assert.deepEqual(push.workspaces, [], "the changed workspace goes out as a patch, not whole");
    assert.deepEqual(push.patches?.map(p => p.id), ["ws-0"]);
  }
});

test("a-change-sends-only-what-changed: a client applying the patches holds exactly what a whole push carries", async () => {
  let state = await seed();
  const cache = new ListCache();
  const full = cache.answer(state, undefined, { patch: true });
  let held = new Map(full.workspaces.map(w => [w.id, { entry: wire(w), at: full.revision }]));
  let revision = full.revision;
  const changes: ((w: Workspace) => Workspace)[] = [
    w => retitleTask(w, "Retitled once"),
    w => ({ ...w, obligations: w.obligations.slice(1) }),
    w => ({ ...w, obligations: [...w.obligations].reverse() }),
    w => ({ ...w, questions: [{ ...w.questions[0]!, id: "Q999", title: "A new question", answer: null }, ...w.questions] }),
    w => ({ ...w, title: "Renamed", contributorAgentIds: ["agent-x"] }),
    w => { const { contributorAgentIds: _c, ...rest } = w; return rest as Workspace; },
    w => ({ ...w, prs: w.prs.map((p, i) => i === 0 && p.snapshot ? { ...p, snapshot: { ...p.snapshot, title: "Retitled PR" } } : p) }),
    w => ({ ...w, archived: true }),
    w => ({ ...w, archived: false }),
  ];
  let patched = 0;
  for (const change of changes) {
    state = withWorkspace(state, "ws-0", change);
    const answer = cache.answer(state, revision, { patch: true });
    patched += answer.patches?.length ?? 0;
    for (const w of answer.workspaces) held.set(w.id, { entry: wire(w), at: answer.revision });
    for (const p of answer.patches ?? []) {
      const base = held.get(p.id)!;
      assert.ok(base.at >= p.from && base.at < p.to, `the client's copy of ${p.id} is the patch's base`);
      held.set(p.id, { entry: listEntrySchema.parse(applyEntryPatch(base.entry, p)), at: answer.revision });
    }
    revision = answer.revision;
    const whole = splitReadStamps(listEntry(state.workspaces[0]!)).bare;
    assert.deepEqual(held.get("ws-0")!.entry, wire(whole), "patched copy equals the whole entry");
  }
  assert.ok(patched >= changes.length - 2, `${patched} of ${changes.length} changes went out as patches`);
  held = new Map();
});

test("a-change-sends-only-what-changed: a client that doesn't ask for patches (an older client) still gets whole entries", async () => {
  let state = await seed();
  const cache = new ListCache();
  const first = cache.answer(state);
  state = withWorkspace(state, "ws-0", w => retitleTask(w, "Retitled"));
  const answer = cache.answer(state, first.revision);
  assert.deepEqual(answer.workspaces.map(w => w.id), ["ws-0"]);
  assert.equal(answer.patches, undefined);
});

test("a-change-sends-only-what-changed: a patch whose base the client doesn't hold is not applied; the store reads the list whole", async () => {
  const { createLiveStore } = await bundleStores();
  const one = listEntry(Object.freeze({ ...(await seed()).workspaces[1]! }));
  const { bare } = splitReadStamps(one);
  // What the worker answers the store's whole read: the same version, at revision 10.
  const host = fakeHost(true, { "follow.list": { revision: 10, full: true, workspaces: [bare], removed: [], reads: {}, error: null } });
  const store = createLiveStore(host.client as never);
  await settle();
  host.push(workspacesFeed.name, { revision: 10, full: true, workspaces: [bare], removed: [], reads: {}, error: null });
  await settle();
  assert.equal(store.get("ws-1") && (store.get("ws-1") as { title: string }).title, bare.title);
  const listReads = () => host.calls.filter(c => c.name === "follow.list").length;
  const before = listReads();
  // A patch made from a version the client never held (from..to doesn't include 10).
  const patch: EntryPatch = { id: "ws-1", from: 11, to: 12, set: { title: "From a base it doesn't hold" } };
  host.push(workspacesFeed.name, { revision: 12, full: false, workspaces: [], patches: [patch], removed: [], reads: {}, error: null });
  await settle();
  assert.equal((store.get("ws-1") as { title: string }).title, bare.title, "the patch isn't applied to the wrong base");
  assert.equal(listReads(), before + 1, "the store reads the list whole once");
  // A patch on the base it holds applies.
  host.push(workspacesFeed.name, { revision: 13, full: false, workspaces: [], patches: [{ id: "ws-1", from: 10, to: 13, set: { title: "Patched" } }], removed: [], reads: {}, error: null });
  await settle();
  assert.equal((store.get("ws-1") as { title: string }).title, "Patched");
  store.stop();
});

test("a-change-sends-only-what-changed: diffEntry is null for the same entry and round-trips through applyEntryPatch", async () => {
  const state = await seed();
  for (const w of state.workspaces.slice(0, 20)) {
    const e = splitReadStamps(listEntry(w)).bare;
    assert.equal(diffEntry(e, structuredClone(e)), null, `${w.id}: an unchanged entry has no patch`);
  }
  const e = splitReadStamps(listEntry(state.workspaces[0]!)).bare;
  const moved = splitReadStamps(listEntry(retitleTask(state.workspaces[0]!, "Moved"))).bare;
  const body = diffEntry(e, moved)!;
  assert.deepEqual(Object.keys(body.items ?? {}), ["obligations"]);
  assert.deepEqual(withReadStamps(listEntrySchema.parse(applyEntryPatch(wire(e), body)), null), wire(moved));
});

// Home's agents at connect. Paseo pushes upserts for every agent matching the subscription's filter, inside the first
// page or not (agent-updates-service: by filter, not by page), so the first page only has to open the subscription.
type Agent = { id: string; title: string; workspaceId: string; status: string; requiresAttention: boolean; attentionReason: string | null; pendingPermissions: unknown[]; archivedAt: string | null; [k: string]: unknown };
const agent = (i: number): Agent => ({ id: `agent-${i}`, title: `Agent ${i} works on ${["billing", "search", "the importer", "release notes"][i % 4]}`, workspaceId: `ws-${i >> 1}`, status: "idle", requiresAttention: false, attentionReason: null, pendingPermissions: [], archivedAt: null,
  // What Paseo's snapshot carries besides: model, cwd, capabilities, usage, labels (about 2.5 KB each).
  provider: "claude", cwd: `/srv/work/ws-${i >> 1}`, model: "fixture-model", labels: { role: "main" }, capabilities: Object.fromEntries(Array.from({ length: 40 }, (_, k) => [`capability${k}`, true])), lastUsage: { inputTokens: 1000 + i, outputTokens: 200, cachedInputTokens: 500 }, runtimeInfo: { provider: "claude", sessionId: `s-${i}`, model: "fixture-model", extra: "x".repeat(1200) } });

function agentHost() {
  const all = Array.from({ length: AGENTS }, (_, i) => agent(i));
  const host = fakeHost(true, { "follow.agent-titles": { agents: all.map(a => [a.id, a.title, a.workspaceId]), ready: true } });
  const lists: { limit: number; cursor?: string; bytes: number }[] = [];
  let update: ((u: unknown) => void) | null = null;
  (host.client as { paseo: unknown }).paseo = { agents: {
    subscribe: (fn: (u: unknown) => void) => { update = fn; return () => { update = null; }; },
    list: async (input: { page: { limit: number; cursor?: string } }) => {
      const start = input.page.cursor ? Number(input.page.cursor) : 0;
      const entries = all.slice(start, start + input.page.limit).map(a => ({ agent: a, project: { projectKey: "p", projectName: "Project" } }));
      const next = start + input.page.limit < all.length ? String(start + input.page.limit) : null;
      const answer = { entries, pageInfo: { nextCursor: next, hasMore: !!next }, subscription: { release: async () => undefined } };
      lists.push({ limit: input.page.limit, cursor: input.page.cursor, bytes: JSON.stringify({ entries, pageInfo: answer.pageInfo }).length });
      return answer;
    },
  } };
  return { host, all, lists, send: (u: unknown) => update?.(u) };
}

test("a-change-sends-only-what-changed: Home's agent listing at connect stays under CONNECT_AGENTS_BUDGET_BYTES, and search still finds every agent", async () => {
  const { createHomeExtras } = await bundleStores();
  const { host, all, lists } = agentHost();
  const extras = createHomeExtras(host.client as never) as unknown as { stop(): Promise<void>; agents(): { id: string; title: string | null; workspaceId: string | null }[] };
  await settle(); await settle();
  const titles = JSON.stringify({ agents: all.map(a => [a.id, a.title, a.workspaceId]) }).length;
  const bytes = lists.reduce((n, l) => n + l.bytes, 0) + (host.calls.some(c => c.name === "follow.agent-titles") ? titles : 0);
  assert.equal(lists.filter(l => l.cursor).length, 0, "no cursor loop through every page");
  assert.ok(bytes <= CONNECT_AGENTS_BUDGET_BYTES, `connect listed ${bytes} B of agents (${lists.length} pages)`);
  assert.equal(extras.agents().length, AGENTS, "every agent's title is there for search");
  assert.deepEqual(extras.agents().find(a => a.id === "agent-599"), { id: "agent-599", title: all[599]!.title, workspaceId: "ws-299" });
  await extras.stop();
});

test("a-change-sends-only-what-changed: a first update for an agent outside the first page counts as activity (a new permission request)", async () => {
  const { createHomeExtras } = await bundleStores();
  const { host, all, send } = agentHost();
  const extras = createHomeExtras(host.client as never) as unknown as { stop(): Promise<void>; onActivity(l: () => void): () => void; agents(): { id: string; title: string | null }[] };
  await settle(); await settle();
  let activity = 0;
  extras.onActivity(() => { activity++; });
  // Agent 450 was never on a page this client read: its first update is a permission request.
  send({ kind: "upsert", agent: { ...all[450]!, status: "running", requiresAttention: true, attentionReason: "permission", pendingPermissions: [{ id: "perm-1" }] } });
  assert.equal(activity, 1, "the inbox and live stores are told to re-read");
  // An agent nobody listed before at all (started after connect): its first update counts, and search learns its title.
  send({ kind: "upsert", agent: { ...agent(AGENTS + 1), title: "A brand new agent" } });
  assert.equal(activity, 2);
  await until(() => extras.agents().some(a => a.title === "A brand new agent"), "the new agent's title in search");
  // The same state again is no activity; a change is.
  send({ kind: "upsert", agent: { ...all[450]!, status: "running", requiresAttention: true, attentionReason: "permission", pendingPermissions: [{ id: "perm-1" }] } });
  assert.equal(activity, 2, "the same signature twice is one activity");
  send({ kind: "upsert", agent: { ...all[450]!, status: "idle" } });
  assert.equal(activity, 3);
  await extras.stop();
});
