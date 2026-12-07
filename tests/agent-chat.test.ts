// the-chat-is-paseo-s-own-while-awake (AGENTS.md invariant 172, the Chat section). Paseo 0.20 lets a plugin embed an
// agent's conversation as its tab shows it (`<AgentChat>` in @getpaseo/plugin/client/ui). On a Paseo that has it, the
// Chat section's body for a loaded agent is Paseo's own chat, without its composer: the reply box stays Follow-up's
// (its draft is the agent composer's own draft, invariant 173; an embed's composer edits a draft of its own, and it
// lists the agent's slash commands at mount, which loads an unloaded agent). An unloaded agent keeps Follow-up's saved
// read (reading its timeline can load it, invariant 1), and an older Paseo keeps today's body. The decision costs no
// extra read: it rides the one snapshot useTurn already takes, and the embed replaces the live timeline read.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
type Rendered = { root: Node & { findAll(f: (n: Node) => boolean): Node[] }; toJSON(): unknown; update(el: unknown): void; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Rendered; act: (f: () => Promise<void> | void) => Promise<void> };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = await import("./support/native/plugin-client.mjs" as string) as { paseoHost: { set(api: unknown): void }; rpc: { reply: (name: string, input: unknown) => unknown }; rpcCalls: { name: string; input: unknown }[] };
const ui = await import("./support/native/plugin-ui.mjs" as string) as { agentChatHost: { set(on: boolean): void }; agentChatMounts: { agentId: string; composer?: unknown }[] };
const { resetTurnCache } = await import("../client/turn-view");
const { RecentSteps } = await import("../client/agent-card");
const colors = new Proxy({}, { get: () => "#888888" });
const textOf = (n: unknown): string => typeof n === "string" ? n : n && typeof n === "object" && "children" in n ? ((n as Node).children ?? []).map(textOf).join("") : "";
/** The embeds on screen, read off the rendered output (what the stand-in draws: `AgentChat <agentId>`). */
const embeds = (r: Rendered) => JSON.stringify(r.toJSON()).match(/"AgentChat [^"]*"/g) ?? [];

