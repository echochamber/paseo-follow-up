import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rm, testStore } from "./support/store-temp-dir";
import { Engine, repairItemId, type Gateway, type Runtime } from "../server/engine";
import { Store } from "../server/store";
import { ScheduledTasks } from "../server/scheduled-tasks";
import { waiveTask, updateObligation } from "../server/obligations";
import { CLOSED_TASK, closedTaskReason } from "../shared/finished";
import type { Obligation, Workspace } from "../shared/model";
import { clock, workspace } from "./fixtures";
import { testQueue } from "./support/queue";

// a-task-message-rechecks-its-task (invariant 349, #649 review): every queued message that asks an agent to work a
// task (a repair's task, a scheduled task) re-reads the task right before it goes, after its last wait. A task the
// developer marked Not needed (or that was done) meanwhile never reaches the agent; the message is cancelled with why.

const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const NOW_TASK: Obligation = { id: "reindex", title: "Rebuild the parcel search index", status: "pending", afterPrs: [], evidence: "", enable_follow_up: true, revision: 0, trigger: { event: "now", delayDays: 0 } };
const AT_TASK: Obligation = { id: "tide", title: "Recheck the tide-table mirror", status: "waiting", afterPrs: [], evidence: "The mirror lags by an hour.", enable_follow_up: true, revision: 0, trigger: { event: "at", delayDays: 0, at: iso(clock + MIN) } };

async function setup(t: { after(fn: () => unknown): void }, w: Workspace, o: { failFirstSend?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), "follow-task-recheck-"));
  const store = testStore(Store, root);
  await store.mutate(s => { s.workspaces.push(w); });
  const runtime: Runtime = { busy: false, reason: null, archived: false, mainLoaded: true, mainRecent: true };
  let observeDelay: Promise<void> | null = null;
  // Resolves on the next entry into Paseo's read, so a test acts while the resolver waits there (no fixed sleep).
  let onObserve: (() => void) | null = null;
  const gateway: Gateway = { prepareRecovery: async () => ({ agentId: "r", contextPath: "/r.json" }), send: async () => { throw new Error("through the queue"); }, label: async () => {},
    observe: async () => { const entered = onObserve; onObserve = null; entered?.(); if (observeDelay) await observeDelay; return runtime; } };
  const github = { observe: async () => new Map() };
  let now = clock;
  // failFirstSend: the first send times out unconfirmed (it may have left), so the item reads back uncertain and its
  // chat is checked before the stored text goes again.
  let failNext = !!o.failFirstSend;
  const q = await testQueue(root, { start: clock, deliver: async target => { if (failNext) { failNext = false; throw new Error("Paseo didn't confirm the message in time"); } return target.recipients[0]!; } });
  const engine = new Engine(store, github as never, gateway, () => now);
  engine.attachQueue(q.queue);
  const scheduled = new ScheduledTasks({ snapshot: () => store.snapshot(), mutateWorkspace: (id, work) => store.mutateWorkspace(id, work), agent: async () => ({ status: "idle", archived: false, workspaceId: w.id }), now: () => now });
  engine.scheduledTasks = scheduled; scheduled.attachQueue(q.queue);
  q.queue.start();
  t.after(async () => { q.queue.stop(); await q.queue.writer.flush().catch(() => undefined); await store.flush().catch(() => undefined); await rm(root, { recursive: true, force: true }); });
  return { store, engine, ...q, wid: w.id, hang: (p: Promise<void> | null) => { observeDelay = p; },
    entered: () => new Promise<void>(r => { onObserve = r; }), advance: (ms: number) => { now += ms; },
    get: async () => (await store.snapshot()).workspaces[0],
    waive: (id: string, reason: string) => store.mutateWorkspace(w.id, x => { const o = x.obligations.find(o => o.id === id)!; waiveTask(x, { obligationId: id, expectedRevision: o.revision, reason, now }); return x; }) };
}

test("closedTaskReason names why a task stopped: waived by the developer, waived by the agent, done, moved, or gone", () => {
  const w = workspace({ obligations: [{ ...NOW_TASK }] });
  assert.equal(closedTaskReason(w, "reindex"), null, "an open task is no reason");
  assert.equal(closedTaskReason(w, "missing"), CLOSED_TASK.gone);
  assert.equal(closedTaskReason(workspace({ obligations: [{ ...NOW_TASK, status: "waived", waivedBy: "developer" }] }), "reindex"), CLOSED_TASK.notNeeded);
  assert.equal(closedTaskReason(workspace({ obligations: [{ ...NOW_TASK, status: "waived" }] }), "reindex"), CLOSED_TASK.waived);
  assert.equal(closedTaskReason(workspace({ obligations: [{ ...NOW_TASK, status: "done" }] }), "reindex"), CLOSED_TASK.done);
  assert.equal(closedTaskReason(workspace({ obligations: [{ ...NOW_TASK, movedTo: { host: "other", at: iso(clock) } } as Obligation] }), "reindex"), CLOSED_TASK.moved);
});

