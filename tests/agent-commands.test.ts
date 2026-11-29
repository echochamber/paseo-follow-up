// The reply box's `/` list (docs/client.md#slash-commands). The developer: "when I type `/` it displays the suggestion
// box like in actual paseo composer?" Paseo's list_commands loads an unloaded agent to answer (its handler calls
// ensureAgentLoaded), so the worker asks only while the agent is loaded and otherwise answers with the last list
// (invariant 1). The hook and list run under the strict native stand-in, switched to web for the keys.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement as ce, useRef, useState } from "react";
import { cleanCommands, filterCommands, listKey, nextIndex, pickCommand, slashQuery, type AgentCommand } from "../shared/agent-commands";
import { AgentCommands, CommandsStore, COMMANDS_FRESH_MS, COMMANDS_KEPT } from "../server/agent-commands";
import { trackPersistence, rm } from "./support/store-temp-dir";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

const cmd = (name: string, extra: Partial<AgentCommand> = {}): AgentCommand => ({ name, description: `${name} it`, argumentHint: "", ...extra });
const LIST = [cmd("review"), cmd("compact"), cmd("pr-comments"), cmd("security-review"), cmd("init"), cmd("acme:deploy", { kind: "skill" })];

test("`/` at the start opens; a space, a second slash or text before it closes", () => {
  assert.equal(slashQuery("/"), "");
  assert.equal(slashQuery("/rev"), "rev");
  assert.equal(slashQuery("/acme:dep"), "acme:dep");
  assert.equal(slashQuery("/review "), null);
  assert.equal(slashQuery("/review this"), null);
  assert.equal(slashQuery("fix /review"), null);
  assert.equal(slashQuery(" /review"), null);
  assert.equal(slashQuery("/a/b"), null);
  assert.equal(slashQuery(""), null);
});

test("filtering: all in the provider's order for `/`, then prefix before word start before anywhere", () => {
  assert.deepEqual(filterCommands(LIST, "").map(c => c.name), LIST.map(c => c.name));
  assert.deepEqual(filterCommands(LIST, "rev").map(c => c.name), ["review", "security-review"]);
  assert.deepEqual(filterCommands(LIST, "dep").map(c => c.name), ["acme:deploy"]);
  assert.deepEqual(filterCommands(LIST, "ini").map(c => c.name), ["init"]);
  assert.deepEqual(filterCommands(LIST, "COM").map(c => c.name), ["compact", "pr-comments"], "case-insensitive, prefix first");
  assert.deepEqual(filterCommands(LIST, "zzz"), []);
});

test("a provider's list is cleaned: leading slashes, duplicates, bad entries and spaces dropped", () => {
  const raw = [{ name: "/review", description: "Review", argumentHint: "" }, { name: "review", description: "again", argumentHint: "" },
    { name: "two words", description: "", argumentHint: "" }, { nope: 1 }, { name: "skill-a", description: 5, argumentHint: "", kind: "skill" },
    { name: "odd", description: "", argumentHint: "", kind: "weird" }];
  assert.deepEqual(cleanCommands(raw), [
    { name: "review", description: "Review", argumentHint: "" },
    { name: "skill-a", description: "", argumentHint: "", kind: "skill" },
    { name: "odd", description: "", argumentHint: "", kind: undefined },
  ]);
  assert.deepEqual(cleanCommands(null), []);
});

test("keys: arrows move and wrap, Enter and Tab pick, Esc closes, modified keys and composition pass through", () => {
  assert.deepEqual(listKey({ key: "ArrowUp" }, true), { kind: "move", key: "ArrowUp" });
  assert.deepEqual(listKey({ key: "Enter" }, true), { kind: "pick" });
  assert.deepEqual(listKey({ key: "Tab" }, true), { kind: "pick" });
  assert.deepEqual(listKey({ key: "Escape" }, false), { kind: "close" }, "Esc closes even a list with nothing to pick");
  assert.equal(listKey({ key: "Enter" }, false), null, "nothing to pick: Enter is the box's");
  assert.equal(listKey({ key: "Enter", metaKey: true }, true), null, "⌘↵ still sends");
  assert.equal(listKey({ key: "Enter", shiftKey: true }, true), null, "⇧↵ is a new line");
  assert.equal(listKey({ key: "Enter", isComposing: true }, true), null);
  assert.equal(listKey({ key: "a" }, true), null);
  assert.equal(nextIndex(0, 3, "ArrowUp"), 1, "Up moves away from the box, to a worse match");
  assert.equal(nextIndex(2, 3, "ArrowUp"), 0, "and wraps");
  assert.equal(nextIndex(0, 3, "ArrowDown"), 2);
  assert.equal(pickCommand("review"), "/review ");
});

