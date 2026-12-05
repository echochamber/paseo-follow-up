import test from "node:test";
import assert from "node:assert/strict";
import { updateObligation } from "../server/obligations";
import { askQuestion } from "../server/questions";
import { TASK_ID_PREFIX_MIN, UNKNOWN_ID_MAX } from "../shared/task-dup";
import { clock, workspace } from "./fixtures";

/**
 * a-task-id-resolves-or-names-the-open-tasks. 2026-11-29 live audit: 8 update_obligation calls failed with "Obligation
 * does not exist" because a context-compaction summary had shortened each task id to its first group ("dea0dd32") and
 * the agent kept using it. A unique prefix is that task; anything else names the open tasks to pick from.
 */
const MAIN = "main-agent";
const empty = () => workspace({ prs: [], obligations: [] });
const add = (w: ReturnType<typeof empty>, title: string, extra: Record<string, unknown> = {}) =>
  updateObligation(w, { title, status: "pending", caller: MAIN, now: clock, new: true, ...extra });

test("a-task-id-resolves-or-names-the-open-tasks: the id's first group updates that task", () => {
  const w = empty();
  const task = add(w, "Verify the backfill in staging");
  add(w, "Reply in the rollout thread");
  const short = task.id.slice(0, TASK_ID_PREFIX_MIN);
  const updated = updateObligation(w, { id: short, title: task.title, status: "waiting", evidence: "Waits for the deploy.", caller: MAIN, now: clock });
  assert.equal(updated.id, task.id);
  assert.equal(updated.status, "waiting");
  assert.equal(w.obligations.length, 2, "a prefix never adds a task");
});

test("a-task-id-resolves-or-names-the-open-tasks: an unknown id names each open task by full id, title and status", () => {
  const w = empty();
  const open = add(w, "Verify the backfill in staging");
  const done = add(w, "Check the alert copy", { status: "done", evidence: "Checked." });
  assert.throws(() => updateObligation(w, { id: "0000dead", title: "Anything", status: "pending", caller: MAIN, now: clock }), (e: Error) => {
    assert.match(e.message, /^No task 0000dead in this workspace\./);
    assert.ok(e.message.includes(`${open.id} "Verify the backfill in staging" (pending)`), e.message);
    assert.ok(!e.message.includes(done.id), "finished tasks aren't offered");
    return true;
  });
  assert.equal(w.obligations.length, 2, "nothing is added");
});

test("a-task-id-resolves-or-names-the-open-tasks: a short or ambiguous prefix is refused, the list is capped", () => {
  const w = empty();
  for (let i = 0; i < UNKNOWN_ID_MAX + 3; i++) add(w, `Task number ${i}`);
  const [a, b] = w.obligations;
  a.id = "abcdef01-0000-4000-8000-000000000001";
  b.id = "abcdef01-0000-4000-8000-000000000002";
  assert.throws(() => updateObligation(w, { id: a.id.slice(0, 4), title: "x", status: "pending", caller: MAIN, now: clock }), /No task abcd in this workspace/, "under 8 characters is never a prefix");
  assert.throws(() => updateObligation(w, { id: "abcdef01", title: "x", status: "pending", caller: MAIN, now: clock }), (e: Error) => {
    assert.match(e.message, /matches 2 tasks; pass the full id/);
    assert.ok(e.message.includes(a.id) && e.message.includes(b.id));
    return true;
  });
  assert.throws(() => updateObligation(w, { id: "nope-nope", title: "x", status: "pending", caller: MAIN, now: clock }), (e: Error) => {
    assert.equal(e.message.split("\n").length, 1 + UNKNOWN_ID_MAX + 1, "header, the cap, then a count");
    assert.match(e.message, /…and 3 more/);
    return true;
  });
});

test("a-task-id-resolves-or-names-the-open-tasks: no open tasks says so", () => {
  assert.throws(() => updateObligation(empty(), { id: "dea0dd32", title: "x", status: "pending", caller: MAIN, now: clock }), /has no open tasks/);
});

test("a-task-id-resolves-or-names-the-open-tasks: ask_question's task takes a prefix and stores the full id", () => {
  const w = empty();
  const task = add(w, "Pick the rollout window");
  const { question } = askQuestion(w, MAIN, { title: "Rollout window", question: "When should the rollout go out?", task: task.id.slice(0, 8) }, "work-around", clock);
  assert.equal(question.taskId, task.id);
  assert.throws(() => askQuestion(w, MAIN, { title: "Other", question: "Another?", task: "0000dead" }, "work-around", clock), /Its open tasks/);
});

test("title-kept-by-id: an update by id needs no title and keeps the stored one; a new task still needs one", () => {
  const w = empty();
  const task = add(w, "Verify the backfill in staging");
  const short = task.id.slice(0, TASK_ID_PREFIX_MIN);
  const done = updateObligation(w, { id: short, status: "done", evidence: "Backfill matched the source counts.", caller: MAIN, now: clock });
  assert.equal(done.id, task.id);
  assert.deepEqual({ title: done.title, status: done.status }, { title: "Verify the backfill in staging", status: "done" });
  updateObligation(w, { id: task.id, title: "Verify the backfill in production", status: "done", caller: MAIN, now: clock });
  assert.equal(task.title, "Verify the backfill in production", "a title given still renames");
  assert.equal(w.obligations.length, 1);
  assert.throws(() => updateObligation(w, { status: "pending", caller: MAIN, now: clock }), /^Error: title is required for a new task; an update by id keeps the stored title\.$/);
  assert.throws(() => updateObligation(w, { title: "  ", status: "pending", caller: MAIN, now: clock }), /title is required/);
});
