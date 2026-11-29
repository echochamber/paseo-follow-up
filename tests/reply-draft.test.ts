// a-reply-draft-is-kept (AGENTS.md invariant 168). 2026-11-29, the developer about the reply box under the Chat section:
// "The text is not remembered here. I would like the text here to be the same as in the composer, and when going to the
// composer the same text and image to appear there." The words are the agent's composer draft through Paseo's public
// `useComposers` (prompt / setPrompt; 0.16+), else this agent's own kept words; images stay in Follow-up's own draft,
// since a plugin can't read or add the composer's images. Typing fast (or through an IME) never loses a keystroke to the
// composer's echo of an older write.
import test from "node:test";
import assert from "node:assert/strict";
import { createElement as ce, useSyncExternalStore } from "react";
import { DraftSync, draftTextKey } from "../shared/reply-draft";
import { growHeight, HAND_MAX } from "../shared/grow";

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { update(el: unknown): void; unmount(): void }; act: (f: () => Promise<void> | void) => Promise<void> };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { useDraftText } = await import("../client/draft-text");
const { ownText } = await import("../client/reply-draft");

/** Paseo's composer for one agent, as `useComposers` serves it: a store with a prompt. `async`: notifications arrive later. */
function fakeComposer(agents: string[]) {
  let prompt = ""; let state = { prompt, setPrompt: (t: string) => write(t) };
  const listeners = new Set<() => void>();
  const pending: string[] = [];
  let hold = false;
  const publish = (t: string) => { prompt = t; state = { prompt, setPrompt: state.setPrompt }; listeners.forEach(l => l()); };
  const write = (t: string) => { if (hold) pending.push(t); else publish(t); };
  const use = (sel: { agentId: string } | { focused: true }) => {
    const s = useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => state);
    return "agentId" in sel && agents.includes(sel.agentId) ? [s] : [];
  };
  return { use, get prompt() { return prompt; }, edit: publish, hold: () => { hold = true; }, deliver: (order: "fifo" | "reverse") => { hold = false; const all = order === "fifo" ? pending.splice(0) : pending.splice(0).reverse(); for (const t of all) publish(t); } };
}

type Draft = ReturnType<typeof useDraftText>;
function Box({ agentId, use, out }: { agentId: string | null; use: Parameters<typeof useDraftText>[1]; out: { d?: Draft } }) {
  out.d = useDraftText(agentId, use);
  return null;
}

test("a-reply-draft-is-kept: the box and the agent's composer show one text, both ways, without a reload", async () => {
  mem.clear();
  const c = fakeComposer(["a1"]);
  const out: { d?: Draft } = {};
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(ce(Box, { agentId: "a1", use: c.use, out })); });
  assert.equal(out.d!.shared, true);
  await act(() => out.d!.set("Ship it after the"));
  assert.equal(c.prompt, "Ship it after the", "the box's words reached the composer");
  await act(() => c.edit("Ship it after the review"));
  assert.equal(out.d!.value, "Ship it after the review", "an edit in the composer reached the box");
  await act(() => out.d!.clear());
  assert.equal(c.prompt, "", "Send clears the composer too");
  assert.equal(out.d!.value, "");
  r.unmount();
});

test("a-reply-draft-is-kept: typing fast while the composer echoes late and out of order loses no keystroke", async () => {
  mem.clear();
  const c = fakeComposer(["a2"]);
  const out: { d?: Draft } = {};
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(ce(Box, { agentId: "a2", use: c.use, out })); });
  c.hold();
  for (const t of ["h", "he", "hel", "hell", "hello"]) await act(() => out.d!.set(t));
  await act(() => c.deliver("reverse"));
  assert.equal(out.d!.value, "hello", "an old echo replaced the newer text");
  c.hold();
  for (const t of ["hello ", "hello w"]) await act(() => out.d!.set(t));
  await act(() => c.deliver("fifo"));
  assert.equal(out.d!.value, "hello w");
  r.unmount();
});

