// Invariant 374 (`pr-bodies-read-githubs-markdown`): a PR description's GitHub extras (tables, task lists, <details>)
// read as what they are, through the one parser every surface uses, and HTML is still never rendered as HTML.
// Invented text only.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";
import { looksLikeMarkdown, markdownPlain, parseMarkdown, tableFits, type MdBlock } from "../shared/markdown";
import { bodyMarkdown } from "../shared/pr-inbox";

const one = <K extends MdBlock["kind"]>(blocks: MdBlock[], kind: K) => blocks.find(b => b.kind === kind) as Extract<MdBlock, { kind: K }>;
const words = (spans: { text: string }[]) => spans.map(s => s.text).join("");

test("pr-bodies-read-githubs-markdown: a table has its head, rows and the delimiter row's alignment", () => {
  const md = "Results:\n\n| Case | Before | After |\n| :--- | :----: | ---: |\n| cold start | 1.4 s | **0.6 s** |\n| warm `cache` | 0.3 s | 0.2 s |\n| a \\| pipe | x |\n\nAfter the table.";
  const blocks = parseMarkdown(md);
  assert.deepEqual(blocks.map(b => b.kind), ["paragraph", "table", "paragraph"]);
  const t = one(blocks, "table");
  assert.deepEqual(t.align, ["left", "center", "right"]);
  assert.deepEqual(t.head.map(words), ["Case", "Before", "After"]);
  assert.deepEqual(t.rows.map(r => r.map(words)), [["cold start", "1.4 s", "0.6 s"], ["warm cache", "0.3 s", "0.2 s"], ["a | pipe", "x", ""]]);
  assert.ok(t.rows[0]![2]!.some(s => s.bold), "cells read their inline marks");
  assert.ok(t.rows[1]![0]!.some(s => s.code));
});

test("pr-bodies-read-githubs-markdown: no leading pipes, unaligned columns, and what isn't a table stays text", () => {
  const t = one(parseMarkdown("a | b\n--- | ---\n1 | 2"), "table");
  assert.deepEqual(t.align, [null, null]);
  assert.deepEqual(t.rows.map(r => r.map(words)), [["1", "2"]]);
  // A header and delimiter with different column counts is not a table; a lone pipe in prose is prose.
  assert.ok(!parseMarkdown("| a | b |\n| --- |\n| 1 | 2 |").some(b => b.kind === "table"));
  assert.deepEqual(parseMarkdown("Use a | b in the shell.").map(b => b.kind), ["paragraph"]);
  assert.ok(!parseMarkdown("```\n| a | b |\n| - | - |\n```").some(b => b.kind === "table"), "inside a fence it's code");
});

test("pr-bodies-read-githubs-markdown: task list items carry their box, read-only words kept", () => {
  const items = parseMarkdown("- [x] Write the migration\n- [ ] Run it on staging\n  - [X] nested done\n- plain item\n1. [ ] numbered task")
    .flatMap(b => b.kind === "list" ? b.items : []);
  assert.deepEqual(items.map(i => [i.task ?? null, words(i.spans)]), [
    ["done", "Write the migration"], ["open", "Run it on staging"], ["done", "nested done"], [null, "plain item"], ["open", "numbered task"]]);
  // "[link](url)" or "[x]y" isn't a box.
  const notTask = one(parseMarkdown("- [x]y\n- [docs](https://example.com/docs)"), "list");
  assert.ok(notTask.items.every(i => !i.task));
});

