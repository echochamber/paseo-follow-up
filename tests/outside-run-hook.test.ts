import test from "node:test";
import assert from "node:assert/strict";
import { appendFile, chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { named, nudgeReason, stopReason } from "../shared/agent-text.mjs";
import { RUN_ABSENT, bookkeepingTurn, statusPaths, turnEndDecision } from "../shared/turn-checks.mjs";
import { fixture, line, open } from "./support/outside-hook";
import { TurnEnd } from "../server/turn-end";
import { turnPrint } from "../server/outside-runs/turn-print";
import { rm, tempDir } from "./support/store-temp-dir";

// The outside run in the agent hook (docs/outside-runs.md#what-agents-hear): the agent line only when it changes, an
// open Progress ask counting as asked at every turn end, and a turn that moved only Progress's file asking nothing.
// The hook runs as shipped (scripts/build.mjs inlines shared/progress-run.mjs). Fictional data only.

test("the same-id line: a Follow-up Q1 and a Progress Q1 both open", async t => {
  const f = await fixture(t);
  await f.scopes(open({ sameIds: ["Q1"] }));
  assert.match(await f.fire({ hook_event_name: "SessionStart", source: "startup" }), /Q1 is open in both Follow-up and Progress: a bare "Q1 B" could mean either; ask the developer which\./);
});

test("a-bookkeeping-turn-asks-nothing: a turn that moved only Progress's file gets no sync reminder and no nudge", async t => {
  const f = await fixture(t);
  await f.scopes(open());
  await f.fire({ hook_event_name: "SessionStart", source: "startup" });
  // Ticket moves through Progress's tool (a shell call, as the catch-all command would be): the file moves, the tree doesn't.
  await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "carry on" });
  await appendFile(f.file, line("ticket.update", { id: "T01", status: "done" }));
  await f.fire({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "paseo-progress ticket done T01" } });
  assert.equal(await f.fire({ hook_event_name: "Stop", stop_hook_active: false }), "", "bookkeeping only: nothing");
  // The same with an edit to the already-changed file: the tree moved, so the sync check and the nudge stay.
  await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "and the code" });
  await appendFile(f.file, line("activity.add", { text: "Edited the draft" }));
  await new Promise(r => setTimeout(r, 15));
  await appendFile(join(f.repo, "wip.txt"), "more\n");
  await f.fire({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: join(f.repo, "wip.txt") } });
  const stop = await f.fire({ hook_event_name: "Stop", stop_hook_active: false });
  assert.ok(stop.includes(stopReason) && stop.includes(named(nudgeReason, true)), stop);
});

test("the turn that starts the run and asks through Progress asks nothing more, before the worker has read it", async t => {
  const f = await fixture(t);
  // No run yet: scopes.json names only where the file would be (the real agent's first turn, scripts/check-progress-proof.mjs).
  await rm(f.file);
  await f.scopes(null);
  await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "start a run and ask about coupons" });
  await writeFile(f.file, line("run.start", { title: "Checkout coupons" }) + line("ticket.add", { id: "T01", title: "Ticket 01: Coupon field", estimateMin: 30, status: "working" })
    + line("question.ask", { id: "Q1", title: "Coupons on sale items", question: "Should coupons apply to sale items?", options: [{ letter: "A", label: "No" }, { letter: "B", label: "Yes" }], mode: "stop" }));
  await f.fire({ hook_event_name: "PostToolUse", tool_name: "mcp__paseo__progress_question_ask", tool_input: {} });
  assert.equal(await f.fire({ hook_event_name: "Stop", stop_hook_active: false }), "", "only Progress's file came into being: no sync reminder, no nudge");
  // A turn where the file stays absent and the code changes: the usual reminder.
  await rm(f.file);
  await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "now the code" });
  await appendFile(join(f.repo, "app.txt"), "two\n");
  await f.fire({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: join(f.repo, "app.txt") } });
  assert.ok((await f.fire({ hook_event_name: "Stop", stop_hook_active: false })).includes(stopReason));
});

