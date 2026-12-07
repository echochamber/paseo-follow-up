// Invariant 303 (every-hook-runs-every-render). 2026-12-07, the developer on 2.7.0-beta.30 in the Paseo Android app:
// Catch up's first card read "This card couldn't be shown · Cannot convert undefined value to object", thrown in
// React's updateMemo under useText (client/i18n.tsx) at CardViewBody's first line. Hermes words `undefined[1]` exactly
// so: updateMemo read `prevState[1]` from a hook slot holding undefined. useAppLocale called the host's
// useTranslation inside try/catch. A host hook that throws part-way (after its first slot, or on one render and not
// the next) is swallowed there, so the component's hook list has a different length from one render to the next and
// every later hook reads another hook's slot. These render a card through useText with such a host hook, and scan the
// client for any hook called inside a `try`.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce, useState, useSyncExternalStore, useCallback, useMemo } from "react";
import { hookCallsInTry, clientSources, read } from "./support/hook-calls";
import { existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { update(el: unknown): void; unmount(): void; root: { findAll(f: (n: { type: unknown; children?: unknown[] }) => boolean): { children?: unknown[] }[] } }; act: (f: () => void | Promise<void>) => Promise<void> };
const native = await import("@getpaseo/plugin/client" as string) as { translationHost: { set(l: string | undefined): void; hook(fn: unknown): void } };
const { useText, setAppLocaleSource } = await import("../client/i18n");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Paseo's useTranslation in its real shape (useContext, then useSyncExternalStore, then useCallback), except that its
 * first `failing` calls throw after the store's slot is made, as a getSnapshot that throws does (or before any slot,
 * `early`, as a missing provider does).
 */
function flakyTranslation(failing: number, early = false) {
  let calls = 0;
  return () => {
    const fail = calls++ < failing;
    if (fail && early) throw new Error("Plugin translations must run inside a contributed plugin surface");
    const locale = useSyncExternalStore(() => () => {}, () => { if (fail) throw new TypeError("the host's locale isn't ready"); return "en"; });
    const t = useCallback(() => "", [locale]);
    return { locale, t };
  };
}

/** A card in CardViewBody's shape: useText first, then hooks of its own (a state that starts undefined, a memo). */
function Card({ n }: { n: number }) {
  const tr = useText();
  const [later] = useState<string | undefined>(undefined);
  const label = useMemo(() => `${tr("moves.signOff")} ${n}${later ?? ""}`, [tr, n, later]);
  return createElement("Text", null, label);
}

async function renderTwice(): Promise<{ error: unknown; text: string }> {
  let r!: ReturnType<typeof create>; let error: unknown = null;
  const orig = console.error; console.error = (...a: unknown[]) => { if (!/not wrapped in act|deprecated/.test(String(a[0]))) error ??= a[0]; };
  try {
    await act(() => { r = create(createElement(Card, { n: 1 })); });
    await act(() => { r.update(createElement(Card, { n: 2 })); });
    await act(() => { r.update(createElement(Card, { n: 3 })); });
  } catch (e) { error ??= e; } finally { console.error = orig; }
  let text = ""; try { text = r.root.findAll(n => n.type === "Text").map(n => String(n.children?.[0] ?? "")).join("|"); } catch { /* unmounted by the throw */ }
  try { r?.unmount(); } catch { /* already gone */ }
  return { error, text };
}

for (const [name, hook] of [["throws after its first slot on the first render", () => flakyTranslation(1)], ["throws before any slot on the first render", () => flakyTranslation(1, true)]] as const) {
  test(`invariant 303: a card through useText draws on every render when the host's useTranslation ${name}`, async () => {
    native.translationHost.hook(hook());
    try {
      const { error, text } = await renderTwice();
      assert.equal(error, null, `a render broke: ${(error as Error)?.stack ?? String(error)}`);
      assert.match(text, /3$/, "the last render drew");
    } finally { native.translationHost.set(undefined); }
  });
}

test("invariant 303: Same as Paseo reads the app's language from the host's i18n, live, without a host hook", async () => {
  let locale: string | undefined = "en"; const listeners = new Set<() => void>();
  setAppLocaleSource(() => locale, l => { listeners.add(l); return () => listeners.delete(l); });
  const { LOCALES } = await import("../shared/i18n");
  LOCALES.zz = { moves: { signOff: "ZZ sign off" } } as never;
  try {
    const { error, text } = await renderTwice();
    assert.equal(error, null); assert.match(text, /^(Read|Sign off) 3$/, "English while the app is in English");
    let r!: ReturnType<typeof create>;
    await act(() => { r = create(createElement(Card, { n: 1 })); });
    await act(() => { locale = "zz"; for (const l of listeners) l(); });
    assert.match(r.root.findAll(n => n.type === "Text").map(n => String(n.children?.[0])).join(""), /ZZ sign off/, "the app switching language reaches a drawn card");
    await act(() => { locale = undefined; for (const l of listeners) l(); });
    assert.match(r.root.findAll(n => n.type === "Text").map(n => String(n.children?.[0])).join(""), /^(Read|Sign off) 1$/, "no app language: English");
    r.unmount();
  } finally { delete LOCALES.zz; setAppLocaleSource(() => undefined); }
});

test("invariant 303: no client code calls a hook inside a try block", () => {
  const root = new URL("..", import.meta.url).pathname;
  const found = clientSources(root).flatMap(f => hookCallsInTry(read(root, f), f)).map(h => `${h.file}:${h.line}: ${h.text}`);
  assert.deepEqual(found, [], "a hook in a try can be skipped part-way, and every later hook then reads another's slot: call it unconditionally, or read the host through a non-hook source");
});

test("the scan finds a hook in a try, and not one in a function made there", () => {
  const src = `function A() { try { const x = useFoo(); host.useBar!({}); } catch {} }\nfunction B() { try { const f = () => useFoo(); } catch {} useBaz(); }`;
  assert.deepEqual(hookCallsInTry(src, "x.tsx").map(h => h.line), [1, 1]);
});

/** The client files `entry` reaches through relative imports. */
function reaches(root: string, entry: string): Set<string> {
  const seen = new Set<string>(); const todo = [entry];
  while (todo.length) {
    const f = todo.pop()!; if (seen.has(f)) continue; seen.add(f);
    for (const m of read(root, f).matchAll(/from "(\.[^"]+)"/g)) {
      const base = normalize(join(dirname(f), m[1]!));
      const hit = [".tsx", ".ts", "/index.tsx", "/index.ts"].map(x => base + x).find(x => existsSync(join(root, x)));
      if (hit) todo.push(hit);
    }
  }
  return seen;
}

test("invariant 303: the toast layer, Follow-up's own React root outside Paseo's providers, never reaches a host hook that needs them", () => {
  // Every Paseo surface sits inside PluginInstallationProvider (client/composers.ts cites where); the toast layer is
  // mounted with AppRegistry on its own root, so the composers hook there would throw on every render.
  const root = new URL("..", import.meta.url).pathname;
  const files = reaches(root, "client/toasts.tsx");
  assert.ok(files.has("client/toast-store.ts"), "the walk follows imports");
  for (const hostOnly of ["client/composers.ts", "client/put-in-chat.ts", "client/chat-seen.tsx", "client/i18n.tsx"]) assert.ok(!files.has(hostOnly), `client/toasts.tsx reaches ${hostOnly}`);
});
