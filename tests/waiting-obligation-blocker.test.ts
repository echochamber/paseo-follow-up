import test from "node:test";
import assert from "node:assert/strict";
import { Engine, type Gateway } from "../server/engine";
import { Store } from "../server/store";
import { obligationRpc } from "../shared/contracts";
import { taskDue } from "../shared/task-due";
import { tempDir, testStore } from "./support/store-temp-dir";
import { updateObligation, waitNote } from "../server/obligations";
import { recordAnswer, syncTaskQuestions } from "../server/questions";
import type { Obligation, Workspace } from "../shared/model";
import { liveLine, needsYou } from "../shared/attention";
import { taskSummary, taskViewRows, summaryParts } from "../shared/task-view";
import { taskStatus } from "../shared/task-status";
import { nowOf } from "../shared/now";
import { INVARIANTS } from "../shared/status-invariants";
import { WAIT_STALE_HOURS, WAIT_STALE_MS } from "../shared/waiting";
import { clock, workspace, pr, snapshot } from "./fixtures";

const HOUR = 3_600_000;
const reviewerLive = { reviewer: { title: "Reviewer", state: "idle" as const } };
const base = (patch: Partial<Workspace> = {}) => workspace({ prs: [pr()], taskAgents: reviewerLive, ...patch });
const write = (w: Workspace, input: Record<string, unknown>, now = clock) =>
  updateObligation(w, { title: "Review the migration", status: "waiting", caller: "main-agent", now, ...input } as Parameters<typeof updateObligation>[1]);
const row = (w: Workspace, o: Obligation, now = clock) => taskViewRows(w, w.taskAgents, now).find(r => r.o.id === o.id)!;
const check = (w: Workspace, now = clock) => INVARIANTS.find(i => i.id === "a-waiting-obligation-names-its-blocker")!.check(w, now);

test("the stale bound for a wait on an agent or CI is 12 hours", () => {
  assert.equal(WAIT_STALE_HOURS, 12);
  assert.equal(WAIT_STALE_MS, 12 * HOUR);
});

test("a wait on the developer is a real ask in Needs you, never a waiting task", () => {
  const w = base();
  assert.throws(() => write(w, { waitingOn: { kind: "developer" } }), /ask/i, "it needs the words the developer reads");
  assert.equal(w.obligations.length, 0, "a refused write adds nothing");
  const o = write(w, { title: "Data change before the deploy", waitingOn: { kind: "developer" }, ask: "Apply the data change before deploying.", need: "action" });
  assert.equal(o.status, "blocked");
  assert.equal(o.ask, "Apply the data change before deploying.");
  assert.equal(o.waitingOn, undefined);
  assert.ok(needsYou(w, clock).some(i => i.kind === "decision" && i.obligationId === o.id), "in Needs you at once");
  syncTaskQuestions(w, clock);
  assert.ok(needsYou(w, clock).some(i => i.kind === "question"), "and as its card");
  assert.equal(row(w, o).kind, "needs-you");
  assert.equal(check(w), null);
});

test("a wait on an agent stays out of Needs you and names the agent on the task row, the status, the live line and the agent line", () => {
  const w = base();
  const o = write(w, { waitingOn: { kind: "agent", agentId: "reviewer", label: "the review agent" } });
  syncTaskQuestions(w, clock);
  assert.deepEqual(needsYou(w, clock).filter(i => i.kind === "decision" || i.kind === "question" || i.kind === "person"), []);
  assert.equal(row(w, o).meta, "Waiting on Reviewer", "the agent's Paseo title");
  assert.equal(taskStatus(o, w, w.taskAgents, clock).text, "Waiting on Reviewer");
  assert.equal(liveLine(w, clock).text, "Review the migration · waiting on Reviewer");
  const n = nowOf(w, { agentId: "main-agent", role: "main", status: "idle" }, clock);
  assert.equal(n.state.text, "Waiting on Reviewer");
  assert.equal(n.waitingOn, "Reviewer");
  assert.equal(n.needs, null);
  assert.equal(row({ ...w, taskAgents: {} }, o).meta, "Waiting on the review agent", "unknown to Paseo: the agent's own words");
  assert.equal(row({ ...w, taskAgents: { reviewer: { title: "Reviewer", state: "archived" } } }, o).meta, "Waiting on Reviewer (archived)");
  assert.equal(check(w), null);
});

