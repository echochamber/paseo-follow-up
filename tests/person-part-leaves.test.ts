import { testStore, rm } from "./support/store-temp-dir";
import test from "node:test";
import { queueEngine } from "./support/queue";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Engine, type Runtime, type Gateway } from "../server/engine";
import { Store } from "../server/store";
import { messageText } from "../server/tasks";
import type { Batch, Snapshot, Workspace } from "../shared/model";
import { liveNeedItems, needsYou } from "../shared/attention";
import { violations, INVARIANTS } from "../shared/status-invariants";
import * as decision from "../shared/send-decision";
const { personPart } = decision;
import { clock, workspace, pr, snapshot } from "./fixtures";

// a-person-part-leaves-with-its-task (2026-12-04, 2.7.0-beta.2): a main agent acknowledged two conflict repairs with
// waitingOn set. Hours after the conflicts were fixed and both PRs were mergeable, Needs you still showed "Part of #N
// waits on a person" for each: the part only checked that the PR was open, never that its task still applied. And an
// in_progress answer that named no part carried the last one over, so the agent had no way to take a mistaken one back.

const PR = "acme/app#31";
const WAITS = "Noor picks which migration number wins.";

async function fixture(t: any, w: Workspace) {
  const root = await mkdtemp(join(tmpdir(), "follow-part-"));
  const store = testStore(Store, root); await store.mutate(s => { s.workspaces.push(w); });
  t.after(() => rm(root, { recursive: true, force: true }));
  let now = clock; const runtime: Runtime = { busy: false, reason: null, archived: false, backgroundBusy: false, mainBusy: null };
  const observations = new Map<string, Snapshot | null>(w.prs.map(p => [p.key, p.snapshot!]));
  const sends: { text: string }[] = [];
  const gateway: Gateway = { prepareRecovery: async () => ({ agentId: "recovery", contextPath: "/fixture/recovery.json" }), observe: async () => ({ ...runtime }),
    send: async (_w, _b, text) => { sends.push({ text }); }, label: async () => {}, arrived: async () => null,
    recoveryRuntime: async () => ({ busy: false, reason: null }) };
  const github = { observe: async (prs: any[]) => new Map(prs.map(p => { const s = observations.get(p.key); return [p.key, s ? { snapshot: { ...s, observedAt: new Date(now).toISOString() }, error: null } : { snapshot: null, error: "GitHub didn't answer" }]; })) };
  const engine = new Engine(store, github, gateway, () => now);
  await queueEngine(engine, gateway, root);
  const get = async () => (await store.snapshot()).workspaces[0];
  return { engine, sends, get, now: () => now, advance: (ms: number) => { now += ms; }, observe: (key: string, s: Snapshot | null) => observations.set(key, s) };
}
type F = Awaited<ReturnType<typeof fixture>>;
const conflicted = () => workspace({ enable_auto_sends: true, prs: [pr({ key: PR, repo: "acme/app", number: 31, snapshot: snapshot({ conflict: true }) })] });
async function sendOne(f: F): Promise<Batch> {
  await f.engine.tick(); f.advance(61_000); await f.engine.tick();
  const sent = (await f.get()).batches.find(b => b.state === "sent");
  assert.ok(sent, "the conflict repair went out");
  return sent;
}
const parts = (w: Workspace, now: number) => liveNeedItems(w, now).filter(i => i.kind === "person" && i.part);

test("a-person-part-leaves-with-its-task: the part leaves Needs you once the conflict is resolved, and stays gone", async t => {
  const f = await fixture(t, conflicted());
  const first = await sendOne(f);
  await f.engine.acknowledge("main-agent", first.id, "in_progress", "Rebasing.", undefined, undefined, WAITS);
  assert.equal(parts(await f.get(), f.now()).length, 1, "the part is the developer's while the conflict stands");

  // GitHub didn't answer: unknown is not gone.
  f.advance(120_000); f.observe(PR, null); await f.engine.tick();
  assert.equal(parts(await f.get(), f.now()).length, 1, "kept while GitHub's answer is unknown");

  // The conflict is resolved: the part leaves Needs you, and the record keeps it gone.
  f.advance(120_000); f.observe(PR, snapshot({ conflict: false, head: "second-head" })); await f.engine.tick();
  let w = await f.get();
  assert.deepEqual(parts(w, f.now()), [], "nothing waits on a person once the task is gone");
  assert.deepEqual(w.batches.find(b => b.id === first.id)!.partGone, [`conflict:${PR}`]);
  assert.deepEqual(violations(w, f.now()), []);

  // A new conflict later is new work: the old part doesn't come back, nor reach the agent's next message.
  f.advance(120_000); f.observe(PR, snapshot({ conflict: true, head: "third-head" }));
  await f.engine.tick(); f.advance(61_000); await f.engine.tick();
  w = await f.get();
  assert.equal(f.sends.length, 2);
  assert.doesNotMatch(f.sends[1].text, /Leave this part for a person/);
  assert.deepEqual(parts(w, f.now()), []);
  assert.equal(personPart(w, `conflict:${PR}`), null);
});

