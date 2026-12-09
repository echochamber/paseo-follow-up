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
import { activeSlash, arrowOnScreen, listPlacement, cleanCommands, filterCommands, listHeight, listKey, nextIndex, pickCommand, slashQuery, type AgentCommand } from "../shared/agent-commands";
import { AgentCommands, CommandsStore, COMMANDS_FRESH_MS, COMMANDS_KEPT } from "../server/agent-commands";
import { trackPersistence, rm } from "./support/store-temp-dir";
import { until } from "./support/until";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

const cmd = (name: string, extra: Partial<AgentCommand> = {}): AgentCommand => ({ name, description: `${name} it`, argumentHint: "", ...extra });
const LIST = [cmd("review"), cmd("compact"), cmd("pr-comments"), cmd("security-review"), cmd("init"), cmd("acme:deploy", { kind: "skill" })];

test("`/` at the start opens; a space, a second slash or text before it closes", () => {
  assert.equal(slashQuery("/"), "");
  assert.equal(slashQuery("/rev"), "rev");
  assert.equal(slashQuery("/acme:dep"), "acme:dep");
  assert.equal(slashQuery("/review "), null);
  assert.equal(slashQuery("/review this"), null);
  assert.equal(slashQuery("fix /review"), null, "mid-message is activeSlash's inline case");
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
  assert.deepEqual(pickCommand("/rev", activeSlash("/rev")!, "review"), { text: "/review ", caret: 8 });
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
  // The ask still in flight is the one read() joins; it settles once its answer is saved.
  await slow.read("agent-1");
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
const { useSlashCommands, SlashCommandList, resetCommandCache, roomAbove, roomBelow } = await import("../client/slash-commands");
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
  // The list's outermost view: the one marked as the floating list.
  const float = () => r.root.findAll(n => n.type === "View" && n.props.testID === "slash-list")[0];
  return { view, type, press, rows, selected, words, float };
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

test("an agent never seen loaded says how to get its commands; no agent (the Assistant) never opens", async t => {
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
  await until(async () => { await act(async () => { await new Promise(res => setTimeout(res, 0)); }); return calls === 2; }, "the list to ask again while pending");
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

// ---------- the list floats over the chat (invariant 188, the-slash-list-floats) ----------
// The developer: typing `/` in the reply box grew the whole chat card while the list was open and shrank it after.
// The list was in the composer's flow; it now floats above the box, out of the flow, so the card keeps its size.

const flat = (style: unknown): Record<string, unknown> => Object.assign({}, ...[style].flat(Infinity as 1).filter(Boolean) as object[]);

test("the list floats above the box, out of the flow: opening it never changes the card's size", async t => {
  const b = await box(t);
  await b.type("/");
  const rows = flat(b.float()?.props.style);
  assert.equal(rows.position, "absolute", "out of the layout flow");
  assert.equal(rows.bottom, "100%", "anchored to the box's top edge, rising over the chat above");
  assert.equal(rows.left, 0); assert.equal(rows.right, 0);
  await b.type("/zzz");
  const status = flat(b.float()?.props.style);
  assert.equal(status.position, "absolute", "the status line (no match, reading) floats too");
});

test("the list's height is capped by the room above the box, and keeps a row when there's almost none", () => {
  // 6 rows of 36 plus padding when there's room.
  assert.equal(listHeight({ rows: 8, rowHeight: 36, room: 900 }), 6 * 36 + 8);
  assert.equal(listHeight({ rows: 2, rowHeight: 36, room: 900 }), 2 * 36 + 8, "a short list is as tall as its rows");
  assert.equal(listHeight({ rows: 8, rowHeight: 36, room: 150 }), 3 * 36 + 8, "a short chat: the whole rows that fit the room above");
  assert.equal(listHeight({ rows: 8, rowHeight: 44, room: 10 }), 44 + 8, "never less than one row");
  assert.equal(listHeight({ rows: 8, rowHeight: 36, room: null }), 6 * 36 + 8, "not measured yet (native first frame)");
});

test("the room above is up to the nearest edge that clips the box: the card, a scroll view, the visible viewport", () => {
  type El = { top: number; overflow?: string; parent?: El };
  const el = (top: number, overflow = "visible", parent?: El): El => ({ top, overflow, parent });
  const page = el(0, "visible");
  const scroller = el(40, "auto", page);
  const card = el(120, "hidden", scroller);
  const flow = el(130, "visible", card);
  const box = el(600, "visible", flow);
  type Dom = { getBoundingClientRect(): { top: number }; readonly parentElement: Dom | null; __el: El };
  const dom = (n: El): Dom => ({
    getBoundingClientRect: () => ({ top: n.top }),
    get parentElement(): Dom | null { return n.parent ? dom(n.parent) : null; },
    __el: n,
  });
  const win = { getComputedStyle: (d: { __el: El }) => ({ overflow: d.__el.overflow!, overflowY: d.__el.overflow! }), visualViewport: { offsetTop: 0 } };
  assert.equal(roomAbove(dom(box) as never, win as never), 600 - 120 - 16, "the card's top edge, less a gap above and below the list");
  card.top = -300; // the card scrolled up past the scroll view's top
  assert.equal(roomAbove(dom(box) as never, win as never), 600 - 40 - 16, "the scroll view's top");
  scroller.top = -500; card.top = -500;
  assert.equal(roomAbove(dom(box) as never, { ...win, visualViewport: { offsetTop: 200 } } as never), 600 - 200 - 16, "the visible viewport's top (a phone keyboard scrolled the page)");
});

// ---------- the `/` word at the caret, anywhere in the message (invariant 188) ----------
// The developer: the list opened only when `/` was the box's very first character; `/` after a space or a newline in
// the middle of a message showed nothing. It follows Paseo's composer (findActiveSlashCommand): the `/` word that
// ends at the caret, at the start or after whitespace; mid-message it lists only skills.

test("the list follows the `/` word at the caret, wherever it is in the message", () => {
  const at = (text: string, caret = text.length) => activeSlash(text, caret);
  assert.deepEqual(at("/rev"), { start: 0, end: 4, query: "rev", position: "start" });
  assert.deepEqual(at("fix it then /rev"), { start: 12, end: 16, query: "rev", position: "inline" });
  assert.deepEqual(at("first line\n/"), { start: 11, end: 12, query: "", position: "inline" }, "after a newline");
  assert.deepEqual(at("use /tas before shipping", "use /tas".length), { start: 4, end: 8, query: "tas", position: "inline" }, "the caret mid-text");
  assert.equal(at("use /taste now"), null, "the caret past the word");
  assert.equal(at("read /tmp/project"), null, "a path");
  assert.equal(at("and/or"), null, "a slash inside a word");
  assert.equal(at("a/b"), null);
  assert.equal(at("say \"/x"), null, "after a quote, not whitespace");
  assert.equal(at("/review "), null, "a space after the name closes it");
  assert.equal(at(""), null);
});

test("picking replaces only the `/` word and keeps the rest of the message, the caret after the command", () => {
  const range = activeSlash("use /tas before shipping", "use /tas".length)!;
  assert.deepEqual(pickCommand("use /tas before shipping", range, "taste"), { text: "use /taste before shipping", caret: "use /taste".length });
  const tail = activeSlash("fix it then /rev")!;
  assert.deepEqual(pickCommand("fix it then /rev", tail, "review"), { text: "fix it then /review ", caret: "fix it then /review ".length }, "at the end: a space, ready for arguments");
  assert.deepEqual(pickCommand("/rev", activeSlash("/rev")!, "review"), { text: "/review ", caret: 8 });
});

test("`/` after a space mid-message opens the list of skills; Enter puts the skill in place and keeps the words", async t => {
  const b = await box(t);
  await b.type("fix the retry, then /");
  assert.deepEqual(b.rows().map(n => n.props.accessibilityLabel), ["/acme:deploy, acme:deploy it"], "mid-message: skills only, as Paseo's composer");
  assert.equal(await b.press("Enter"), true);
  assert.equal(b.view.text, "fix the retry, then /acme:deploy ");
  await b.type("line one\n/rev");
  assert.match(b.words(), /No skill matches \/rev/, "a command name mid-message isn't offered");
  assert.equal(await b.press("Escape"), true, "Esc closes it");
});

test("Esc closes the mid-message list until the words change; typing on reopens it", async t => {
  const b = await box(t);
  await b.type("ship it, then /acme:deploy ");
  await b.type("ship it, then /acme:deploy /");
  assert.ok(b.rows().length > 0);
  assert.equal(await b.press("Escape"), true);
  assert.equal(b.rows().length, 0);
  await b.type("ship it, then /acme:deploy /ac");
  assert.deepEqual(b.rows().map(n => n.props.accessibilityLabel), ["/acme:deploy, acme:deploy it"]);
});

// ---------- a real popover: it opens below the box when above is cramped (invariant 188) ----------
// Review of #447: with the box near the top of its scroll view only one row fit above, while ~800 px sat free below.

test("the list opens above unless fewer than 3 rows fit there and below has more room; then below, same whole-row cap", () => {
  const p = (above: number | null, below: number | null, rows = 8) => listPlacement({ rows, rowHeight: 36, above, below });
  assert.deepEqual(p(600, 600), { side: "above", height: 6 * 36 + 8 }, "room above: above, as before");
  assert.deepEqual(p(3 * 36 + 8, 800), { side: "above", height: 3 * 36 + 8 }, "3 rows fit above: stays above");
  assert.deepEqual(p(60, 800), { side: "below", height: 6 * 36 + 8 }, "1 row above, plenty below: flips below");
  assert.deepEqual(p(60, 150), { side: "below", height: 3 * 36 + 8 }, "below is capped to whole rows too");
  assert.deepEqual(p(60, 40), { side: "above", height: 36 + 8 }, "below has less room: stays above");
  assert.deepEqual(p(2 * 36 + 8, 800, 2), { side: "above", height: 2 * 36 + 8 }, "a 2-row list that fits above stays above");
  assert.deepEqual(p(null, null), { side: "above", height: 6 * 36 + 8 }, "not measured: above");
});

test("arrows follow the screen: below, the best match is at the top, so Down moves away from the box", () => {
  assert.equal(arrowOnScreen("ArrowUp", "above"), "ArrowUp");
  assert.equal(arrowOnScreen("ArrowDown", "above"), "ArrowDown");
  assert.equal(arrowOnScreen("ArrowUp", "below"), "ArrowDown");
  assert.equal(arrowOnScreen("ArrowDown", "below"), "ArrowUp");
  // nextIndex: index 0 is the best match; "ArrowUp" (above) moves to a worse one.
  assert.equal(nextIndex(0, 5, arrowOnScreen("ArrowDown", "below")), 1, "below: Down goes to the next, worse match");
});

test("the room below runs to the nearest clipping edge under the box, past the agent card (it lets the open list out)", () => {
  type El = { top: number; bottom: number; overflow: string; card?: boolean; parent?: El };
  const el = (top: number, bottom: number, overflow: string, parent?: El, card = false): El => ({ top, bottom, overflow, parent, card });
  const page = el(0, 900, "visible");
  const scroller = el(40, 860, "auto", page);
  const card = el(100, 300, "hidden", scroller, true);
  const box = el(220, 280, "visible", card);
  type Dom = { getBoundingClientRect(): { top: number; bottom: number }; readonly parentElement: Dom | null; hasAttribute(n: string): boolean; __el: El };
  const dom = (n: El): Dom => ({ getBoundingClientRect: () => ({ top: n.top, bottom: n.bottom }), get parentElement(): Dom | null { return n.parent ? dom(n.parent) : null; }, hasAttribute: (a: string) => a === "data-follow-agent-card" && !!n.card, __el: n });
  const win = { getComputedStyle: (d: { __el: El }) => ({ overflow: d.__el.overflow, overflowY: d.__el.overflow }), visualViewport: { offsetTop: 0, height: 900 }, innerHeight: 900 };
  assert.equal(roomBelow(dom(box) as never, win as never), 860 - 280 - 16, "the scroll view's bottom, not the card's");
  assert.equal(roomBelow(dom(box) as never, { ...win, visualViewport: { offsetTop: 0, height: 500 } } as never), 500 - 280 - 16, "a phone keyboard's top");
  assert.equal(roomAbove(dom(box) as never, win as never), 220 - 100 - 16, "above still stops at the card's top");
});