test("a wait on CI or a date names it, and the date is when the task comes due", () => {
  const w = base();
  const ci = write(w, { title: "Smoke the preview", waitingOn: { kind: "ci" }, afterPrs: ["example/app#1"] });
  assert.equal(row(w, ci).meta, "Waiting on CI for #1");
  const build = write(w, { title: "Publish the image", waitingOn: { kind: "ci", label: "the nightly build" } });
  assert.equal(row(w, build).meta, "Waiting on CI · the nightly build");
  const date = write(w, { title: "Rotate the sample data", waitingOn: { kind: "date", until: "2026-01-09" } });
  assert.equal(row(w, date).meta, "Waiting until Jan 9");
  assert.equal(date.recheckAt, "2026-01-09T00:00:00.000Z");
  assert.equal(row(w, date, clock + 6 * 24 * HOUR).kind, "blocked", "a date still ahead is never stale");
  assert.equal(row(w, date, Date.parse("2026-01-10T00:00:00Z")).kind, "due");
  assert.equal(check(w), null);
});

test("waitingOn is checked: it goes with waiting, an agent is named, a date has its day; leaving waiting drops it", () => {
  const w = base();
  assert.throws(() => write(w, { status: "pending", waitingOn: { kind: "ci" } }), /status=waiting/);
  assert.throws(() => write(w, { waitingOn: { kind: "agent" } }), /agentId or label/);
  assert.throws(() => write(w, { waitingOn: { kind: "date" } }), /until/);
  assert.throws(() => write(w, { waitingOn: { kind: "date", until: "soon" } }), /until/);
  assert.throws(() => write(w, { waitingOn: { kind: "date", until: "2026-02-31" } }), /valid day/);
  assert.throws(() => write(w, { waitingOn: { kind: "ci", agentId: "reviewer" } }), /agentId/);
  const o = write(w, { waitingOn: { kind: "agent", agentId: "reviewer" } });
  write(w, { id: o.id });
  assert.equal(o.waitingOn?.kind, "agent", "a waiting update that leaves it out keeps it");
  write(w, { id: o.id, status: "working" });
  assert.equal(o.waitingOn, undefined);
});

test("a waiting task that names nothing tells the agent to name it, once, in the reply", () => {
  const w = base();
  const o = write(w, {});
  assert.match(waitNote(o)!, /waitingOn/);
  assert.match(waitNote(write(w, { id: o.id, recheck: "2026-01-02" }))!, /waitingOn/, "a recheck alone never names the blocker");
  assert.equal(waitNote(write(w, { title: "Check the alert copy", waitingOn: { kind: "ci" } })), undefined);
  assert.equal(waitNote(write(w, { title: "Read the staging alerts", afterPrs: ["example/app#1"] })), undefined, "its PRs name it");
});

test("no progress for 12 hours marks a wait on an agent or CI stale; real progress starts the count again", () => {
  const w = base();
  const o = write(w, { waitingOn: { kind: "agent", agentId: "reviewer" }, evidence: "Asked for a review." });
  assert.equal(row(w, o, clock + 11 * HOUR).kind, "blocked");
  assert.equal(row(w, o, clock + 12 * HOUR).kind, "stalled");
  assert.equal(row(w, o, clock + 13 * HOUR).meta, "Stale · waiting on Reviewer · no progress in 12h");
  assert.deepEqual(summaryParts(taskSummary(w, clock + 13 * HOUR)), { neutral: "1 open", stale: "1 stale" }, "stale, not due");
  assert.equal(liveLine(w, clock + 13 * HOUR).text, "Review the migration · stale, waiting on Reviewer");
  assert.equal(row({ ...w, taskAgents: { reviewer: { title: "Reviewer", state: "working" } } }, o, clock + 13 * HOUR).kind, "blocked", "the agent it waits on is at work");
  write(w, { id: o.id, evidence: "Asked for a review." }, clock + 10 * HOUR);
  assert.equal(row(w, o, clock + 12 * HOUR).kind, "stalled", "the same words again aren't progress");
  write(w, { id: o.id, evidence: "Review started: 2 of 5 files read." }, clock + 12 * HOUR);
  assert.equal(row(w, o, clock + 13 * HOUR).kind, "blocked");
  assert.equal(check(w, clock + 13 * HOUR), null);
});