test("a repair whose task is marked Not needed while Paseo is read never sends that task", async t => {
  const f = await setup(t, workspace({ obligations: [{ ...NOW_TASK }] }));
  await f.engine.tick();
  const batch = (await f.get()).batches.find(b => b.state === "pending" && b.tasks.some(x => x.target === "reindex"));
  assert.ok(batch, "the task is queued as a repair");
  let release!: () => void; f.hang(new Promise<void>(r => { release = r; }));
  const entered = f.entered();
  await f.engine.sendPending(f.wid, batch.id);
  const going = f.queue.idle();
  // The developer's Not needed lands while the resolver awaits Paseo's read (after its first eligibility check).
  await entered;
  await f.waive("reindex", "The search moved to the hosted index.");
  release(); f.hang(null); await going; await f.queue.idle(); await f.queue.writer.flush();
  assert.ok(!f.delivered.some(d => d.text.includes("Rebuild the parcel search index")), "the waived task never reached the agent");
  // The queue cancels it with why; the batch keeps the reason as its refusal, as any cancelled repair does.
  assert.equal(f.queue.get(repairItemId(f.wid, batch.id))?.state, "cancelled");
  assert.equal(f.queue.get(repairItemId(f.wid, batch.id))?.reason, CLOSED_TASK.notNeeded);
  assert.equal((await f.get()).batches.find(b => b.id === batch.id)!.refusal?.reason, CLOSED_TASK.notNeeded);
  // And the next pass never sends it either.
  await f.engine.tick(); await f.queue.idle();
  assert.ok(!f.delivered.some(d => d.text.includes("Rebuild the parcel search index")));
});

test("a scheduled task queued behind a running turn is cancelled when it is marked Not needed before it goes", async t => {
  const f = await setup(t, workspace({ obligations: [{ ...AT_TASK }] }));
  f.advance(MIN); await f.engine.tick();
  const id = [...(f.queue as unknown as { items: Map<string, { id: string; kind: string }> }).items.values()].find(i => i.kind === "scheduled")?.id;
  assert.ok(id, "the time trigger queued its message");
  const channel = (f.queue as unknown as { channels: Map<string, { resolve: (i: unknown) => Promise<unknown> }> }).channels.get("scheduled")!;
  const item = f.queue.get(id)!;
  assert.ok("target" in (await channel.resolve({ ...item, state: "queued" }) as object), "open: it goes");
  await f.waive("tide", "The mirror was retired.");
  assert.deepEqual(await channel.resolve({ ...item, state: "queued" }), { cancel: CLOSED_TASK.notNeeded });
  // Done the ordinary way says so too.
  await f.store.mutateWorkspace(f.wid, x => { updateObligation(x, { id: "tide", status: "pending", evidence: "", now: clock }); updateObligation(x, { id: "tide", status: "done", evidence: "Checked by hand.", now: clock }); return x; });
  assert.deepEqual(await channel.resolve({ ...item, state: "queued" }), { cancel: CLOSED_TASK.done });
});

// The uncertain path (#649 review): a send that may have left is checked in the agent's chat first; when the check
// confirms it never arrived, the stored text would go again. The task is re-read right before that resend too.
async function uncertainItem(f: Awaited<ReturnType<typeof setup>>, kind: "repair" | "scheduled") {
  const items = () => [...(f.queue as unknown as { items: Map<string, { id: string; kind: string; state: string }> }).items.values()];
  const item = items().find(i => i.kind === kind);
  assert.ok(item, `a ${kind} message is queued`);
  assert.equal(f.queue.get(item.id)?.state, "uncertain", "its first send wasn't confirmed");
  assert.equal(f.delivered.length, 0);
  return item.id;
}
async function retry(f: Awaited<ReturnType<typeof setup>>, id: string) {
  for (let i = 0; i < 5 && ["uncertain", "queued"].includes(f.queue.get(id)?.state ?? ""); i++) { await f.timers.fire(); await f.queue.idle(); }
  await f.queue.writer.flush();
}

test("a repair whose first send may have left is not resent once its task is marked Not needed", async t => {
  const f = await setup(t, workspace({ obligations: [{ ...NOW_TASK }] }), { failFirstSend: true });
  await f.engine.tick();
  const batch = (await f.get()).batches.find(b => b.tasks.some(x => x.target === "reindex"))!;
  await f.engine.sendPending(f.wid, batch.id); await f.queue.idle();
  const id = await uncertainItem(f, "repair");
  await f.waive("reindex", "The search moved to the hosted index.");
  await retry(f, id);
  assert.equal(f.queue.get(id)?.state, "cancelled");
  assert.equal(f.queue.get(id)?.reason, CLOSED_TASK.notNeeded);
  assert.ok(!f.delivered.some(d => d.text.includes("Rebuild the parcel search index")), "the stored text never went again");
});

test("a repair whose first send may have left is resent while its task is still open", async t => {
  const f = await setup(t, workspace({ obligations: [{ ...NOW_TASK }] }), { failFirstSend: true });
  await f.engine.tick();
  const batch = (await f.get()).batches.find(b => b.tasks.some(x => x.target === "reindex"))!;
  await f.engine.sendPending(f.wid, batch.id); await f.queue.idle();
  const id = await uncertainItem(f, "repair");
  await retry(f, id);
  assert.equal(f.queue.get(id)?.state, "sent");
  assert.ok(f.delivered.some(d => d.text.includes("Rebuild the parcel search index")));
});

test("a scheduled task whose first send may have left is not resent once it is marked Not needed", async t => {
  const f = await setup(t, workspace({ obligations: [{ ...AT_TASK }] }), { failFirstSend: true });
  f.advance(MIN); await f.engine.tick(); await f.queue.idle();
  const id = await uncertainItem(f, "scheduled");
  await f.waive("tide", "The mirror was retired.");
  await retry(f, id);
  assert.equal(f.queue.get(id)?.state, "cancelled");
  assert.equal(f.queue.get(id)?.reason, CLOSED_TASK.notNeeded);
  assert.equal(f.delivered.length, 0, "the stored text never went again");
});