test("a-reply-draft-is-kept: without the composer (older Paseo, an agent it doesn't cover, no provider) the words are kept here", async () => {
  mem.clear();
  for (const [name, use] of [["no useComposers", null], ["agent not covered", fakeComposer([]).use], ["no provider", () => { throw new Error("useComposers must run inside a plugin component"); }]] as const) {
    const out: { d?: Draft } = {};
    let r!: ReturnType<typeof create>;
    await act(() => { r = create(ce(Box, { agentId: `f-${name}`, use, out })); });
    assert.equal(out.d!.shared, false, name);
    await act(() => out.d!.set(`draft for ${name}`));
    r.unmount();
    assert.equal(mem.get(draftTextKey(`f-${name}`)), `draft for ${name}`, `${name}: kept on the device`);
    // A reload: a fresh mount reads it back.
    await act(() => { r = create(ce(Box, { agentId: `f-${name}`, use, out })); });
    assert.equal(out.d!.value, `draft for ${name}`, name);
    await act(() => out.d!.clear());
    assert.equal(ownText(`f-${name}`), "", `${name}: Send clears it`);
    r.unmount();
  }
});

test("a-reply-draft-is-kept: each agent has its own draft", async () => {
  mem.clear();
  const out: { d?: Draft } = {};
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(ce(Box, { agentId: "x1", use: null, out })); });
  await act(() => out.d!.set("for x1"));
  await act(() => { r.update(ce(Box, { agentId: "x2", use: null, out })); });
  assert.equal(out.d!.value, "");
  await act(() => { r.update(ce(Box, { agentId: "x1", use: null, out })); });
  assert.equal(out.d!.value, "for x1");
  r.unmount();
});

test("DraftSync: echoes of its own writes are ignored, an outside edit wins", () => {
  const wrote: string[] = [];
  const s = new DraftSync(t => wrote.push(t));
  s.local("a"); s.local("ab");
  assert.deepEqual(wrote, ["a", "ab"]);
  assert.equal(s.incoming("a", "ab"), null);
  assert.equal(s.incoming("ab", "ab"), null);
  assert.equal(s.incoming("abc from the chat", "ab"), "abc from the chat");
  // After an outside edit, older echoes are no longer recognised as ours.
  assert.equal(s.incoming("a", "abc from the chat"), "a");
});

test("the-box-grows-with-the-words: grows from min to max, then scrolls; a hand-dragged height is the floor", () => {
  assert.equal(growHeight(10, 36, 240), 36);
  assert.equal(growHeight(120, 36, 240), 120);
  assert.equal(growHeight(900, 36, 240), 240);
  assert.equal(growHeight(50, 36, 240, 300), 300, "dragged taller: the floor");
  assert.equal(growHeight(900, 36, 240, 300), 300, "dragged past max: the new ceiling");
  assert.equal(growHeight(900, 36, 240, 2000), HAND_MAX);
});

// a-chat-beside-isn-t-repeated: the side panel beside an agent's own chat leaves that agent's Chat section out. A
// workspace panel isn't told which agent is beside it; Paseo's composers hand out one handle per agent's composer, so
// the focused composer being that agent's is the signal (public API only).
const { useChatBeside } = await import("../client/composers");
function Beside({ agentId, use, out }: { agentId: string | null; use: Parameters<typeof useChatBeside>[1]; out: { v?: boolean } }) {
  out.v = useChatBeside(agentId, use);
  return null;
}
test("a-chat-beside-isn-t-repeated: hidden only beside that same agent's chat", async () => {
  const handles = new Map<string, object>([["a", { prompt: "", setPrompt() {} }], ["b", { prompt: "", setPrompt() {} }]]);
  const host = (focused: string | null) => (sel: { agentId: string } | { focused: true }) => {
    const id = "agentId" in sel ? sel.agentId : focused;
    const h = id ? handles.get(id) : undefined;
    return (h ? [h] : []) as never;
  };
  const out: { v?: boolean } = {};
  const cases: [string | null, Parameters<typeof useChatBeside>[1], boolean, string][] = [
    ["a", host("a"), true, "the same agent's chat is beside"],
    ["a", host("b"), false, "another agent's chat is beside"],
    ["a", host(null), false, "no chat focused (Home, a phone)"],
    ["a", null, false, "a host without composers"],
    [null, host("a"), false, "no agent"],
    ["a", () => { throw new Error("no provider"); }, false, "a surface without the provider"],
    ["zzz", host(null), false, "an agent Paseo doesn't cover, nothing focused"],
  ];
  for (const [agentId, use, want, why] of cases) {
    let r!: ReturnType<typeof create>;
    await act(() => { r = create(ce(Beside, { agentId, use, out })); });
    assert.equal(out.v, want, why);
    r.unmount();
  }
});