async function service(t: { after(f: () => Promise<void> | void): void }, opts: { loaded: boolean; error?: string; throws?: boolean }) {
  const dir = await mkdtemp(join(tmpdir(), "fu-commands-"));
  const store = trackPersistence(dir, new CommandsStore(dir));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let now = Date.parse("2026-11-29T10:00:00Z");
  const calls = { loaded: 0, list: 0 };
  const state = { ...opts };
  const svc = new AgentCommands({
    store,
    loaded: async () => { calls.loaded++; return state.loaded; },
    list: async () => { calls.list++; if (state.throws) throw new Error("gone"); return { commands: state.error ? [] : [cmd("review")], error: state.error ?? null }; },
    now: () => now,
  });
  return { svc, store, calls, state, dir, tick: (ms: number) => { now += ms; } };
}

test("no wake: an unloaded agent is never asked; it gets none, or the list it gave while loaded", async t => {
  const s = await service(t, { loaded: false });
  assert.deepEqual(await s.svc.read("agent-1"), { commands: [], at: null, source: "none" });
  assert.equal(s.calls.list, 0, "list_commands would load it");
  s.state.loaded = true;
  const live = await s.svc.read("agent-1", { fresh: true });
  assert.equal(live.source, "live");
  assert.deepEqual(live.commands.map(c => c.name), ["review"]);
  s.state.loaded = false;
  s.tick(COMMANDS_FRESH_MS + 1);
  const saved = await s.svc.read("agent-1");
  assert.equal(saved.source, "saved");
  assert.deepEqual(saved.commands.map(c => c.name), ["review"]);
  assert.equal(s.calls.list, 1, "unloaded again: only the saved list");
});

test("cache: a fresh list answers without asking; `fresh` asks again; concurrent reads share one request", async t => {
  const s = await service(t, { loaded: true });
  const [a, b] = await Promise.all([s.svc.read("agent-1"), s.svc.read("agent-1")]);
  assert.equal(a, b);
  assert.equal(s.calls.list, 1);
  s.tick(60_000);
  assert.equal((await s.svc.read("agent-1")).source, "saved", "under five minutes old: no request");
  assert.equal(s.calls.list, 1);
  assert.equal(s.calls.loaded, 1, "and no load check either");
  await s.svc.read("agent-1", { fresh: true });
  assert.equal(s.calls.list, 2);
});

test("a failed or refused ask keeps the saved list, and the list survives a worker restart", async t => {
  const s = await service(t, { loaded: true });
  await s.svc.read("agent-1");
  s.state.error = "Agent does not support listing commands";
  s.tick(COMMANDS_FRESH_MS + 1);
  assert.deepEqual((await s.svc.read("agent-1")).commands.map(c => c.name), ["review"]);
  s.state.error = undefined; s.state.throws = true;
  assert.equal((await s.svc.read("agent-1", { fresh: true })).source, "saved");
  const again = new AgentCommands({ store: trackPersistence(s.dir, new CommandsStore(s.dir)), loaded: async () => false, list: async () => { throw new Error("never"); } });
  assert.deepEqual((await again.read("agent-1")).commands.map(c => c.name), ["review"]);
});