test("an open Progress ask from this agent counts as asked on every turn, read from the file", async t => {
  const f = await fixture(t);
  // Asked this turn through Progress's catch-all, which no ask-shape check sees: the file says so.
  await f.scopes(open());
  await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "decide" });
  await appendFile(join(f.repo, "app.txt"), "two\n");
  await appendFile(f.file, line("question.ask", { id: "Q1", title: "Coupon stacking", question: "Can two coupons stack?", options: [{ letter: "A", label: "No" }, { letter: "B", label: "Yes" }], mode: "stop" }));
  await f.fire({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "paseo-progress question ask" } });
  const asked = await f.fire({ hook_event_name: "Stop", stop_hook_active: false });
  assert.ok(asked.includes(stopReason), "the code changed: the sync check stays");
  assert.ok(!asked.includes("needs_you"), "but no nudge: it asked through Progress");
  // A later turn, the ask still open (the worker wrote it to scopes.json): still asked, no restating.
  await f.scopes(open({ asks: ["Q1"] }));
  await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "next" });
  await f.fire({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: join(f.repo, "app.txt") } });
  assert.ok(!(await f.fire({ hook_event_name: "Stop", stop_hook_active: false })).includes("needs_you"));
});

test("the bookkeeping rule: the run file moved, the tree's fingerprint didn't, no Follow-up tool ran", () => {
  const before = { run: { size: 10, mtimeMs: 1 }, tree: "t1" };
  assert.equal(bookkeepingTurn(before, { run: { size: 20, mtimeMs: 2 }, tree: "t1" }, false), true);
  assert.equal(bookkeepingTurn(before, { run: { size: 20, mtimeMs: 2 }, tree: "t2" }, false), false, "the tree moved");
  assert.equal(bookkeepingTurn(before, { run: { size: 20, mtimeMs: 2 }, tree: "t1" }, true), false, "a Follow-up tool ran");
  assert.equal(bookkeepingTurn(before, before, false), false, "nothing moved");
  assert.equal(bookkeepingTurn({ run: null, tree: "t1" }, { run: { size: 1, mtimeMs: 1 }, tree: "t1" }, false), false, "the file couldn't be read at the start");
  assert.equal(bookkeepingTurn({ run: RUN_ABSENT, tree: "t1" }, { run: { size: 1, mtimeMs: 1 }, tree: "t1" }, false), true, "the turn that starts the run");
  assert.equal(bookkeepingTurn({ run: RUN_ABSENT, tree: "t1" }, { run: RUN_ABSENT, tree: "t1" }, false), false, "still no run: nothing moved");
  assert.equal(bookkeepingTurn({ ...before, tree: null }, { run: { size: 20, mtimeMs: 2 }, tree: null }, false), false, "no git: never bookkeeping");
  assert.deepEqual(statusPaths("# branch.oid abc\n1 .M N... 100644 100644 100644 a b src/a file.ts\n2 R. N... 100644 100644 100644 a b R100 new.ts\told.ts\n? notes/\n"), ["src/a file.ts", "new.ts", "notes/"]);
  const d = turnEndDecision({ trigger: "hook", role: "main", root: true, nudgeOn: true, changed: true, synced: false, needsYouCalled: false, askedElsewhere: false, bookkeeping: true, now: 0 });
  assert.deepEqual([d.sync, d.nudge], [false, false]);
});