test("pr-bodies-read-githubs-markdown: <details> is a fold with its summary line, closed unless it says open", () => {
  const md = "Intro.\n<details>\n<summary>Test **logs**</summary>\n\n```\nok 1 - retry\n```\n\n- one\n</details>\n\nOutro.";
  const blocks = parseMarkdown(md);
  assert.deepEqual(blocks.map(b => b.kind), ["paragraph", "details", "paragraph"]);
  const d = one(blocks, "details");
  assert.equal(words(d.summary), "Test logs");
  assert.equal(d.open, false);
  assert.deepEqual(d.blocks.map(b => b.kind), ["code", "list"]);
  // One line, nested, no summary, open, unclosed.
  const inline = one(parseMarkdown("<details><summary>Logs</summary>line one\nline two</details>"), "details");
  assert.equal(words(inline.summary), "Logs");
  assert.equal(markdownPlain(inline.blocks), "line one\nline two");
  const nested = one(parseMarkdown("<details>\n<summary>Outer</summary>\n\n<details>\n<summary>Inner</summary>\n\ndeep\n</details>\n\nafter inner\n</details>\ntail"), "details");
  assert.deepEqual(nested.blocks.map(b => b.kind), ["details", "paragraph"]);
  assert.equal(words(one(parseMarkdown("<details>\nno summary\n</details>"), "details").summary), "Details");
  assert.equal(one(parseMarkdown("<details open>\n<summary>S</summary>\nx\n</details>"), "details").open, true);
  assert.equal(markdownPlain(one(parseMarkdown("<details>\n<summary>S</summary>\nruns to the end"), "details").blocks), "runs to the end");
});

test("pr-bodies-read-githubs-markdown: nothing dropped, and every other tag is still text", () => {
  const md = "| A | B |\n|---|---|\n| one | two |\n\n- [ ] box\n\n<details><summary>More</summary>hidden words</details>\n\n<b>bold?</b> <script>x</script>";
  const plain = markdownPlain(parseMarkdown(md));
  for (const w of ["A", "B", "one", "two", "box", "More", "hidden words", "<b>bold?</b>", "<script>x</script>"]) assert.ok(plain.includes(w), w);
  for (const s of ["| a | b |\n|---|---|", "a | b\n--- | ---", "- [ ] box", "<details>\n<summary>x</summary>"]) assert.ok(looksLikeMarkdown(s), s);
});

test("pr-bodies-read-githubs-markdown: a PR body keeps <details> and <summary> for the parser, drops other tags' marks", () => {
  const body = 'Fixes the retry.<!-- template -->\n<img width="400" alt="the new screen" src="https://github.com/user-attachments/assets/1234">\n<details><summary><b>Logs</b></summary>line one<br>line two</details>';
  const md = bodyMarkdown(body);
  assert.equal(md, "Fixes the retry.\n![the new screen](https://github.com/user-attachments/assets/1234)\n<details><summary>Logs</summary>line one\nline two</details>");
  const blocks = parseMarkdown(md);
  assert.deepEqual(blocks.map(b => b.kind), ["paragraph", "details"]);
  // A <details> mid-line starts its own line.
  assert.deepEqual(parseMarkdown(bodyMarkdown("See below. <details><summary>S</summary>x</details>")).map(b => b.kind), ["paragraph", "details"]);
});

test("pr-bodies-read-githubs-markdown: a table that doesn't fit stacks its rows (never scrolls sideways)", () => {
  assert.equal(tableFits(0, 3), true, "before layout: the grid");
  assert.equal(tableFits(700, 3), true);
  assert.equal(tableFits(340, 4), false, "a phone with four columns stacks");
  assert.equal(tableFits(340, 2), true);
});

// ---------- RichText, under the phone's rules ----------

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, unknown>; children: (Node | string)[] };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { root: { findAll(f: (n: Node) => boolean): Node[] }; toJSON(): unknown }; act: (f: () => Promise<void>) => Promise<void> };
const { RichText } = await import("../client/rich-text");
const colors = new Proxy({}, { get: () => "#888888" }) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const textOf = (r: { toJSON(): unknown }) => {
  const out: string[] = [];
  const walk = (j: unknown) => { if (typeof j === "string") out.push(j); else if (Array.isArray(j)) j.forEach(walk); else if (j && typeof j === "object") for (const c of (j as { children?: unknown[] }).children ?? []) walk(c); };
  walk(r.toJSON());
  return out.join("");
};
async function render(text: string, props: Record<string, unknown> = {}) {
  let r: ReturnType<typeof create> | undefined;
  await act(async () => { r = create(ce(RichText as never, { markdown: colors, ...props } as never, text)); });
  return r!;
}

