import test from "node:test";
import assert from "node:assert/strict";
import { updateObligation, waiveTask } from "../server/obligations";
import { tasksFor } from "../server/tasks";
import { activity as activityRows } from "../shared/activity";
import { obligationSchema, type Obligation } from "../shared/model";
import { PARITY, RPC_TOOLS } from "../server/agent-parity";
import { actionTools } from "../server/mcp.mjs";
import { CLOSED_TASK, closedTaskReason } from "../shared/finished";
import { actorBy, actorOf, agentActor } from "../shared/actor";
import { readFileSync } from "node:fs";
import { clock, workspace } from "./fixtures";

// a-developer-can-retire-one-task (#633): a workspace's main agent recorded two tasks and closed. One stopped
// mattering; the developer marks it Not needed with a short reason. That one task is waived (and says so in Activity),
// the other stays open, and no agent gets a message.

const task = (id: string, title: string, patch: Partial<Obligation> = {}): Obligation => ({ id, title, status: "waiting", afterPrs: [], evidence: "", enable_follow_up: true, revision: 2, trigger: { event: "now", delayDays: 0 }, ...patch });
const two = () => workspace({ prs: [], obligations: [task("flag", "Turn the acme-beta flag off"), task("backfill", "Backfill the acme-orders table")] });

test("Not needed waives that one task with the developer's reason; the other stays open", () => {
  const w = two();
  const before = tasksFor(w, clock).map(t => t.target).sort();
  assert.deepEqual(before, ["backfill", "flag"], "both tasks would go to the agent before");
  const o = waiveTask(w, { obligationId: "flag", expectedRevision: 2, reason: "The flag was removed in the last release.", now: clock });
  assert.equal(o.status, "waived");
  assert.equal(o.waivedBy, "developer");
  assert.equal(o.evidence, "The flag was removed in the last release.");
  assert.equal(o.finishedAt, new Date(clock).toISOString());
  assert.equal(obligationSchema.safeParse(o).success, true, "the stored task still parses");
  const other = w.obligations.find(x => x.id === "backfill")!;
  assert.equal(other.status, "waiting"); assert.equal(other.revision, 2, "the other task is untouched");
  // Nothing goes to an agent for it: no batch task names the waived one, and the open one is unchanged.
  assert.deepEqual(tasksFor(w, clock).map(t => t.target), ["backfill"]);
});

test("Activity shows the developer's Not needed with their reason", () => {
  const w = two();
  waiveTask(w, { obligationId: "flag", expectedRevision: 2, reason: "Dropped from the plan.", now: clock });
  const row = activityRows(w).find(r => r.key === "task:flag")!;
  assert.equal(row.text, "Not needed · Turn the acme-beta flag off");
  assert.equal(row.detail, "Dropped from the plan.");
  assert.equal(row.icon, "CircleSlash");
});

test("an agent's own waive still reads Task waived, and reopening clears who waived it", () => {
  const w = workspace({ prs: [], obligations: [task("flag", "Turn the acme-beta flag off", { status: "waived", evidence: "No longer needed.", finishedAt: new Date(clock).toISOString() })] });
  assert.equal(activityRows(w).find(r => r.key === "task:flag")!.text, "Task waived · Turn the acme-beta flag off");
  const v = workspace({ prs: [], obligations: [task("flag", "Turn the acme-beta flag off")] });
  waiveTask(v, { obligationId: "flag", expectedRevision: 2, reason: "Not this sprint.", now: clock });
  updateObligation(v, { id: "flag", status: "pending", now: clock });
  assert.equal(v.obligations[0].waivedBy, undefined);
});

test("Not needed needs a reason, the current revision and an open task", () => {
  const w = two();
  assert.throws(() => waiveTask(w, { obligationId: "flag", expectedRevision: 2, reason: "  ", now: clock }), /reason/);
  assert.throws(() => waiveTask(w, { obligationId: "flag", expectedRevision: 1, reason: "Gone.", now: clock }), /changed/);
  assert.throws(() => waiveTask(w, { obligationId: "nope", expectedRevision: 2, reason: "Gone.", now: clock }), /changed/);
  waiveTask(w, { obligationId: "flag", expectedRevision: 2, reason: "Gone.", now: clock });
  assert.throws(() => waiveTask(w, { obligationId: "flag", expectedRevision: w.obligations[0].revision, reason: "Again.", now: clock }), /changed/);
});

test("a blocked task's own question closes with it", () => {
  const w = workspace({ prs: [], obligations: [task("flag", "Turn the acme-beta flag off", { status: "blocked", ask: "Keep the flag for the demo?", trigger: null, enable_follow_up: false })] });
  const o = waiveTask(w, { obligationId: "flag", expectedRevision: 2, reason: "The demo moved.", now: clock });
  assert.equal(o.ask, undefined, "a waived task asks nothing");
});

test("agent parity: waive_task is a planned tool on the same RPC, and the agent's own waive stays update_obligation", () => {
  const tool = RPC_TOOLS.find(t => t.name === "waive_task");
  assert.ok(tool, "waive_task is an RPC tool");
  assert.equal(tool.rpc, "follow.waive-task");
  assert.equal(tool.kind, "planned");
  assert.deepEqual((PARITY["follow.waive-task"] as { tools: string[] }).tools, ["waive_task", "update_obligation"]);
  assert.ok(actionTools.some((t: unknown[]) => t[0] === "waive_task"), "the bridge lists it as an action");
});

test("an agent's confirmed waive_task is recorded as that agent's; a click in the app stays the developer's", () => {
  // The RPC handler records actorBy(actorOf(context)): no actor (the app) is the developer, an agent tool's actor is it.
  assert.equal(actorBy(actorOf({})), "developer");
  assert.equal(actorBy(actorOf({ actor: agentActor("helper-7") })), "agent:helper-7");
  const handler = readFileSync(new URL("../index.server.ts", import.meta.url), "utf8").match(/handle\(rpc\.waiveTaskRpc,[\s\S]*?\n {2}\}\);/)?.[0] ?? "";
  assert.match(handler, /actorBy\(actorOf\(context\)\)/, "the handler reads who acted from its context");
  assert.match(handler, /waiveTask\(w, \{[^}]*\bby\b/, "and hands it to waiveTask");

  const w = two();
  const o = waiveTask(w, { obligationId: "flag", expectedRevision: 2, reason: "The flag shipped on by default.", now: clock, by: "agent:helper-7" });
  assert.equal(o.waivedBy, "agent:helper-7");
  assert.equal(obligationSchema.parse(o).waivedBy, "agent:helper-7", "the stored form takes the agent");
  assert.equal(closedTaskReason(w, "flag"), CLOSED_TASK.notNeededByAgent, "a message it would cancel says an agent marked it");
  assert.equal(activityRows(w).find(r => r.key === "task:flag")!.text, "Not needed · Turn the acme-beta flag off");
  const v = two();
  waiveTask(v, { obligationId: "flag", expectedRevision: 2, reason: "Dropped.", now: clock });
  assert.equal(closedTaskReason(v, "flag"), CLOSED_TASK.notNeeded);
});
