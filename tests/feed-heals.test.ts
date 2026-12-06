import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { ListCache } from "../server/list-cache";
import { ValueFeed, WorkspacesFeed, type WorkspacesEvent } from "../server/feeds";
import { detailBehind, listEntry } from "../shared/list";
import type { State } from "../shared/model";
import type { Alert } from "../shared/alerts";
import { Alerts } from "../server/alerts";
import { workspace } from "./fixtures";
import { bundleStores, fakeHost, settle } from "./client-stores";
import { tempDir, testStore } from "./support/store-temp-dir";

/**
 * Invariant 290, a-delta-feed-heals-itself. The workspaces feed sends deltas (a-change-sends-only-what-changed), and a
 * delta is only right on top of the copy it was made from. 2026-12-06 (2.7.0-beta.19, live): the workspace view kept
 * drawing another plugin's row the worker had dropped, and its button failed with "is no longer in Needs you" while
 * nothing was shown. Two holes, one class: what a client holds can fall behind and nothing noticed.
 * - A delta names the revision it starts from (`since`). A client that holds an older revision (it missed an event) or
 *   none reads the list whole; a delta older than what it holds is skipped. A push that didn't go out resends whole.
 * - A full read (follow.get) names the list revision it was read at. The open view re-reads when its list copy moved
 *   after the read, by revision, never by `updatedAt` (an alert, a read stamp, a dismissal move no `updatedAt`), and a
 *   read older than the list copy never replaces it.
 * - A feed's first value never lands after a newer one (ValueFeed and WorkspacesFeed serve through their one pass).
 */

const alert = (key: string, workspaceId = "workspace"): Alert => ({ source: "acme-queue", key, workspaceId, agentId: null, title: "Queued message not sent", detail: null, severity: "warning", action: { label: "Dismiss", plugin: "acme-queue", rpc: "queue.delete", input: { id: key } }, since: "2026-01-01T10:00:00.000Z", expiresAt: "2099-01-01T00:00:00.000Z", failed: null });
const stateWith = (alerts: Alert[]): State => ({ workspaces: [Object.freeze(workspace({ alerts }))] } as unknown as State);
const sub = (fail = false) => { const c = new AbortController(); const got: WorkspacesEvent[] = []; let first = true; return { signal: c.signal, got, push: async (e: WorkspacesEvent) => { if (fail && !first) throw new Error("dropped"); first = false; got.push(e); } }; };
const tick = () => new Promise(r => setImmediate(r));

test("a-delta-feed-heals-itself: a delta names the revision it starts from", async () => {
  let state = stateWith([alert("msg:a"), alert("msg:b")]);
  const feed = new WorkspacesFeed(new ListCache(), async () => state, () => null);
  const a = sub();
  feed.serve(undefined, a.push, a.signal, { patch: true }); await tick();
  assert.equal(a.got[0]!.full, true);
  state = stateWith([alert("msg:a")]);
  await feed.changed();
  const delta = a.got[1]!;
  assert.equal(delta.full, false);
  assert.equal(delta.since, a.got[0]!.revision, "the delta says which copy it applies to");
});

test("a-delta-feed-heals-itself: a push that didn't go out is resent whole", async () => {
  let state = stateWith([alert("msg:a"), alert("msg:b")]);
  const feed = new WorkspacesFeed(new ListCache(), async () => state, () => null);
  const got: WorkspacesEvent[] = [];
  let drop = false;
  const c = new AbortController();
  feed.serve(undefined, async e => { if (drop) { drop = false; throw new Error("dropped"); } got.push(e); }, c.signal, { patch: true }); await tick();
  drop = true;
  state = stateWith([alert("msg:a")]);
  await feed.changed();
  state = stateWith([alert("msg:a"), alert("msg:c")]);
  await feed.changed();
  const last = got.at(-1)!;
  assert.equal(last.full, true, "the subscriber missed a delta, so the next push is the whole list");
  assert.deepEqual((last.workspaces[0] as { alerts?: Alert[] }).alerts?.map(a => a.key), ["msg:a", "msg:c"]);
});

test("a-delta-feed-heals-itself: a feed's first value never lands after a newer one", async () => {
  let value = 1;
  const gates: (() => void)[] = [];
  // The first read is slow and the second fast: the subscriber must end on the newer value.
  let reads = 0;
  const feed = new ValueFeed<number>({ read: () => { const v = value; return new Promise(r => { if (reads++ === 0) gates.push(() => r(v)); else r(v); }); } });
  const got: number[] = [];
  feed.serve(async v => { got.push(v); }, new AbortController().signal);
  value = 2;
  const changed = feed.changed();
  gates.shift()?.();
  await changed; await tick(); await tick();
  assert.equal(got.at(-1), 2, `pushed ${JSON.stringify(got)}: the last value is the newest`);
});

