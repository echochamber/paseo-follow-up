// a-read-with-nothing-saved-says-so (AGENTS.md invariant 1, the Chat section). 2026-12-05, the sending renders: an
// unloaded agent with no transcript on disk (follow.agent-turn answers `turn: null`) left the workspace view's Chat
// section on its spinner for good, while the agent peek said "No saved turn for this agent." Each surface that draws a
// useTurn read decided "still reading" on its own (no turn and no error). One function decides it now, `turnPhase`
// (shared/turn.ts), and every surface draws the finished, empty read in the same words (NO_SAVED_TURN).
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { createElement as ce } from "react";
import { NO_SAVED_TURN, turnPhase } from "../shared/turn";
import { until } from "./support/until";

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
type Rendered = { root: Node & { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Rendered; act: (f: () => Promise<void> | void) => Promise<void> };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = await import("./support/native/plugin-client.mjs" as string) as { paseoHost: { set(api: unknown): void }; rpc: { reply: (name: string, input: unknown) => unknown }; rpcCalls: { name: string; input: unknown }[] };
const { resetTurnCache } = await import("../client/turn-view");
const { RecentSteps } = await import("../client/agent-card");
const colors = new Proxy({}, { get: () => "#888888" });
const textOf = (n: unknown): string => typeof n === "string" ? n : n && typeof n === "object" && "children" in n ? ((n as Node).children ?? []).map(textOf).join("") : "";

test("turnPhase: reading until a read lands; a saved read with nothing saved is finished", () => {
  const turn = { rows: [], empty: true };
  assert.equal(turnPhase({ turn: null, source: null, error: null }), "reading");
  assert.equal(turnPhase({ turn: null, source: "saved", error: null }), "none");
  assert.equal(turnPhase({ turn: null, source: null, error: "boom" }), "error");
  assert.equal(turnPhase({ turn, source: "saved", error: null }), "turn");
  assert.equal(turnPhase({ turn, source: "live", error: "stale" }), "turn");
});

test("the Chat section says there is no saved chat instead of spinning", async () => {
  resetTurnCache();
  // An unloaded agent (no snapshot): its turn comes from the saved transcript, and there is none.
  host.paseoHost.set({ agents: { ref: () => ({ status: "closed", refresh: async () => null, current: () => null }) } });
  host.rpc.reply = name => name === "follow.agent-turn" ? { turn: null, at: null } : null;
  let r!: Rendered;
  const orig = console.error; console.error = () => {};
  try {
    await act(() => { r = create(ce(RecentSteps as never, { agentId: "a-closed", name: "Main agent", theme: { colors }, compact: false, steps: 6, place: "home" } as never)); });
    // The saved read lands: the section says there is no saved chat (before the fix it stayed on its spinner).
    await act(() => until(() => host.rpcCalls.some(c => c.name === "follow.agent-turn") && textOf(r.root).includes(NO_SAVED_TURN), "the Chat section to say there is no saved chat", 5_000));
  } finally { console.error = orig; }
  assert.ok(textOf(r.root).includes(NO_SAVED_TURN));
  r.unmount();
});

test("every surface that draws a useTurn read asks turnPhase", () => {
  for (const file of ["client/agent-card.tsx", "client/home.tsx", "client/turn-view.tsx"]) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    if (!/useTurn\(/.test(src.replace(/export function useTurn/, ""))) continue;
    assert.match(src, /turnPhase\(/, `${file} draws a useTurn read without turnPhase`);
  }
});