test("a-person-part-leaves-with-its-task: a merged PR's part goes too, and every reader agrees", async t => {
  const f = await fixture(t, conflicted());
  const first = await sendOne(f);
  await f.engine.acknowledge("main-agent", first.id, "completed", "Rebased.", undefined, undefined, WAITS);
  f.advance(120_000); f.observe(PR, snapshot({ state: "MERGED", conflict: false })); await f.engine.tick();
  const w = await f.get();
  assert.deepEqual(parts(w, f.now()), []);
  assert.equal(personPart(w, `conflict:${PR}`), null);
  assert.equal(messageText(w, { tasks: first.tasks }).includes("Leave this part"), false);
});

test("a-person-part-leaves-with-its-task: the pure reading drops a part whose condition is gone (no pass needed)", () => {
  const task = { key: `conflict:${PR}`, kind: "conflict" as const, target: PR, title: "Resolve merge conflicts on acme/app#31", fingerprint: "f1" };
  const answered: Batch = { id: "b1", state: "completed", tasks: [task], attempts: 1, createdAt: new Date(clock).toISOString(), sentAt: new Date(clock).toISOString(), settledAt: new Date(clock).toISOString(), messageId: "m1", result: "Rebasing.", waitingOn: WAITS } as Batch;
  const stale = workspace({ prs: [pr({ key: PR, repo: "acme/app", number: 31, snapshot: snapshot({ conflict: false }) })], batches: [answered] });
  assert.equal((decision as any).taskGone?.(stale, task), true, "the task is gone");
  assert.deepEqual(parts(stale, clock), [], "the live shape: no 'Part of #31 waits on a person'");
  const check = INVARIANTS.find(i => i.id === "a-person-part-leaves-with-its-task");
  assert.ok(check, "the invariant is registered");
  assert.equal(check.check(stale, clock), null);
  // Still conflicted, or GitHub not answering: the part stays.
  const open = { ...stale, prs: [pr({ key: PR, repo: "acme/app", number: 31, snapshot: snapshot({ conflict: true }) })] };
  assert.equal(parts(open, clock).length, 1);
  const unknown = { ...stale, prs: [pr({ key: PR, repo: "acme/app", number: 31, snapshot: snapshot({ conflict: false }), error: "rate limited" })] };
  assert.equal(parts(unknown, clock).length, 1);
});

test("an agent takes back a part it set by mistake: an explicit empty waitingOn, still in progress", async t => {
  const f = await fixture(t, conflicted());
  const first = await sendOne(f);
  await f.engine.acknowledge("main-agent", first.id, "in_progress", "Rebasing.", undefined, undefined, "Waiting on my subagent's report.");
  assert.equal(parts(await f.get(), f.now()).length, 1);
  // Leaving waitingOn out on the same answer is refused as before (nothing to restate).
  await assert.rejects(f.engine.acknowledge("main-agent", first.id, "in_progress", "Still rebasing."), /not awaiting acknowledgment/);
  await f.engine.acknowledge("main-agent", first.id, "in_progress", "Rebasing; nothing waits on a person.", undefined, undefined, "");
  const w = await f.get();
  const b = w.batches.find(b => b.id === first.id)!;
  assert.deepEqual(parts(w, f.now()), [], "taken back");
  assert.equal(b.inProgress, true, "still in progress");
  assert.equal(b.settledAt, first.settledAt ?? b.settledAt);
  assert.equal(b.result, "Rebasing; nothing waits on a person.");
});

test("an in_progress answer on a new message with waitingOn \"\" clears the carried part", async t => {
  const f = await fixture(t, workspace({ enable_auto_sends: true, prs: [pr({ key: PR, repo: "acme/app", number: 31, snapshot: snapshot({ threads: [{ id: "t1", updatedAt: "2026-01-01T09:00:00Z" }] }) })] }));
  const first = await sendOne(f);
  await f.engine.acknowledge("main-agent", first.id, "in_progress", "On it.", undefined, undefined, "Waiting on the report agent.");
  f.advance(120_000);
  f.observe(PR, snapshot({ threads: [{ id: "t1", updatedAt: "2026-01-01T10:01:00Z" }, { id: "t2", updatedAt: "2026-01-01T10:01:30Z" }] }));
  await f.engine.tick(); f.advance(61_000); await f.engine.tick();
  const second = (await f.get()).batches.find(b => b.state === "sent")!;
  await f.engine.acknowledge("main-agent", second.id, "in_progress", "Still on it.", undefined, undefined, "");
  assert.deepEqual(parts(await f.get(), f.now()), []);
});

test("acknowledge_batch says waitingOn is only for a person", async () => {
  const { tools } = await import("../server/mcp.mjs") as { tools: unknown[][] };
  const ack = tools.find(t => t[0] === "acknowledge_batch")!;
  assert.match(String(ack[1]), /never an agent or a report/);
  assert.match(String(ack[1]), /"" clears it/);
});
