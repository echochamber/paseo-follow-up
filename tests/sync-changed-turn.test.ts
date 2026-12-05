import test from "node:test";
import assert from "node:assert/strict";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { named, nudgeReason, stopReason } from "../shared/agent-text.mjs";
import { fixture } from "./support/outside-hook";
import { rm as remove } from "./support/store-temp-dir";

// sync-only-after-a-changing-turn (docs/hooks.md): the Stop hook asks a tracked agent to sync only after a turn that
// changed something: a tool call that isn't Follow-up's (the turn-end event's rule, server/turn-end.ts), or a working
// tree that moved (a call that failed part way never reaches PostToolUse). An unreadable tree counts as moved. A turn
// that only answered in words costs no bookkeeping continuation (measured: two extra model requests). Fictional data.

test("a turn that only answers in words gets no sync reminder; the needs_you nudge stays", async t => {
  const f = await fixture(t);
  await f.scopes(null, null);
  await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "what should we test next?" });
  const stop = await f.fire({ hook_event_name: "Stop", stop_hook_active: false });
  assert.ok(!stop.includes(stopReason), stop);
  assert.ok(stop.includes(named(nudgeReason, true)), stop);
});

test("a turn that only did Follow-up bookkeeping gets no sync reminder", async t => {
  const f = await fixture(t);
  await f.scopes(null, null);
  await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "why this approach?" });
  await f.fire({ hook_event_name: "PostToolUse", tool_name: "mcp__paseo__follow_note_question", tool_input: { question: "Why this approach?", answer: "It keeps one read." } });
  assert.ok(!(await f.fire({ hook_event_name: "Stop", stop_hook_active: false })).includes(stopReason));
});

test("any other tool call counts as a change, Codex's code-mode exec included", async t => {
  for (const tool_name of ["Bash", "Edit", "exec", "SomeOtherTool"]) {
    const f = await fixture(t);
    await f.scopes(null, null);
    await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "carry on" });
    await f.fire({ hook_event_name: "PostToolUse", tool_name, tool_input: { command: "ls" } });
    assert.ok((await f.fire({ hook_event_name: "Stop", stop_hook_active: false })).includes(stopReason), tool_name);
  }
});

test("a read or a schema load alone changes nothing: no sync reminder", async t => {
  for (const tool_name of ["ToolSearch", "Read", "Grep"]) {
    const f = await fixture(t);
    await f.scopes(null, null);
    await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "why does the parser skip blank lines?" });
    await f.fire({ hook_event_name: "PostToolUse", tool_name, tool_input: { query: "select:mcp__paseo__follow_note_question" } });
    assert.ok(!(await f.fire({ hook_event_name: "Stop", stop_hook_active: false })).includes(stopReason), tool_name);
  }
});

test("a tree that moved with no tool seen (a call that failed part way) still gets the reminder", async t => {
  const f = await fixture(t);
  await f.scopes(null, null);
  await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "run the generator" });
  await appendFile(join(f.repo, "app.txt"), "half written\n");
  assert.ok((await f.fire({ hook_event_name: "Stop", stop_hook_active: false })).includes(stopReason));
});

test("an unreadable tree counts as moved: outside git every turn still gets the reminder", async t => {
  const f = await fixture(t);
  await f.scopes(null, null);
  await remove(join(f.repo, ".git"), { recursive: true, force: true });
  await f.fire({ hook_event_name: "UserPromptSubmit", prompt: "what should we test next?" });
  assert.ok((await f.fire({ hook_event_name: "Stop", stop_hook_active: false })).includes(stopReason));
});