/** A fake agent handle: loaded (a snapshot with `activeTurn`) or not, counting timeline reads. */
function agent(loaded: boolean) {
  const reads = { timeline: 0, refresh: 0 };
  const snapshot = loaded ? { status: "idle", activeTurn: null } : null;
  const handle = {
    status: "idle",
    refresh: async () => { reads.refresh++; return snapshot; },
    current: () => snapshot,
    timeline: { refetch: async () => { reads.timeline++; return { entries: [{ seqStart: 1, item: { type: "assistant_message", text: "live reply" } }] }; }, subscribe: () => () => undefined },
  };
  host.paseoHost.set({ agents: { ref: () => handle } });
  return reads;
}
const props = (agentId: string, extra: Record<string, unknown> = {}) => ({ agentId, name: "Main agent", theme: { colors }, compact: false, steps: 6, place: "home", reply: true, ...extra });
const quiet = async (f: () => Promise<void>) => { const orig = console.error; console.error = () => {}; try { await f(); } finally { console.error = orig; } };
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); });
/** Settles React between checks (an update inside one act scope only lands when it ends), failing with `label` after `ms`. */
async function waitFor(check: () => boolean, label: string, ms = 5_000) {
  const end = Date.now() + ms;
  while (!check()) { if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${label}`); await settle(); }
}

test("the-chat-is-paseo-s-own-while-awake: on Paseo 0.20 a loaded agent's Chat is Paseo's own chat, without its composer", async () => {
  resetTurnCache(); ui.agentChatHost.set(true); ui.agentChatMounts.length = 0; host.rpcCalls.length = 0;
  const reads = agent(true);
  let r!: Rendered;
  await quiet(async () => {
    await act(() => { r = create(ce(RecentSteps as never, props("a-awake") as never)); });
    await waitFor(() => embeds(r).length === 1, "the Chat section to embed Paseo's chat");
  });
  assert.equal(ui.agentChatMounts.at(-1)!.agentId, "a-awake");
  assert.equal(ui.agentChatMounts.at(-1)!.composer, false, "the embed brought its own composer (its own draft, and a slash-command list that loads the agent)");
  assert.equal(reads.timeline, 0, "Follow-up read the timeline too: the embed replaces the live read, it doesn't add one");
  assert.equal(reads.refresh, 1, "one snapshot decides, the one useTurn already takes");
  assert.ok(!host.rpcCalls.some(c => c.name === "follow.agent-turn"), "a loaded agent read its saved transcript");
  // The reply box stays Follow-up's (the agent composer's own draft, images).
  assert.ok(r.root.findAll(n => n.props?.placeholder === "Reply to Main agent").length > 0, "the reply box went missing under the embed");
  r.unmount();
});

test("the-chat-is-paseo-s-own-while-awake: a remount paints the embed at once, never passing through a spinner", async () => {
  resetTurnCache(); ui.agentChatHost.set(true);
  agent(true);
  let r!: Rendered;
  await quiet(async () => {
    await act(() => { r = create(ce(RecentSteps as never, props("a-again") as never)); });
    await waitFor(() => embeds(r).length === 1, "the first embed");
    r.unmount();
    await act(() => { r = create(ce(RecentSteps as never, props("a-again") as never)); });
  });
  assert.equal(embeds(r).length, 1, "the first paint after a remount wasn't the embed");
  await settle();
  r.unmount();
});

test("the-chat-is-paseo-s-own-while-awake: an unloaded agent keeps its saved chat (no embed, never woken)", async () => {
  resetTurnCache(); ui.agentChatHost.set(true); ui.agentChatMounts.length = 0; host.rpcCalls.length = 0;
  const reads = agent(false);
  host.rpc.reply = name => name === "follow.agent-turn" ? { turn: { rows: [{ kind: "reply", text: "saved reply" }], empty: false }, at: null } : null;
  let r!: Rendered;
  await quiet(async () => {
    await act(() => { r = create(ce(RecentSteps as never, props("a-asleep") as never)); });
    await waitFor(() => textOf(r.root).includes("saved reply"), "the saved chat");
  });
  assert.equal(ui.agentChatMounts.length, 0, "an unloaded agent was embedded: Paseo's chat may load it to read its history");
  assert.equal(reads.timeline, 0, "an unloaded agent's timeline was read");
  r.unmount();
});

test("the-chat-is-paseo-s-own-while-awake: an older Paseo (no AgentChat) keeps Follow-up's live read", async () => {
  resetTurnCache(); ui.agentChatHost.set(false);
  const reads = agent(true);
  let r!: Rendered;
  await quiet(async () => {
    await act(() => { r = create(ce(RecentSteps as never, props("a-old") as never)); });
    await waitFor(() => textOf(r.root).includes("live reply"), "the live read");
  });
  assert.equal(embeds(r).length, 0);
  assert.equal(reads.timeline, 1);
  r.unmount();
});

test("the-chat-is-paseo-s-own-while-awake: folded, the embed unmounts (Paseo stops observing the agent)", async () => {
  resetTurnCache(); ui.agentChatHost.set(true);
  agent(true);
  let r!: Rendered;
  await quiet(async () => {
    await act(() => { r = create(ce(RecentSteps as never, props("a-fold") as never)); });
    await waitFor(() => embeds(r).length === 1, "the embed");
    const fold = r.root.findAll(n => typeof n.props?.accessibilityLabel === "string" && /^Chat/.test(n.props.accessibilityLabel) && typeof n.props.onPress === "function")[0]!;
    await act(() => { fold.props.onPress(); });
  });
  assert.equal(embeds(r).length, 0, "a folded Chat kept Paseo's chat mounted, and its live observation");
  r.unmount();
  ui.agentChatHost.set(false);
});