test("the agent line and the live line name the same wait: a stale one first", () => {
  const w = base();
  write(w, { title: "Smoke the preview", waitingOn: { kind: "ci" } }, clock + 12 * HOUR);
  write(w, { title: "Review the migration", waitingOn: { kind: "agent", agentId: "reviewer" } }, clock);
  assert.match(liveLine(w, clock + 13 * HOUR).text, /stale, waiting on Reviewer/);
  assert.equal(nowOf(w, { agentId: "main-agent", role: "main", status: "idle" }, clock + 13 * HOUR).state.text, "Stale · waiting on Reviewer · no progress in 12h");
});

test("the obligation write rejects a Waiting update that still says the developer must act", async t => {
  const store = testStore(Store, await tempDir(t, "follow-wait-ask-"));
  const w = base();
  await store.mutate(state => { state.workspaces.push(w); });
  const ask = "Apply the data change before deploying.";
  const update = (patch: object) => {
    const { agentId, ...input } = obligationRpc.input.parse({
      agentId: w.mainAgentId, title: "Prepare the data change", status: "waiting", ...patch,
    });
    return store.mutateWorkspace(w.id, stored => {
      const obligation = updateObligation(stored, { ...input, caller: agentId, now: clock });
      syncTaskQuestions(stored, clock);
      return obligation;
    });
  };
  const action = await update({ waitingOn: { kind: "developer" }, ask, need: "action" });
  const before = (await store.snapshot()).workspaces[0]!;
  const card = needsYou(before, clock).find(i => i.kind === "question");
  assert.ok(card, "the developer action has a Needs you card");
  for (const [input, error] of [
    [{ waitingOn: { kind: "ci" }, ask }, /requires status=blocked/],
    [{ ask }, /requires status=blocked/],
    [{ waitingOn: { kind: "developer" } }, /open developer ask/],
  ] as const) {
    await assert.rejects(update({ ...input, id: action.id }), error);
    const stored = (await store.snapshot()).workspaces[0]!;
    assert.deepEqual(stored.obligations, before.obligations);
    assert.deepEqual(stored.questions, before.questions);
    assert.ok(needsYou(stored, clock).some(i => i.kind === "question" && i.key === card.key));
  }
  await assert.rejects(update({ title: "Publish the preview", waitingOn: { kind: "ci" }, ask }), /requires status=blocked/);
  await store.mutateWorkspace(w.id, stored => {
    const question = stored.questions.find(q => q.taskId === action.id)!;
    recordAnswer(stored, w.mainAgentId, question.id, question.options[0]!.letter, undefined, clock);
  });
  const waiting = await update({ id: action.id, waitingOn: { kind: "ci" } });
  assert.equal(waiting.status, "waiting", "the developer's answer releases the obligation");
  const after = (await store.snapshot()).workspaces[0]!;
  assert.ok(after.questions.find(q => q.taskId === action.id)?.answer, "the answer remains in history");
});

test("a Waiting update without a developer ask closes its previous task card", () => {
  for (const waitingOn of [undefined, { kind: "ci" }]) {
    const w = base();
    const task = write(w, { waitingOn: { kind: "developer" }, ask: "Apply the data change before deploying.", need: "action" });
    syncTaskQuestions(w, clock);
    assert.ok(needsYou(w, clock).some(item => item.kind === "question"));
    const { agentId, ...input } = obligationRpc.input.parse({
      id: task.id, agentId: w.mainAgentId, title: task.title, status: "waiting", waitingOn,
    });
    updateObligation(w, { ...input, caller: agentId, now: clock });
    syncTaskQuestions(w, clock);
    assert.equal(task.status, "waiting");
    assert.equal(task.ask, undefined);
    assert.ok(w.questions[0]!.closed);
    assert.equal(needsYou(w, clock).some(item => item.kind === "question"), false);
  }
});

