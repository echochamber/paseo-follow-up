// Invariant 192, `rich-text-caller-style-is-the-outer-box`. A question card passed RichText `{ flex: 1, minWidth: 0 }`
// and renderBlocks put the caller's whole style on every inner piece, the list marker included: marker and words each
// grew flex 1, so a numbered list drew its number at the left and its words halfway across. A caller's style is text
// props for the words and layout for the outer box, once: no inner piece ever carries the caller's layout.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";

register("./support/native/hooks.mjs", import.meta.url);
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));
type Json = { type: string; props: Record<string, unknown>; children: (Json | string)[] | null };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { toJSON(): Json | Json[] | null }; act: (f: () => Promise<void>) => Promise<void> };
const { StyleSheet } = await import("react-native");
const { RichText } = await import("../client/rich-text");
const colors = new Proxy({}, { get: () => "#888888" }) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A caller's style with layout (flex, padding, margins) and text props, like questions.tsx's question and answer. The
 * values are odd ones (flex 7) so an inner piece's own layout (a list item's words take flex 1) never reads as the caller's.
 */
const CALLER = [{ fontSize: 15, lineHeight: 22, color: "#123456" }, { flex: 7, minWidth: 0, paddingLeft: 19, marginTop: 3 }];
const LAYOUT = { flex: 7, paddingLeft: 19, marginTop: 3 } as const;
/** The reported caller: the question card's `{ flex: 1, minWidth: 0 }` (questions.tsx). */
const QUESTION = [{ fontSize: 15, lineHeight: 22 }, { flex: 1, minWidth: 0 }];

async function render(text: string, props: Record<string, unknown>) {
  let r: ReturnType<typeof create> | undefined;
  const orig = console.error; console.error = () => {};
  try { await act(async () => { r = create(createElement(RichText, { style: CALLER, ...props }, text)); }); } finally { console.error = orig; }
  return r!.toJSON() as Json;
}
const flat = (n: Json) => (StyleSheet.flatten(n.props.style as never) ?? {}) as Record<string, unknown>;
const carries = (n: Json) => Object.entries(LAYOUT).filter(([k, v]) => flat(n)[k] === v).map(([k]) => k);
function nodes(n: Json | string, out: Json[] = []): Json[] {
  if (typeof n === "string") return out;
  out.push(n); for (const k of n.children ?? []) nodes(k, out); return out;
}

const LIST = "Pick one before I merge:\n\n1. Ship the acme-billing fix now\n   - the retry stays as it is\n   - the flag defaults off\n2. Wait for the nightly run\n\n> A quote with **bold** words\n\n```\nnpm test\n```";
const CASES: [string, string, Record<string, unknown>][] = [
  ["a numbered list with nested bullets, Markdown colours", LIST, { markdown: colors, selectable: true }],
  ["the same without colours", LIST, {}],
  ["the same, clamped", LIST, { markdown: colors, numberOfLines: 6 }],
  ["a list item with a thumbnail", "Before and after:\n\n- ![the old header](https://example.com/a.png)\n- the new one", { markdown: colors }],
  ["text with a thumbnail, not Markdown", "The header now: ![the new header](https://example.com/b.png) ok?", { markdown: colors }],
  ["a heading and a paragraph", "## Plan\n\nMove the acme-web build first.", { markdown: colors }],
];

test("a caller's layout reaches the outer box once, never an inner piece (192)", async () => {
  for (const [name, text, props] of CASES) {
    const root = await render(text, props);
    const all = nodes(root);
    assert.deepEqual(carries(root), Object.keys(LAYOUT), `${name}: the outer box carries the caller's layout`);
    const inner = all.slice(1).filter(n => carries(n).length);
    assert.deepEqual(inner.map(n => `${n.type} ${carries(n).join(",")}`), [], `${name}: no inner piece takes the caller's layout`);
    assert.ok(all.some(n => n.type === "Text" && flat(n).color === "#123456" && flat(n).fontSize === 15), `${name}: the words keep the caller's text style`);
  }
});

test("a list marker sizes to its number; the item's words take the row (192)", async () => {
  const root = await render(LIST, { markdown: colors, style: QUESTION });
  const rows = nodes(root).filter(n => n.type === "View" && flat(n).flexDirection === "row");
  assert.equal(rows.length, 4, "two numbered items and two nested bullets");
  for (const row of rows) {
    const [marker, words] = (row.children ?? []) as Json[];
    assert.notEqual(flat(marker!).flex, 1, `marker ${JSON.stringify(marker!.children)} never grows`);
    assert.equal(flat(marker!).flexShrink, 0);
    assert.equal(flat(words!).flex, 1, "the words fill the rest of the row");
  }
  // A nested bullet sits under its parent's words: the number column (18) plus the gap (6).
  assert.deepEqual(rows.map(r => flat(r).paddingLeft), [0, 24, 24, 0], "nested bullets indent to the parent's words");
});

test("one-Text renders keep the caller's whole style on that Text (it is the outer box)", async () => {
  for (const [text, props] of [["One plain line, https://example.com/x", {}], ["One **bold** paragraph", { markdown: colors }], ["- a\n- b", { numberOfLines: 2 }]] as const) {
    const root = await render(text, props);
    assert.equal(root.type, "Text");
    assert.deepEqual(carries(root), Object.keys(LAYOUT));
    assert.deepEqual(nodes(root).slice(1).filter(n => carries(n).length).map(n => n.type), [], text);
  }
});
