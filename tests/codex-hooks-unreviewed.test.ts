import test from "node:test";
import assert from "node:assert/strict";
import { turnEndCheck, TurnEnd, type TurnEndInput } from "../server/turn-end";

/**
 * Invariant 167, a-hook-codex-doesnt-run-falls-back. Codex runs a hook only after the developer reviews it in Codex's
 * /hooks: an unreviewed or changed hook is skipped, silently. 2026-11-29 harness run (Codex 0.167, a fresh login): none
 * of Follow-up's four hooks ran, so a Codex agent's turn ended with no sync reminder, no needs_you nudge and no due
 * tasks, while the turn-end event path skipped it because Codex "has the hook".
 */

const NOW = 10_000;
/** A tracked main agent's turn the developer started, which changed something and neither synced nor called needs_you. */
const input = (over: Partial<TurnEndInput> = {}): TurnEndInput => ({
  provider: "codex", entry: { role: "main", workspaceId: "w1" },
  items: [{ type: "user_message", text: "Fix the export, please." }, { type: "tool_call", name: "shell", callId: "c1" }],
  startedAt: 1000, syncedAt: null, needsYouAt: null, nudge: true, receipt: {}, now: NOW, ...over,
});

test("a-hook-codex-doesnt-run-falls-back: a Codex agent whose Stop hook Codex doesn't run gets the turn-end checks by message", () => {
  const text = turnEndCheck(input({ hooksRun: false })).text;
  assert.match(text ?? "", /sync_workspace/, "the sync reminder");
  assert.match(text ?? "", /follow_needs_you once/, "the needs_you nudge");
});

test("a-hook-codex-doesnt-run-falls-back: while Codex runs the hook (or it isn't known yet), the event stays quiet: never both", () => {
  assert.equal(turnEndCheck(input({ hooksRun: true })).text, null);
  assert.equal(turnEndCheck(input()).text, null);
  assert.equal(turnEndCheck(input({ provider: "claude", hooksRun: false })).text, null, "only Codex skips hooks it hasn't reviewed");
});

test("a-hook-codex-doesnt-run-falls-back: the worker sends the message for that Codex agent", async () => {
  const sent: string[] = [];
  const turnEnd = new TurnEnd({
    input: async () => ({ entry: { role: "main", workspaceId: "w1" }, syncedAt: null, needsYouAt: null, nudge: true, receipt: {} }),
    saveReceipt: async () => undefined,
    send: async (_agentId, _workspaceId, text) => { sent.push(text); },
    hooksRun: provider => provider === "codex" ? false : null,
    now: () => NOW,
  });
  turnEnd.turnStarted("a1", "codex");
  const items = [{ type: "user_message", text: "Fix the export, please." }, { type: "tool_call", name: "shell", callId: "c1" }];
  await turnEnd.turnEnded({ id: "a1", provider: "codex", parentAgentId: null }, { kind: "completed" }, "t1", items);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /sync_workspace/);
});