test("a slow Paseo never holds the reply: pending at once, the answer saved for the next read", async t => {
  const s = await service(t, { loaded: true });
  let release!: () => void;
  const gate = new Promise<void>(res => { release = res; });
  const slow = new AgentCommands({ store: s.store, loaded: async () => true, list: async () => { await gate; return { commands: [cmd("review")], error: null }; } });
  const started = Date.now();
  const first = await slow.answer("agent-1", { waitMs: 50 });
  assert.ok(Date.now() - started < 400);
  assert.deepEqual(first, { commands: [], at: null, source: "none", pending: true });
  release();
  await new Promise(res => setTimeout(res, 20));
  const next = await slow.answer("agent-1", { waitMs: 50 });
  assert.deepEqual(next.commands.map(c => c.name), ["review"]);
  assert.ok(!next.pending);
});

test(`commands.json keeps the ${COMMANDS_KEPT} most recently asked agents`, async t => {
  const s = await service(t, { loaded: true });
  for (let i = 0; i < COMMANDS_KEPT + 3; i++) { await s.svc.read(`agent-${i}`); s.tick(1000); }
  const file = await s.store.read();
  assert.equal(Object.keys(file.agents).length, COMMANDS_KEPT);
  assert.ok(!file.agents["agent-0"] && file.agents[`agent-${COMMANDS_KEPT + 2}`]);
});

// ---------- the hook and the list, rendered ----------

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any> };
type Root = { root: { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown, o?: unknown) => Root; act: (f: () => Promise<void> | void) => Promise<void> };
const { View, Platform } = await import("./support/native/react-native.mjs" as string) as { View: unknown; Platform: { OS: string } };
const client = await import("./support/native/plugin-client.mjs" as string) as { rpc: { reply: (name: string, input: unknown) => unknown }; rpcCalls: { name: string; input: unknown }[] };
const { useSlashCommands, SlashCommandList, resetCommandCache } = await import("../client/slash-commands");
const colors = new Proxy({}, { get: () => "#888888" });
const theme = new Proxy({ colors }, { get: (tt, k) => (k in tt ? tt[k as keyof typeof tt] : colors) }) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Key = { key: string; shiftKey?: boolean; metaKey?: boolean; defaultPrevented?: boolean; preventDefault(): void; stopPropagation(): void };
async function box(t: { after(f: () => void): void }, { agentId = "agent-1" as string | null, initial = "" } = {}) {
  const saved = Platform.OS; Platform.OS = "web"; t.after(() => { Platform.OS = saved; });
  const listeners: ((e: Key) => void)[] = [];
  const node = { addEventListener: (_t: string, f: (e: Key) => void) => { listeners.push(f); }, removeEventListener() {}, focus() {} };
  const view: { text: string; set?: (v: string) => void } = { text: initial };
  function Box() {
    const [text, setText] = useState(initial);
    view.text = text; view.set = setText;
    const ref = useRef<unknown>(node);
    const model = useSlashCommands({ agentId, text, setText, inputRef: ref });
    return createElement(View, null, createElement(SlashCommandList, { model, theme, compact: false }));
  }
  let r!: Root;
  await act(() => { r = create(createElement(Box, null)); });
  t.after(() => r.unmount());
  const type = (v: string) => act(async () => { view.set!(v); await new Promise(res => setTimeout(res, 0)); });
  const press = async (key: string, mods: Partial<Key> = {}) => {
    const e: Key = { key, ...mods, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, stopPropagation() {} };
    await act(() => { listeners.forEach(f => f(e)); });
    return e.defaultPrevented;
  };
  const rows = () => r.root.findAll(n => n.type === "Pressable" && String(n.props.accessibilityLabel ?? "").startsWith("/"));
  const selected = () => rows().find(n => n.props.accessibilityState?.selected)?.props.accessibilityLabel as string | undefined;
  const words = () => r.root.findAll(n => n.type === "Text").map(n => [n.props.children].flat().join("")).join(" | ");
  return { view, type, press, rows, selected, words };
}

const reply = (commands: AgentCommand[], source = "live") => { client.rpc.reply = () => ({ commands, at: null, source }); };
test.beforeEach(() => { resetCommandCache(); client.rpcCalls.length = 0; reply(LIST); });

