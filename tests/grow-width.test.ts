// a-field-measures-at-its-own-width (client/grow.ts): a growing field is measured again when its width changes, not
// only when its words do. On web the field's height is its scroll height, read at the width it had then; a field
// whose width changes under a draft (Home's detail pane resized by its divider, a phone browser rotated, a pane that
// mounted before it was laid out) kept the old height: too tall after widening, scrolling inside after narrowing, or
// at its maximum when first measured at zero width (the Overseer panel's renders, 2026-12-08). All data is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { unmount(): void }; act: (f: () => Promise<void> | void) => Promise<void> };
const { Platform } = await import("./support/native/react-native.mjs" as string) as { Platform: { OS: string } };
const { useGrowHeight } = await import("../client/grow");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LINE = 20, CHAR = 8;
/** A textarea stand-in: shrunk to 0px, its scroll height is its words wrapped at its width. */
function area(text: string, width: number) {
  const el = { clientWidth: width, style: { height: "" }, get scrollHeight() { return this.style.height === "0px" ? Math.max(1, Math.ceil(text.length * CHAR / Math.max(this.clientWidth, CHAR))) * LINE : 999; } };
  return el;
}

test("a field is measured again when its width changes under the same words", async t => {
  const saved = Platform.OS; Platform.OS = "web";
  const observers: (() => void)[] = [];
  const g = globalThis as { ResizeObserver?: unknown };
  const had = g.ResizeObserver;
  g.ResizeObserver = class { constructor(private f: () => void) {} observe() { observers.push(this.f); } disconnect() {} };
  t.after(() => { Platform.OS = saved; g.ResizeObserver = had; });
  const text = "x".repeat(150); // 1200 px of words
  const el = area(text, 600);
  let height = 0;
  function Field() { const r = useGrowHeight(text, { min: 20, max: 200 }); r.ref.current ??= el; height = r.height; return null; }
  let root!: { unmount(): void };
  await act(() => { root = create(createElement(Field, null)); });
  assert.equal(height, 40, "two lines at 600 px");
  el.clientWidth = 200;
  await act(() => { for (const f of observers) f(); });
  assert.equal(height, 120, "six lines once the pane is 200 px wide, without a keystroke");
  el.clientWidth = 1200;
  await act(() => { for (const f of observers) f(); });
  assert.equal(height, 20, "one line once it is wide again");
  await act(() => root.unmount());
});