test("RichText: a table draws its cells (no raw pipes), and stacks label: value rows when narrow", async () => {
  const r = await render("| Case | Before | After |\n| --- | --- | ---: |\n| cold start | 1.4 s | 0.6 s |");
  const text = textOf(r);
  for (const w of ["Case", "Before", "After", "cold start", "1.4 s", "0.6 s"]) assert.ok(text.includes(w), w);
  assert.ok(!text.includes("|") && !text.includes("---"), `no raw table marks: ${text}`);
  const right = r.root.findAll(n => (n.props.style as unknown) !== undefined && JSON.stringify(n.props.style).includes("\"textAlign\":\"right\""));
  assert.ok(right.length >= 1, "the delimiter row's alignment reaches the cell");
  const { columnWeights } = await import("../client/rich-text");
  const t = parseMarkdown("| Endpoint | Before |\n| --- | --- |\n| a long endpoint name that wraps over many words in its cell | 1 s |");
  const [b] = t as [Extract<MdBlock, { kind: "table" }>];
  assert.deepEqual(columnWeights(b.head, b.rows), [40, 10], "the longest cell sets a column's share (capped), the short one keeps the floor");
  const [w] = parseMarkdown("| x | Percentage change |\n| - | - |\n| 1 | 2 |") as [Extract<MdBlock, { kind: "table" }>];
  assert.deepEqual(columnWeights(w.head, w.rows), [10, 21], "a head's words fit its column");
  const table = r.root.findAll(n => typeof n.props.onLayout === "function" && n.props.accessibilityLabel === "Table, 3 columns, 1 row")[0];
  assert.ok(table, "the table box measures itself");
  await act(async () => { (table!.props.onLayout as (e: unknown) => void)({ nativeEvent: { layout: { width: 200, height: 10 } } }); });
  assert.ok(r.root.findAll(n => n.props.accessibilityLabel === "Row 1").length >= 1, "narrow: stacked rows");
  assert.match(textOf(r), /Case.*cold start.*Before.*1\.4 s/);
});

test("RichText: task boxes are read-only checkboxes; a fold opens and closes on its summary", async () => {
  const r = await render("- [x] Write the migration\n- [ ] Run it on staging\n\n<details>\n<summary>Test logs</summary>\n\nok 1 - retry\n</details>");
  const boxes = r.root.findAll(n => n.props.accessibilityRole === "checkbox" && typeof n.type === "string");
  assert.deepEqual(boxes.map(b => (b.props.accessibilityState as { checked: boolean }).checked), [true, false]);
  assert.ok(boxes.every(b => !b.props.onPress && (b.props.accessibilityState as { disabled?: boolean }).disabled), "read-only");
  assert.ok(!textOf(r).includes("[x]") && !textOf(r).includes("[ ]"));
  assert.ok(textOf(r).includes("Test logs") && !textOf(r).includes("ok 1 - retry"), "closed by default");
  assert.ok(!textOf(r).includes("<details>") && !textOf(r).includes("<summary>"));
  const toggle = r.root.findAll(n => n.props.accessibilityRole === "button" && typeof n.props.onPress === "function" && (n.props.accessibilityState as { expanded?: boolean } | undefined)?.expanded === false)[0];
  assert.ok(toggle, "the summary is a button, expanded false");
  await act(async () => { (toggle!.props.onPress as () => void)(); });
  assert.ok(textOf(r).includes("ok 1 - retry"), "opened");
});

test("RichText: one-line views read tables, boxes and folds as words, no marks", async () => {
  const r = await render("- [x] done thing\n\n| A | B |\n|---|---|\n| 1 | 2 |", { numberOfLines: 1, markdown: undefined });
  const text = textOf(r);
  assert.ok(!text.includes("[x]") && !text.includes("---"), text);
  assert.ok(text.includes("done thing") && text.includes("1") && text.includes("2"));
});
