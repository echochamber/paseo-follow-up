// The day's dot means unseen (invariant 323): today's message is read only when the developer has seen it.
// 2026-12-09, PR 4's renders (day-message-dot-*): Home's detail pane shows the Overseer panel with nothing selected,
// and the panel marked the message read as soon as Home drew, even in a background window at 09:00, so a desktop
// never showed the dot. Shown on its own the panel now waits until it is on screen in a visible, focused window for
// SEEN_DWELL_MS; opened on purpose (the Overseer row, the day's card, the phone's screen) it is read at once.
// Every string and number here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { createElement as ce } from "react";
import { testQueryClient } from "./support/query-client";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, unknown> };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { root: { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void }; act: (f: () => Promise<void> | void) => Promise<void> };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const colors = new Proxy({}, { get: () => "#888888" });
const theme = new Proxy({ colors }, { get: (t, k) => (k in t ? t[k as keyof typeof t] : colors) }) as never;
const wait = (ms: number) => act(() => new Promise<void>(r => setTimeout(r, ms)));

// A browser window: visible, focused or not, with focus and blur events.
const listeners = new Map<string, Set<() => void>>();
const on = (type: string, fn: () => void) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(fn); };
const off = (type: string, fn: () => void) => { listeners.get(type)?.delete(fn); };
let focused = false;
const g = globalThis as Record<string, unknown>;
g.document = { visibilityState: "visible", hasFocus: () => focused, addEventListener: on, removeEventListener: off };
g.window = { addEventListener: on, removeEventListener: off };
const fire = (type: string) => act(() => { for (const f of [...listeners.get(type) ?? []]) f(); });

const { OverseerPanel } = await import("../client/overseer-panel");
const { SEEN_DWELL_MS } = await import("../client/daily-message");
const { buildDailyMessage } = await import("../shared/daily-message");
const { buildHome } = await import("../shared/home");
const client = await import("@getpaseo/plugin/client" as string) as { rpc: { reply: (name: string) => unknown }; paseoHost: { set(api: unknown): void } };

const NOW = Date.parse("2026-03-03T09:00:00Z");
const message = buildDailyMessage({ now: NOW, timeZone: "UTC", trigger: "morning", linear: [], reviews: [], needs: [], others: [], merged: [], cleared: { line: null, titles: [] },
  nobody: [], meetings: null, chatLabel: null, sources: ["Linear"], readAt: "2026-03-03T09:00:00Z", asks: [] });
client.rpc.reply = name => name === "follow.daily-message" ? { message, running: false, timeZone: "UTC", lastRegenAt: null } : {};
client.paseoHost.set({ agents: { ref: () => ({ status: null, pendingPermissions: [], refresh: async () => {}, current: () => null, subscribe: () => () => {}, timeline: {} }) } });

async function panel(opened: boolean) {
  const noop = () => {};
  let seen = 0;
  const DAY = { key: "2026-03-03", dot: true };
  const extras = { subscribe: () => noop, day: () => DAY, seenDay: async () => { seen++; }, restartOverseer: async () => null, startOverseer: async () => {} };
  const deps = { sources: { inbox: { subscribe: () => noop, version: () => 0, overseer: () => null }, extras }, openSettings: noop, openQueue: noop } as never;
  let r: ReturnType<typeof create> | undefined;
  await act(async () => { r = create(createElement(QueryClientProvider, { client: testQueryClient() }, createElement(OverseerPanel, { theme, compact: false, o: null, opened,
    model: buildHome({ now: NOW, rows: [], tracked: [], paseo: [] }), onRow: noop, agentId: null, agentModel: null, restartWith: null, configured: null, deps, navigation: null }))); });
  // Drawn at a desktop pane's size.
  const root = r!.root.findAll(n => n.props.testID === "follow-up-overseer-panel")[0]!;
  await act(() => { (root.props.onLayout as (e: unknown) => void)({ nativeEvent: { layout: { width: 900, height: 800, x: 0, y: 0 } } }); });
  return { seen: () => seen, unmount: () => act(() => r!.unmount()) };
}
const { QueryClientProvider } = await import("@tanstack/react-query");

test("Home's default pane in a window nobody is looking at leaves today's message unread; focusing the window reads it", async () => {
  focused = false;
  const p = await panel(false);
  try {
    await wait(SEEN_DWELL_MS + 300);
    assert.equal(p.seen(), 0, "a background window at 09:00 never reads the message");
    focused = true; await fire("focus");
    await wait(SEEN_DWELL_MS / 3);
    assert.equal(p.seen(), 0, "a glance isn't a read: it waits the dwell");
    await wait(SEEN_DWELL_MS);
    assert.equal(p.seen(), 1, "looked at for the dwell: read, once");
  } finally { await p.unmount(); }
});

test("a hidden window doesn't read it even when focused", async () => {
  focused = true; (g.document as { visibilityState: string }).visibilityState = "hidden";
  const p = await panel(false);
  try { await wait(SEEN_DWELL_MS + 300); assert.equal(p.seen(), 0); }
  finally { await p.unmount(); (g.document as { visibilityState: string }).visibilityState = "visible"; }
});

test("opened on purpose (the Assistant row, the day's card, a phone) it is read at once", async () => {
  focused = false;
  const p = await panel(true);
  try { assert.equal(p.seen(), 1); } finally { await p.unmount(); }
});

test("Home tells the panel when it was opened on purpose: the Assistant row or view=overseer, never the default pane", () => {
  const home = readFileSync(new URL("../client/home.tsx", import.meta.url), "utf8");
  assert.match(home, /<OverseerPanel [\s\S]*?opened=\{params\.view === "overseer" \|\| selected === OVERSEER_KEY\} \/>/);
});
