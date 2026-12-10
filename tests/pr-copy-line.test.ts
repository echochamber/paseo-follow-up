// A wrapped diff line copies as the patch line (invariant 331's pane): its hang under the line's own indent is drawn
// from the line's real leading whitespace, so a copy gives its own tabs and spaces, never no-break spaces.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; children: (Node | string)[]; parent: Node | null };
type Root = { root: { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Root; act: (f: () => Promise<void> | void) => Promise<void> };
const { Platform } = await import("./support/native/react-native.mjs" as string) as { Platform: { OS: string } };
const { CodeText } = await import("../client/prs");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(t: { after(f: () => void): void }, os: string, text: string, cap = 40) {
  const saved = Platform.OS; Platform.OS = os; t.after(() => { Platform.OS = saved; });
  let r!: Root;
  await act(() => { r = create(ce(CodeText as never, { text, code: true, cap, color: "#888" } as never)); });
  t.after(() => r.unmount());
  return r;
}
const textOf = (n: Node | string): string => typeof n === "string" ? n : n.children.map(textOf).join("");
const flat = (s: unknown) => ([s].flat(Infinity).filter(Boolean) as object[]).reduce((a: object, x: object) => ({ ...a, ...x }), {}) as Record<string, unknown>;
/** What a selection of the whole line copies: the outermost selectable text's words, with no unselectable part. */
function copied(r: Root): string {
  const sel = r.root.findAll(n => n.props.selectable === true && !(n.parent && hasSelectableAncestor(n.parent)));
  assert.equal(sel.length, 1, "one selectable text holds the whole line, so a copy never breaks it in two");
  return textOf(sel[0]!);
}
function hasSelectableAncestor(n: Node | null): boolean { for (; n; n = n.parent) if (n.props?.selectable === true) return true; return false; }

const LINES = ["\t\tif (retry > max) return backoff(retry, max);", "    const delay = Math.min(base * 2 ** attempt, ceiling);", "  \tmixed tabs and spaces", " ".repeat(60) + "deep();", "plain();", "      "];

for (const os of ["web", "android"]) {
  test(`a wrapped diff line copies as its patch line (${os})`, async t => {
    for (const line of LINES) {
      const r = await render(t, os, line);
      const got = copied(r);
      assert.equal(got.includes(" ") ? got : got, line.trim() === "" ? got : line, `copy of ${JSON.stringify(line)}`);
      if (line.trim() !== "") assert.equal(got, line, `copy of ${JSON.stringify(line)}`);
      assert.ok(!got.includes(" "), "no no-break spaces stand in for the indent");
    }
  });
}

test("on the web the hang is the line's own whitespace, as wide as its columns", async t => {
  const r = await render(t, "web", "\t\tif (x) {");
  const outer = r.root.findAll(n => n.props.selectable === true)[0]!;
  const lead = r.root.findAll(n => n.props.selectable !== true && textOf(n) === "\t\t" && flat(n.props.style).width !== undefined)[0];
  assert.ok(lead && hasSelectableAncestor(lead.parent), "the leading tabs are their own span inside the selectable line");
  const ls = flat(lead.props.style), os = flat(outer.props.style);
  assert.equal(ls.width, "8ch"); assert.equal(ls.marginLeft, "-8ch"); assert.equal(os.paddingLeft, "8ch");
});