test("a provider without the hook gets the same: a bookkeeping turn sends nothing; an open ask counts as asked", async t => {
  const f = await fixture(t);
  const sent: string[] = [];
  const entry = { role: "main" as const, workspaceId: "w1", run: { plugin: "Progress", open: true, asks: [] as string[], sameIds: [] } };
  const turnEnd = new TurnEnd({
    input: async () => ({ entry, syncedAt: null, needsYouAt: null, nudge: true, receipt: {} }), saveReceipt: async () => undefined,
    send: async (_a, _w, text) => { sent.push(text); }, print: async () => turnPrint(f.file, f.repo),
  });
  const agent = { id: "a1", provider: "opencode", parentAgentId: null };
  // The turn start's print is taken before the agent works.
  const settle = () => new Promise(r => setTimeout(r, 100));
  const prompt = { type: "user_message", text: "Carry on with the tickets" };
  const shell = { type: "tool_call", callId: "c1", name: "shell", status: "completed", detail: { input: { command: "paseo-progress ticket done T01" } } };
  turnEnd.turnStarted("a1", "opencode"); await settle();
  await appendFile(f.file, line("ticket.update", { id: "T01", status: "done" }));
  assert.equal(await turnEnd.turnEnded(agent, { kind: "completed" }, "t1", [prompt, shell]), null, "bookkeeping only: no message");
  turnEnd.turnStarted("a1", "opencode"); await settle();
  await appendFile(f.file, line("activity.add", { text: "Edited" }));
  await appendFile(join(f.repo, "app.txt"), "two\n");
  const text = await turnEnd.turnEnded(agent, { kind: "completed" }, "t2", [prompt, shell]);
  assert.ok(text?.includes(stopReason) && text.includes("needs_you"), "the tree moved: sync and nudge");
  // An open Progress ask from this agent: the sync check stays, the nudge doesn't.
  entry.run.asks = ["Q1"];
  turnEnd.turnStarted("a1", "opencode"); await settle();
  assert.equal(await turnEnd.turnEnded(agent, { kind: "completed" }, "t3", [prompt]), null, "the reply to that message is never checked");
  await new Promise(r => setTimeout(r, 15));
  turnEnd.turnStarted("a1", "opencode"); await settle();
  await appendFile(join(f.repo, "app.txt"), "three\n");
  const asked = await turnEnd.turnEnded(agent, { kind: "completed" }, "t4", [{ type: "user_message", text: "Go on" }, shell]);
  assert.ok(asked?.includes(stopReason) && !asked.includes("needs_you"), asked ?? "");
});

/** A `git` on PATH that logs each call and, for `status`, waits `delayMs` first; everything else goes to the real git. */
async function loggingGit(t: { after(fn: () => unknown): void }, delayMs = 0) {
  const dir = await tempDir(t, "outside-git-");
  const real = execFileSync("sh", ["-c", "command -v git"]).toString().trim();
  const log = join(dir, "calls.log");
  await writeFile(join(dir, "git"), `#!/bin/sh\necho "$*" >> '${log}'\nif [ "$1" = status ]; then sleep ${delayMs / 1000}; fi\nexec '${real}' "$@"\n`);
  await chmod(join(dir, "git"), 0o755);
  return { env: { PATH: `${dir}:${process.env.PATH}` }, calls: async () => (await readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean) };
}

// Without Progress the hook still takes one tree print at a tracked turn's start, for sync-only-after-a-changing-turn
// (tests/sync-changed-turn.test.ts), and none at Stop after a tool call already counted as the change.
test("no Progress, little cost: one tree print at the turn's start, none at Stop after an edit", async t => {
  const git = await loggingGit(t);
  const f = await fixture(t, "claude", git.env);
  await f.scopes(null, null); // the worker names no runFile on a host without Progress's state folder
  await f.fire({ hook_event_name: "SessionStart", source: "startup" });
  await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "carry on" });
  await appendFile(join(f.repo, "app.txt"), "two\n");
  await f.fire({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: join(f.repo, "app.txt") } });
  assert.ok((await f.fire({ hook_event_name: "Stop", stop_hook_active: false })).includes(stopReason), "the usual reminder");
  assert.equal((await git.calls()).filter(c => c.startsWith("status")).length, 1, "one git status, at the prompt");
});

test("a git that times out or fails is a fact unknown: a run-file-only turn gets the usual reminder, never bookkeeping", async t => {
  const git = await loggingGit(t, 2000); // over TREE_GIT_TIMEOUT_MS
  const f = await fixture(t, "claude", git.env);
  await f.scopes(open());
  await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "carry on" });
  await appendFile(f.file, line("ticket.update", { id: "T01", status: "done" }));
  await f.fire({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "paseo-progress ticket done T01" } });
  const stop = await f.fire({ hook_event_name: "Stop", stop_hook_active: false });
  assert.ok(stop.includes(stopReason), stop);
  assert.ok((await git.calls()).some(c => c.startsWith("status")), "it did try git");
});
