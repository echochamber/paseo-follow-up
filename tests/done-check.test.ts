import test from "node:test";
import assert from "node:assert/strict";
import { controlWorkspace } from "../server/agent-actions";
import { Engine, type Gateway, type Runtime } from "../server/engine";
import { Store } from "../server/store";
import { liveLine, needsYou } from "../shared/attention";
import { buildHome } from "../shared/home";
import { completionCheck } from "../shared/model";
import { rowMenu } from "../shared/row-menu";
import { violations } from "../shared/status-invariants";
import { clock, pr, snapshot, workspace } from "./fixtures";
import { queueEngine } from "./support/queue";
import { tempDir, testStore } from "./support/store-temp-dir";

async function fixture(t: { after(fn: () => unknown): void }) {
  const root = await tempDir(t, "follow-done-check-");
  const store = testStore(Store, root);
  const w = workspace({ enable_auto_sends: true, prs: [pr({ snapshot: snapshot({ state: "MERGED", mergeCommit: "merge-1" }) })] });
  await store.mutate(s => { s.workspaces.push(w); });
  let now = clock;
  const sends: string[] = [];
  const runtime: Runtime = { busy: false, reason: null, archived: false, mainLoaded: true, mainRecent: true };
  const gateway: Gateway = {
    prepareRecovery: async () => ({ agentId: "recovery", contextPath: "fixture" }),
    label: async () => {},
    observe: async () => runtime,
    send: async (_w, _b, text) => { sends.push(text); },
  };
  const github = { observe: async (prs: typeof w.prs) => new Map(prs.map(p => [p.key, { snapshot: p.snapshot && { ...p.snapshot, observedAt: new Date(now).toISOString() }, error: null }])) };
  const engine = new Engine(store, github, gateway, () => now);
  const { queue } = await queueEngine(engine, gateway, root);
  queue.now = () => now;
  const get = async () => (await store.snapshot()).workspaces[0]!;
  const queued = async () => (await get()).batches.find(b => b.state === "pending" && completionCheck(b));
  const refresh = async (ms = 15_000) => { now += ms; await engine.tick(); };
  const send = async () => {
    const b = await queued();
    assert.ok(b, "a Done check is queued");
    await engine.sendPending(w.id, b.id);
    return b.id;
  };
  const retry = async (id: string) => store.mutate(s => { controlWorkspace(s, { workspaceId: w.id, retryBatchId: id }, now); });
  const row = (w: Awaited<ReturnType<typeof get>>) => buildHome({ rows: [], tracked: [w], paseo: [], now }).byKey.get(`ws:${w.id}`)!;
  const menu = (w: Awaited<ReturnType<typeof get>>) => rowMenu({ s: row(w), flagged: false, snoozedUntil: null, w, needs: needsYou(w, now), branch: null, canAsk: false }).flatMap(group => group.items);
  await engine.tick();
  return { store, engine, sends, get, queued, refresh, send, retry, row, menu, now: () => now };
}

test("a timed-out Done check stays delivered until the completion condition changes", async t => {
  const f = await fixture(t);
  const id = await f.send();
  await f.refresh(121_000);
  await f.refresh();
  const w = await f.get();
  assert.equal(w.batches.find(b => b.id === id)?.unacknowledged, true);
  assert.equal(await f.queued(), undefined);
  assert.equal(liveLine(w, f.now()).text, "Done not declared");
  assert.equal(w.completion, null);
  await f.store.mutate(s => { s.workspaces[0]!.prs[0]!.snapshot!.head = "new-head"; });
  await f.refresh();
  assert.ok(await f.queued());
  assert.equal(f.sends.length, 1, "the changed check still waits for an explicit Send");
});

test("the acknowledged reason is shown and Ask again queues a separate check for explicit Send", async t => {
  const f = await fixture(t);
  const id = await f.send();
  await f.engine.acknowledge("main-agent", id, "completed", "The release record still needs verification.");
  await f.refresh();
  const w = await f.get();
  assert.equal(w.completion, null, "acknowledging does not declare Done");
  assert.match(f.row(w).line, /^Done not declared · The release record/);
  const action = f.menu(w).find(item => item.label === "Ask again");
  assert.equal(action?.arg, id);
  assert.deepEqual(violations(w, f.now()), []);
  const completed = w.batches.find(b => b.id === id)!;
  const contradictory = { ...w, batches: [...w.batches, { ...completed, id: "queued", state: "pending" as const }] };
  assert.ok(violations(contradictory, f.now()).some(v => v.id === "a-settled-done-check-is-not-queued-again"));
  await f.retry(action.arg!);
  await f.refresh(121_000);
  assert.equal(f.sends.length, 1, "Ask again and Auto-send do not send the new check");
  assert.notEqual((await f.queued())?.id, id);
  assert.equal((await f.queued())?.attempts, 1, "an explicitly requested check has a fresh delivery retry count");
  await f.send();
  assert.equal(f.sends.length, 2);
});

test("a blocked Done check stays in Needs you and Retry survives older delivery of the same condition", async t => {
  const f = await fixture(t);
  const id = await f.send();
  await f.engine.acknowledge("main-agent", id, "blocked", "The deployment record is unavailable.");
  await f.store.mutate(s => {
    const w = s.workspaces[0]!;
    const blocked = w.batches.find(b => b.id === id)!;
    w.batches.unshift({ ...blocked, id: "earlier", messageId: "earlier", state: "completed", unacknowledged: true });
  });
  await f.refresh();
  assert.ok(needsYou(await f.get(), f.now()).some(item => item.kind === "retry" && item.batchId === id));
  await f.retry(id);
  await f.refresh(121_000);
  assert.ok(await f.queued());
  assert.equal(f.sends.length, 1);
});

test("a legacy acknowledgment without a send timestamp has no reason or Ask again action", async t => {
  const f = await fixture(t);
  const id = await f.send();
  await f.engine.acknowledge("main-agent", id, "completed", "A reason saved by an earlier version.");
  await f.store.mutate(s => {
    const b = s.workspaces[0]!.batches.find(b => b.id === id)!;
    b.sentAt = null;
    if ("doneCheckOutcome" in b) delete b.doneCheckOutcome;
  });
  await f.refresh();
  const w = await f.get();
  assert.doesNotMatch(liveLine(w, f.now()).text, /Done not declared|A reason saved/);
  assert.ok(!f.menu(w).some(item => item.label === "Ask again"));
  await assert.rejects(f.retry(id), /cannot be retried/);
});

test("a fresh acknowledgment is recorded even when it arrives before the send receipt", async t => {
  const f = await fixture(t);
  const id = await f.send();
  await f.store.mutate(s => {
    const b = s.workspaces[0]!.batches.find(b => b.id === id)!;
    b.state = "sending";
    b.sentAt = null;
  });
  await f.engine.acknowledge("main-agent", id, "completed", "The rollout needs more time.");
  await f.refresh();
  assert.match(liveLine(await f.get(), f.now()).text, /^Done not declared · The rollout/);
  await f.retry(id);
  await f.refresh();
  assert.ok(await f.queued());
  assert.equal(f.sends.length, 1);
});

test("recording an explicit declaration retires the check even after the workspace reopens", async t => {
  const f = await fixture(t);
  const id = await f.send();
  await f.engine.acknowledge("main-agent", id, "completed", "Checked.");
  await f.refresh();
  await f.engine.declareDone("main-agent", "All work is finished.");
  assert.ok((await f.get()).completion);
  await f.store.mutate(s => { s.workspaces[0]!.completion = null; });
  await f.refresh();
  assert.doesNotMatch(liveLine(await f.get(), f.now()).text, /Done not declared/);
});
