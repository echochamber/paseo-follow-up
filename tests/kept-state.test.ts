import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { register } from "node:module";
import { createElement } from "react";

// open-work-survives-a-view-rebuild: Paseo rebuilds Follow-up's view when the window crosses 768 px (a rotate, a
// resize), so every component mounts again. What the developer has open or typed must come back.
register("./support/native/hooks.mjs", import.meta.url);
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { unmount(): void }; act: (f: () => Promise<void> | void) => Promise<void> };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { useKept, forgetKept } = await import("../client/kept");

type Seen = { value: unknown; set: (v: unknown) => void };
function Probe({ k, initial, out }: { k: string | null; initial: unknown; out: Seen }) {
  const [value, set] = useKept(k, initial);
  out.value = value; out.set = set as (v: unknown) => void;
  return null;
}

async function mount(k: string | null, initial: unknown) {
  const out = {} as Seen;
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(createElement(Probe, { k, initial, out })); });
  return { out, unmount: () => act(() => r.unmount()) };
}

test("open-work-survives-a-view-rebuild: a remount under the same key reads the value back", async () => {
  forgetKept();
  const a = await mount("panel:w1:sheet", null);
  await act(() => a.out.set({ key: "pr-142", intent: null }));
  await a.unmount();
  // The view rebuilt: the same surface mounts again and its sheet is still open.
  const b = await mount("panel:w1:sheet", null);
  assert.deepEqual(b.out.value, { key: "pr-142", intent: null });
  // Another surface or workspace keeps its own.
  const other = await mount("panel:w2:sheet", null);
  assert.equal(other.out.value, null);
  // Closed (back to the initial value): forgotten, so the next mount starts closed.
  await act(() => b.out.set(null));
  await b.unmount();
  assert.equal((await mount("panel:w1:sheet", null)).out.value, null);
  // A null key is plain state.
  const plain = await mount(null, "");
  await act(() => plain.out.set("typed"));
  await plain.unmount();
  assert.equal((await mount(null, "")).out.value, "");
});

test("open-work-survives-a-view-rebuild: a draft comes back, and a send that clears it forgets it", async () => {
  forgetKept();
  const a = await mount("ask:w1", "");
  await act(() => a.out.set("Why does the retry cap at 45 s?"));
  await a.unmount();
  const b = await mount("ask:w1", "");
  assert.equal(b.out.value, "Why does the retry cap at 45 s?");
  await act(() => b.out.set(""));
  await b.unmount();
  assert.equal((await mount("ask:w1", "")).out.value, "");
});

test("a-clear-before-close-is-kept: a value set just before the component unmounts is what a remount reads", async () => {
  // Dispatch clears its words and closes in one go after a send. React runs a queued update only on the next render,
  // and an unmounted component has none, so a write made inside the updater never happened and the sent words came back.
  forgetKept();
  const a = await mount("dispatch:query:", "");
  await act(() => a.out.set("Investigate the flaky login test"));
  await act(() => { a.out.set("Investigate the flaky login test, again"); a.out.set(""); a.unmount(); });
  assert.equal((await mount("dispatch:query:", "")).out.value, "", "the cleared field stays cleared");
  const b = await mount("dispatch:query:", "");
  await act(() => { b.out.set("half typed"); b.out.set((v: unknown) => `${v as string}, then closed`); b.unmount(); });
  assert.equal((await mount("dispatch:query:", "")).out.value, "half typed, then closed", "words not sent still come back");
});

/**
 * Every open sheet and every draft on the workspace surfaces lives in useKept, never in a component's useState. A
 * state named like one (below) declared with useState fails here; a new one that must stay local goes in EXEMPT with why.
 */
const KEPT_NAMES = ["sheet", "question", "oldQuestion", "specOpen", "laterOpen", "laterSheet", "words", "choice", "picked", "query"];
const EXEMPT: Record<string, string> = {
  // Settings screens aren't inside the rebuilt workspace view and keep their own drafts.
  "compass-settings.tsx:words": "a Settings screen's field",
  "morning-brief-settings.tsx:picked": "a Settings screen's choice",
  // A selection, not something typed: it follows the list and resets whenever the query changes.
  "new.tsx:picked": "Dispatch's highlighted row",
  // The peek's sheet is phones only: crossing 768 px leaves the phone layout, where it has no place.
  "turn-view.tsx:sheet": "the phone-only peek sheet",
};

test("open-work-survives-a-view-rebuild: no open sheet or draft is held in useState", async () => {
  const dir = new URL("../client/", import.meta.url);
  const found: string[] = [];
  for (const f of (await readdir(dir)).filter(f => f.endsWith(".tsx"))) {
    const src = await readFile(new URL(f, dir), "utf8");
    for (const m of src.matchAll(/const \[(\w+), set\w+\] = useState\b/g)) {
      if (!KEPT_NAMES.includes(m[1])) continue;
      const id = `${f}:${m[1]}`;
      if (id in EXEMPT) continue;
      found.push(id);
    }
  }
  assert.deepEqual(found, [], `kept outside the component with useKept (client/kept.ts): ${found.join(", ")}`);
});