test("a-delta-feed-heals-itself: a client that missed a delta reads the list whole and drops the gone row", { timeout: 60_000 }, async () => {
  const stores = await bundleStores();
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.parse("2026-11-12T12:00:00Z") });
  const two = listEntry(workspace({ alerts: [alert("msg:a"), alert("msg:old")] }));
  const one = listEntry(workspace({ alerts: [alert("msg:a")] }));
  const host = fakeHost(true, { "follow.list": { workspaces: [one], error: null, revision: 30, full: true, removed: [] } });
  const live = stores.createLiveStore(host.client as never) as unknown as { stop(): void; get(id: string): { alerts?: Alert[] } | undefined };
  const step = async () => { mock.timers.tick(250); await settle(); };
  try {
    await step();
    host.push("follow.workspaces-feed", { revision: 10, full: true, workspaces: [two], removed: [], error: null });
    await step();
    assert.deepEqual(live.get("workspace")?.alerts?.map(a => a.key), ["msg:a", "msg:old"]);
    const before = host.calls.filter(c => c.name === "follow.list").length;
    // The event from 10 to 20 never arrived; this one starts at 20.
    host.push("follow.workspaces-feed", { revision: 30, since: 20, full: false, workspaces: [], patches: [], removed: [], reads: { workspace: {} }, error: null });
    await step(); await step();
    assert.equal(host.calls.filter(c => c.name === "follow.list").length, before + 1, "a gap reads the list whole once");
    assert.deepEqual(live.get("workspace")?.alerts?.map(a => a.key), ["msg:a"], "the row the worker dropped is gone");
    // An event older than what the store holds changes nothing.
    host.push("follow.workspaces-feed", { revision: 25, since: 10, full: false, workspaces: [two], removed: [], error: null });
    await step();
    assert.deepEqual(live.get("workspace")?.alerts?.map(a => a.key), ["msg:a"], "a late delta is skipped");
  } finally { live.stop(); mock.timers.reset(); }
});

test("a-delta-feed-heals-itself: a full read older than the list copy never replaces it", { timeout: 60_000 }, async () => {
  const stores = await bundleStores();
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.parse("2026-11-12T12:00:00Z") });
  const host = fakeHost(true);
  const live = stores.createLiveStore(host.client as never) as unknown as { stop(): void; get(id: string): { alerts?: Alert[] } | undefined; revisionOf(id: string): number | undefined };
  const accept = stores.acceptWorkspace as unknown as (w: unknown, revision?: number) => void;
  const step = async () => { mock.timers.tick(250); await settle(); };
  try {
    await step();
    host.push("follow.workspaces-feed", { revision: 40, full: true, workspaces: [listEntry(workspace({ alerts: [alert("msg:a")] }))], removed: [], error: null });
    await step();
    assert.equal(live.revisionOf("workspace"), 40);
    // A read answered at revision 35, with the same updatedAt, still holding the dropped row.
    accept(workspace({ alerts: [alert("msg:a"), alert("msg:old")] }), 35);
    assert.deepEqual(live.get("workspace")?.alerts?.map(a => a.key), ["msg:a"], "the older read is not drawn");
    accept(workspace({ alerts: [alert("msg:a"), alert("msg:new")] }), 41);
    assert.deepEqual(live.get("workspace")?.alerts?.map(a => a.key), ["msg:a", "msg:new"], "a newer read is");
  } finally { live.stop(); mock.timers.reset(); }
});

test("a-delta-feed-heals-itself: the open view re-reads when its list copy moved, by revision, not updatedAt", () => {
  const at = "2026-01-01T10:00:00.000Z";
  assert.equal(detailBehind({ listedRevision: 41, readRevision: 40, listedAt: at, readAt: at }), true, "an alert moved no updatedAt");
  assert.equal(detailBehind({ listedRevision: 40, readRevision: 40, listedAt: at, readAt: at }), false);
  assert.equal(detailBehind({ listedRevision: 39, readRevision: 40, listedAt: at, readAt: at }), false);
  // An older worker sends no revision: updatedAt decides, as before.
  assert.equal(detailBehind({ listedRevision: undefined, readRevision: undefined, listedAt: "2026-01-01T10:01:00.000Z", readAt: at }), true);
  assert.equal(detailBehind({ listedRevision: 41, readRevision: undefined, listedAt: at, readAt: at }), false);
});

test("a-delta-feed-heals-itself: follow.get's revision is the list revision of the same state", () => {
  const cache = new ListCache();
  const s1 = stateWith([alert("msg:a"), alert("msg:old")]);
  const r1 = cache.revisionAt(s1);
  assert.equal(cache.answer(s1).revision, r1);
  const s2 = stateWith([alert("msg:a")]);
  assert.ok(cache.revisionAt(s2) > r1, "an alert change moves the revision");
});

test("an action on a row that's gone says so: alert-act answers gone instead of throwing", async t => {
  const store = { snapshot: async () => ({ workspaces: [] }), mutateWorkspace: async () => undefined } as never;
  const alerts = testStore(Alerts, await tempDir(t, "follow-feed-heals-"), store, (async () => ({ status: "ok", value: {} })) as never, () => Date.parse("2026-01-01T10:00:00Z"));
  const reply = await alerts.act("acme-queue", "msg:old");
  assert.equal(reply.ok, false);
  assert.equal(reply.gone, true);
  assert.match(reply.text, /already gone/i);
});