test("an elapsed recheck leaves the CI blocker visible and stale after twelve hours", () => {
  const w = base();
  const task = write(w, { title: "Smoke the preview", waitingOn: { kind: "ci", label: "the preview build" }, recheck: "2026-01-01T11:00:00Z" });
  assert.equal(taskDue(task, w, clock + 2 * HOUR)?.due, true, "the owner can still get the existing recheck nudge");
  assert.equal(row(w, task, clock + 2 * HOUR).meta, "Waiting on CI · the preview build");
  const later = clock + 13 * HOUR;
  assert.equal(row(w, task, later).meta, "Stale · waiting on CI · the preview build · no progress in 12h");
  assert.match(taskStatus(task, w, w.taskAgents, later).text, /^Stale · waiting on CI/);
  assert.match(liveLine(w, later).text, /stale, waiting on CI/);
  assert.match(nowOf(w, { agentId: w.mainAgentId, role: "main", status: "idle" }, later).state.text, /^Stale · waiting on CI/);
  assert.equal(check(w, later), null);
});

test("the engine advances a linked CI wait on head and check changes, never on a repeat poll", async t => {
  const store = testStore(Store, await tempDir(t, "follow-wait-ci-"));
  let now = clock;
  let ci = snapshot({ checksPending: true, checksRunning: false, checksSeen: 0 });
  const w = base({ prs: [pr({ snapshot: ci })] });
  const task = write(w, { title: "Smoke the preview", waitingOn: { kind: "ci" }, afterPrs: [w.prs[0]!.key] });
  const other = write(w, { title: "Verify the nightly report", workingAgentId: "helper", waitingOn: { kind: "ci", label: "nightly" } });
  await store.mutate(state => { state.workspaces.push(w); });
  const gateway: Gateway = {
    observe: async () => ({ busy: false, reason: null, archived: false, backgroundBusy: false }),
    prepareRecovery: async () => { throw new Error("unexpected recovery"); },
    send: async () => { throw new Error("unexpected send"); },
    label: async () => {},
  };
  const engine = new Engine(store, { observe: async () => new Map([[w.prs[0]!.key, {
    snapshot: { ...ci, observedAt: new Date(now).toISOString() }, error: null,
  }]]) }, gateway, () => now);
  const tick = async () => {
    await engine.tick();
    return (await store.snapshot()).workspaces[0]!;
  };
  now += 13 * HOUR;
  let stored = await tick();
  assert.equal(row(stored, task, now).kind, "stalled");
  ci = { ...ci, head: "next-head" };
  now += HOUR;
  stored = await tick();
  assert.equal(row(stored, task, now).o.waitingOn?.since, new Date(now).toISOString());
  assert.equal(row(stored, task, now).meta, "Waiting on CI for #1");

  ci = { ...ci, checksRunning: true, checksSeen: 1 };
  now += HOUR;
  stored = await tick();
  const lastProgress = new Date(now).toISOString();
  assert.equal(row(stored, task, now).o.waitingOn?.since, lastProgress);
  assert.equal(nowOf(stored, { agentId: w.mainAgentId, role: "main", status: "idle" }, now).state.since, lastProgress);
  assert.equal(row(stored, other, now).kind, "stalled");

  now += 13 * HOUR;
  stored = await tick();
  assert.equal(row(stored, task, now).o.waitingOn?.since, lastProgress);
  assert.equal(row(stored, task, now).kind, "stalled");
});

test("an idempotent date update keeps an overdue recheck and its original revision", () => {
  const w = base();
  const waitingOn = { kind: "date", until: "2026-01-02" };
  const task = write(w, { waitingOn });
  const expired = Date.parse("2026-01-03");
  const original = { ...task };
  write(w, { id: task.id, waitingOn }, expired);
  assert.deepEqual(task, original);
  write(w, { id: task.id }, expired);
  assert.deepEqual(task, original);
  assert.equal(taskDue(task, w, expired)?.due, true);
  assert.equal(row(w, task, expired).meta, "Due since Jan 2");
});
