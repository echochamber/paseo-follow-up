// An agent handle whose refresh() isn't a real promise must not break the agent card. 2026-12-05 verify logs on main
// printed "handle.refresh(...).catch(...).then is not a function" 9 times: useTurn chained .catch().then() straight
// onto handle.refresh(), so a handle answering with anything but a Promise (a test's deep stub, an older host's
// synchronous refresh) threw inside the effect and CardBoundary dropped the whole card. Every read of a handle's
// snapshot goes through refreshQuietly (shared/agent-load.ts) now, which always yields a real promise.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { createElement as ce } from "react";
import { refreshQuietly } from "../shared/agent-load";
import { NO_SAVED_TURN } from "../shared/turn";
import { until } from "./support/until";

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
type Rendered = { root: Node & { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Rendered; act: (f: () => Promise<void> | void) => Promise<void> };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = await import("./support/native/plugin-client.mjs" as string) as { paseoHost: { set(api: unknown): void }; rpc: { reply: (name: string, input: unknown) => unknown } };
const { resetTurnCache } = await import("../client/turn-view");
const { RecentSteps } = await import("../client/agent-card");
const colors = new Proxy({}, { get: () => "#888888" });
const textOf = (n: unknown): string => typeof n === "string" ? n : n && typeof n === "object" && "children" in n ? ((n as Node).children ?? []).map(textOf).join("") : "";

// What refresh() may answer besides a Promise: a thenable-less object with a catch, nothing at all, or a throw.
const odd: [string, () => unknown][] = [
  ["an object whose catch answers no promise (the logged \".catch(...).then is not a function\")", () => ({ catch: () => ({}) })],
  ["undefined", () => undefined],
  ["a synchronous throw", () => { throw new Error("no snapshot here"); }],
];

for (const [what, refresh] of odd) test(`the Chat section draws when refresh() answers ${what}`, async () => {
  resetTurnCache();
  host.paseoHost.set({ agents: { ref: () => ({ status: "closed", refresh, current: () => null, subscribe: () => () => {}, pendingPermissions: [] }) } });
  host.rpc.reply = name => name === "follow.agent-turn" ? { turn: null, at: null } : null;
  const printed: string[] = [];
  const orig = console.error; console.error = (...a: unknown[]) => { printed.push(a.map(String).join(" ")); };
  let r: Rendered | undefined;
  try {
    await act(() => { r = create(ce(RecentSteps as never, { agentId: "a-odd", name: "Helper", theme: { colors }, compact: false, steps: 6, place: "home" } as never)); });
    await act(() => until(() => textOf(r!.root).includes(NO_SAVED_TURN), "the saved read to land", 5_000));
    assert.deepEqual(printed.filter(l => /is not a function|couldn't be drawn/.test(l)), [], "nothing printed about the card");
    assert.ok(textOf(r!.root).includes(NO_SAVED_TURN));
  } finally {
    console.error = orig;
    r?.unmount();
  }
});

test("refreshQuietly: always a real promise that resolves, whatever refresh() does", async () => {
  for (const [, refresh] of [...odd, ["a rejection", () => Promise.reject(new Error("gone"))] as const, ["a value", async () => ({ id: "x" })] as const]) {
    const p = refreshQuietly({ refresh });
    assert.ok(p instanceof Promise);
    assert.equal(await p, undefined);
  }
});

test("no client code chains straight onto a handle's refresh()", () => {
  for (const f of readdirSync(new URL("../client/", import.meta.url)).filter(f => /\.tsx?$/.test(f))) {
    const src = readFileSync(new URL(`../client/${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /handle\??\.refresh\(\)\s*\.(then|catch|finally)\b/, `client/${f}: use refreshQuietly(handle)`);
  }
});
