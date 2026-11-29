// a-chat-section-keeps-what-it-read (AGENTS.md invariant 167). 2026-11-29, the developer about the Chat section: "It's a bit
// jittery, sometimes just collapses and loads, when collapsed and opened it loads again." Two causes: `useTurn` reset its
// state to nothing on every run of its effect, folding included, so unfolding showed the spinner and read again; and the
// workspace view moves the agent card to the next column when Needs you appears (client/panel.tsx Columns), which
// remounts it, so it started from nothing and collapsed to a spinner. The turn read is now kept per agent: a fold, an
// unfold, a remount or a switch back paints what was read at once and refreshes it quietly.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";

register("./support/native/hooks.mjs", import.meta.url);
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { update(el: unknown): void; unmount(): void }; act: (f: () => Promise<void> | void) => Promise<void> };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = await import("./support/native/plugin-client.mjs" as string) as { paseoHost: { set(api: unknown): void }; rpc: { reply: (name: string, input: unknown) => unknown }; rpcCalls: { name: string; input: unknown }[] };
const { useTurn, resetTurnCache } = await import("../client/turn-view");

const turn = (text: string) => ({ rows: [{ kind: "reply", text }], empty: false });
// An unloaded agent: its turn comes from the saved transcript (follow.agent-turn), never its timeline.
host.paseoHost.set({ agents: { ref: () => ({ status: "idle", refresh: async () => null, current: () => null }) } });
let replies = 0;
host.rpc.reply = () => ({ turn: turn(`read ${++replies}`), at: null });

type Seen = { agentId: string; turn: unknown };
function Probe({ agentId, open, turns, seen }: { agentId: string; open: boolean; turns?: number; seen: Seen[] }) {
  const s = useTurn(agentId, open, turns);
  seen.push({ agentId, turn: s.turn });
  return null;
}
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); });

test("a-chat-section-keeps-what-it-read: folding and unfolding keeps the steps and reads quietly", async () => {
  resetTurnCache(); replies = 0;
  const seen: Seen[] = [];
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(ce(Probe, { agentId: "a1", open: true, turns: 1, seen })); });
  await settle();
  assert.deepEqual(seen.at(-1)!.turn, turn("read 1"));
  const from = seen.length;
  await act(() => { r.update(ce(Probe, { agentId: "a1", open: false, turns: 1, seen })); });
  await act(() => { r.update(ce(Probe, { agentId: "a1", open: true, turns: 1, seen })); });
  await settle();
  // Never nothing in between: no spinner, no height jump.
  assert.ok(seen.slice(from).every(s => s.turn), "the steps went blank while folded or unfolded");
  assert.deepEqual(seen.at(-1)!.turn, turn("read 2"), "unfolding refreshes");
  r.unmount();
});

test("a-chat-section-keeps-what-it-read: a remount (the card moving column) paints the last read at once", async () => {
  resetTurnCache(); replies = 0;
  const seen: Seen[] = [];
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(ce(Probe, { agentId: "a2", open: true, turns: 1, seen })); });
  await settle(); r.unmount();
  const from = seen.length;
  await act(() => { r = create(ce(Probe, { agentId: "a2", open: true, turns: 1, seen })); });
  assert.deepEqual(seen[from]!.turn, turn("read 1"), "the first paint after a remount is empty");
  await settle();
  assert.deepEqual(seen.at(-1)!.turn, turn("read 2"));
  r.unmount();
});

test("a-chat-section-keeps-what-it-read: switching agents never draws the other agent's steps, and switching back keeps them", async () => {
  resetTurnCache(); replies = 0;
  const seen: Seen[] = [];
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(ce(Probe, { agentId: "a3", open: true, turns: 1, seen })); });
  await settle();
  const a3 = seen.at(-1)!.turn;
  const from = seen.length;
  await act(() => { r.update(ce(Probe, { agentId: "b3", open: true, turns: 1, seen })); });
  assert.equal(seen[from]!.turn, null, "b3's first paint showed a3's steps");
  await settle();
  const back = seen.length;
  await act(() => { r.update(ce(Probe, { agentId: "a3", open: true, turns: 1, seen })); });
  assert.deepEqual(seen[back]!.turn, a3);
  r.unmount();
});

test("a-chat-section-keeps-what-it-read: reading back more turns keeps the rows until the longer read lands", async () => {
  resetTurnCache(); replies = 0; host.rpcCalls.length = 0;
  const seen: Seen[] = [];
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(ce(Probe, { agentId: "a4", open: true, turns: 1, seen })); });
  await settle();
  const from = seen.length;
  await act(() => { r.update(ce(Probe, { agentId: "a4", open: true, turns: 2, seen })); });
  await settle();
  assert.ok(seen.slice(from).every(s => s.turn));
  assert.deepEqual(host.rpcCalls.filter(c => c.name === "follow.agent-turn").map(c => c.input), [{ agentId: "a4", turns: 1 }, { agentId: "a4", turns: 2 }]);
  r.unmount();
});