test("typing `/` lists the agent's commands, filters as you type, and reads once per agent", async t => {
  const b = await box(t);
  assert.equal(b.rows().length, 0, "closed until `/`");
  await b.type("/");
  assert.equal(b.rows().length, LIST.length);
  assert.equal(b.selected(), "/review, review it", "the first is highlighted");
  await b.type("/rev");
  assert.deepEqual(b.rows().map(n => n.props.accessibilityLabel), ["/security-review, security-review it", "/review, review it"], "best match last, nearest the words");
  await b.type("/review now");
  assert.equal(b.rows().length, 0, "a space closes it");
  await b.type("/");
  assert.equal(client.rpcCalls.filter(c => c.name === "follow.agent-commands").length, 1, "instant after the first open: no second read");
});

test("arrow keys move, Enter picks and inserts the command, and nothing above the field sees that Enter", async t => {
  const b = await box(t);
  await b.type("/");
  assert.equal(await b.press("ArrowUp"), true);
  assert.equal(b.selected(), "/compact, compact it");
  assert.equal(await b.press("ArrowDown"), true);
  assert.equal(await b.press("ArrowDown"), true);
  assert.equal(b.selected(), "/acme:deploy, acme:deploy it", "wraps");
  assert.equal(await b.press("Enter"), true, "Enter taken (preventDefault) while the list is open");
  assert.equal(b.view.text, "/acme:deploy ");
  assert.equal(b.rows().length, 0, "closed after the pick");
  assert.equal(await b.press("Enter"), false, "closed: Enter is the box's again");
});

test("Tab picks; Esc closes until the words change; ⌘↵ is left to the box", async t => {
  const b = await box(t);
  await b.type("/co");
  assert.equal(await b.press("Enter", { metaKey: true }), false);
  assert.equal(await b.press("Escape"), true);
  assert.equal(b.rows().length, 0);
  await b.type("/com");
  assert.ok(b.rows().length > 0, "typing again reopens it");
  assert.equal(await b.press("Tab"), true);
  assert.equal(b.view.text, "/compact ");
});

test("an agent never seen loaded says how to get its commands; no agent (the Overseer) never opens", async t => {
  reply([], "none");
  const b = await box(t);
  await b.type("/");
  assert.match(b.words(), /Commands show once this agent is running/);
  assert.equal(await b.press("Enter"), false, "nothing to pick: Enter sends as usual");
  const o = await box(t, { agentId: null });
  await o.type("/");
  assert.equal(o.rows().length, 0);
  assert.equal(client.rpcCalls.filter(c => c.name === "follow.agent-commands").length, 1, "only the agent's box read");
});

test("a pending answer shows Reading and is read again until the list arrives", async t => {
  let calls = 0;
  client.rpc.reply = () => (++calls === 1 ? { commands: [], at: null, source: "none", pending: true } : { commands: LIST, at: null, source: "saved" });
  const b = await box(t);
  await b.type("/");
  assert.match(b.words(), /Reading the agent's commands|^$/);
  await act(async () => { await new Promise(res => setTimeout(res, 1_700)); });
  assert.equal(calls, 2);
  assert.equal(b.rows().length, LIST.length);
});

test("a row the list opened under the pointer isn't chosen: hover counts only after the pointer moves", async t => {
  const listeners: Record<string, (() => void)[]> = {};
  const g = globalThis as { document?: unknown };
  const saved = g.document;
  g.document = { addEventListener: (ty: string, f: () => void) => { (listeners[ty] ??= []).push(f); }, removeEventListener() {} };
  t.after(() => { g.document = saved; });
  const b = await box(t);
  await b.type("/");
  const loop = () => b.rows().find(n => String(n.props.accessibilityLabel).startsWith("/acme:deploy"))!;
  await act(() => { loop().props.onHoverIn(); });
  assert.equal(b.selected(), "/review, review it", "the pointer never moved: the best match stays highlighted");
  await act(() => { listeners.pointermove?.forEach(f => f()); });
  await act(() => { loop().props.onHoverIn(); });
  assert.equal(b.selected(), "/acme:deploy, acme:deploy it");
});

test("no match says so", async t => {
  const b = await box(t);
  await b.type("/zzz");
  assert.match(b.words(), /No command matches \/zzz/);
});
