// Recent steps showed an agent's reply as raw Markdown (a literal `main` in backticks, ** around words). Agent replies
// and the developer's bubbles now go through RichText's `markdown` mode (shared/markdown.ts): the Markdown agents
// write, nothing dropped, never HTML. These check the parser, and the real RichText under the phone's rules.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { register } from "node:module";
import { createElement as ce } from "react";
import { looksLikeMarkdown, markdownPlain, parseInline, parseMarkdown, type MdBlock } from "../shared/markdown";

// ---------- the parser ----------

test("inline: code, bold, italic, both, strikethrough and links", () => {
  assert.deepEqual(parseInline("Rebased onto `main` and **pushed**."), [
    { text: "Rebased onto " }, { text: "main", code: true }, { text: " and " }, { text: "pushed", bold: true }, { text: "." }]);
  assert.deepEqual(parseInline("*maybe* _later_ ***now*** ~~never~~"), [
    { text: "maybe", italic: true }, { text: " " }, { text: "later", italic: true }, { text: " " },
    { text: "now", bold: true, italic: true }, { text: " " }, { text: "never", strike: true }]);
  assert.deepEqual(parseInline("See [the PR](https://github.com/example/app/pull/7)."), [
    { text: "See " }, { text: "the PR", url: "https://github.com/example/app/pull/7" }, { text: "." }]);
  assert.deepEqual(parseInline("**bold with `code` inside**"), [
    { text: "bold with ", bold: true }, { text: "code", bold: true, code: true }, { text: " inside", bold: true }]);
});

test("inline: what isn't Markdown reads as typed", () => {
  for (const s of ["2 * 3 * 4", "snake_case_name and __init__", "a lone ` backtick", "**unclosed", "[label](javascript:alert(1))", "~one~ tilde", "price: $5 * qty"]) {
    assert.equal(parseInline(s).map(x => x.text).join(""), s.replace("__init__", "init"), s);
  }
  assert.deepEqual(parseInline("snake_case_name"), [{ text: "snake_case_name" }]);
  assert.deepEqual(parseInline("**x** \\*not italic\\*"), [{ text: "x", bold: true }, { text: " *not italic*" }]);
  assert.ok(parseInline("[label](javascript:alert(1))").every(s => !s.url), "only http(s) and mailto links");
  assert.deepEqual(parseInline("`a **b** c`"), [{ text: "a **b** c", code: true }], "nothing inside code is Markdown");
});

test("blocks: paragraphs, headings, lists, fenced code, quotes and rules", () => {
  const md = [
    "## Done", "", "Rebased onto `main`.", "Pushed the fix.", "",
    "- one", "- two with **bold**", "  - nested", "",
    "1. first", "2) second", "",
    "```ts", "const x = 1;", "", "  indented();", "```", "",
    "> quoted *line*", "> more", "", "---", "after",
  ].join("\n");
  const kinds = parseMarkdown(md).map(b => b.kind);
  assert.deepEqual(kinds, ["heading", "paragraph", "list", "list", "code", "quote", "rule", "paragraph"]);
  const blocks = parseMarkdown(md);
  const list = blocks[2] as Extract<MdBlock, { kind: "list" }>;
  assert.deepEqual(list.items.map(i => [i.marker, i.depth]), [["•", 0], ["•", 0], ["•", 1]]);
  assert.deepEqual((blocks[3] as Extract<MdBlock, { kind: "list" }>).items.map(i => i.marker), ["1.", "2."]);
  assert.deepEqual(blocks[4], { kind: "code", text: "const x = 1;\n\n  indented();", lang: "ts" });
  assert.equal((blocks[1] as Extract<MdBlock, { kind: "paragraph" }>).spans.map(s => s.text).join(""), "Rebased onto main.\nPushed the fix.");
});

test("a list right under a paragraph line starts a list; a mid-sentence number doesn't", () => {
  assert.deepEqual(parseMarkdown("What changed:\n- one\n- two").map(b => b.kind), ["paragraph", "list"]);
  assert.deepEqual(parseMarkdown("Steps:\n1. build\n2. ship").map(b => b.kind), ["paragraph", "list"]);
  assert.deepEqual(parseMarkdown("We shipped in\n2026. Then more.").map(b => b.kind), ["paragraph"]);
});

test("an unclosed fence runs to the end; a wrapped list item joins its item", () => {
  assert.deepEqual(parseMarkdown("```\nnpm test\nstill code"), [{ kind: "code", text: "npm test\nstill code", lang: "" }]);
  const [list] = parseMarkdown("- a long item\n  that wraps") as Extract<MdBlock, { kind: "list" }>[];
  assert.equal(list!.items.length, 1);
  assert.equal(list!.items[0]!.spans.map(s => s.text).join(""), "a long item that wraps");
});

test("nothing dropped: every word of a realistic reply is in what's shown", () => {
  const reply = [
    "Rebased `feat/retry-cards` onto `main` and pushed. **Checks are green** on example/app#412.",
    "",
    "What changed:",
    "- `RetryQueue` now backs off *exponentially* (1s, 2s, 4s)",
    "- Added a test for the ~~old~~ new path: [retry.test.ts](https://github.com/example/app/blob/main/retry.test.ts)",
    "",
    "```sh",
    "npm test -- retry <b>not html</b>",
    "```",
    "",
    "> Dana asked for this in review.",
    "",
    "Next: wait for Dana's review. <script>alert(1)</script> stays text.",
  ].join("\n");
  const shown = markdownPlain(parseMarkdown(reply));
  const words = reply.replace(/```\w*/g, "").replace(/\]\([^)]*\)/g, "]").replace(/[`*~[\]>#-]/g, " ").split(/\s+/).filter(Boolean);
  for (const w of words) assert.ok(shown.includes(w), `dropped: ${w}`);
});

test("looksLikeMarkdown keeps plain text on RichText's one-<Text> path", () => {
  assert.equal(looksLikeMarkdown("Pushed the fix, checks are running."), false);
  assert.equal(looksLikeMarkdown("Rebased onto `main`."), true);
  assert.equal(looksLikeMarkdown("- one\n- two"), true);
  assert.equal(looksLikeMarkdown("## Done"), true);
});

// ---------- RichText markdown, rendered under the phone's rules ----------

register("./support/native/hooks.mjs", import.meta.url);
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));
type Node = { type: unknown; props: Record<string, unknown>; children: (Node | string)[] };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { root: { findAll(f: (n: Node) => boolean): Node[] }; toJSON(): unknown; unmount(): void }; act: (f: () => Promise<void>) => Promise<void> };
const { RichText } = await import("../client/rich-text");
const { Text } = await import("../client/text");
const colors = new Proxy({}, { get: () => "#888888" }) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(text: string, props: Record<string, unknown> = {}) {
  let r: ReturnType<typeof create> | undefined; let error: unknown = null;
  const orig = console.error; console.error = () => {};
  try { await act(async () => { r = create(createElement(RichText, { markdown: colors, ...props }, text)); }); } catch (e) { error = e; } finally { console.error = orig; }
  assert.equal(error, null, `crashed: ${(error as Error)?.message}`);
  const strings: string[] = [];
  const walk = (j: unknown) => { if (typeof j === "string") strings.push(j); else if (j && typeof j === "object") { const n = j as { children?: unknown[] }; for (const c of n.children ?? []) walk(c); if (Array.isArray(j)) for (const c of j) walk(c); } };
  walk(r!.toJSON());
  return { r: r!, text: strings.join("") };
}

test("RichText markdown: inline code and bold lose their markers, keep their words, and links go through the opener", async () => {
  const { r, text } = await render("Rebased onto `main`, **pushed**, see [PR](https://github.com/example/app/pull/9) and https://example.com/x");
  assert.equal(text, "Rebased onto main, pushed, see PR and https://example.com/x");
  const links = r.root.findAll(n => n.props.accessibilityRole === "link" && typeof n.props.onPress === "function" && typeof n.type !== "string");
  assert.ok(links.length >= 2, "the Markdown link and the bare URL are both links");
});

test("RichText markdown: blocks render under the phone's rules, and HTML stays literal text", async () => {
  const md = "## Plan\n\n- one `a`\n- two\n\n```\n<img src=x onerror=alert(1)>\n```\n\n> <b>quoted</b>\n\n---\n\n<script>alert(1)</script>";
  const { r, text } = await render(md);
  assert.ok(text.includes("<img src=x onerror=alert(1)>"), "code keeps the tag as text");
  assert.ok(text.includes("<b>quoted</b>") && text.includes("<script>alert(1)</script>"), "HTML is shown, never interpreted");
  assert.equal(r.root.findAll(n => ["img", "script", "b"].includes(n.type as string)).length, 0, "no element from the text");
  assert.equal(r.root.findAll(n => "dangerouslySetInnerHTML" in n.props).length, 0);
});

test("RichText markdown: numberOfLines bounds the whole reply", async () => {
  const many = Array.from({ length: 30 }, (_, i) => `- item ${i}`).join("\n");
  const { text } = await render(many, { numberOfLines: 8 });
  assert.ok(text.includes("item 7") && !text.includes("item 8"), "eight lines of a list, no more");
  assert.ok(text.endsWith("…"), "a cut between blocks ends in …");
  const wrapping = Array.from({ length: 3 }, (_, i) => `- item ${i} ${"word ".repeat(20)}`).join("\n");
  const two = (await render(wrapping, { numberOfLines: 3 })).text;
  assert.ok(two.includes("item 1") && !two.includes("item 2"), "wrapping items spend their lines: two 2-line items fill a budget of 3");
  const whole = (await render("Done:\n\n- one\n- two", { numberOfLines: 8 })).text;
  assert.ok(!whole.includes("…"), "a reply that fits has no …");
  const code = "```\n" + Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n") + "\n```";
  const shown = (await render(code, { numberOfLines: 5 })).text;
  assert.ok(shown.includes("line 4") && !shown.includes("line 5") && shown.includes("…"), "a cut code block says so");
});

test("the Chat section's agent replies and message bubbles render through RichText markdown, Show more included", async () => {
  const src = await readFile(join(import.meta.dirname, "..", "client", "turn-view.tsx"), "utf8");
  const row = (kind: string) => src.slice(src.indexOf(`case "${kind}":`), src.indexOf("case ", src.indexOf(`case "${kind}":`) + 6));
  for (const kind of ["you", "message", "reply"]) {
    assert.match(row(kind), /<RichText markdown=\{c\}/, `${kind}: the short form`);
    assert.doesNotMatch(row(kind), /<Text\b[^>]*>\{r\.text\}<\/Text>/, `${kind}: no plain Text around the agent's words`);
  }
  const clamped = src.slice(src.indexOf("function Clamped"), src.indexOf("function RowView"));
  assert.match(clamped, /<RichText markdown=\{c\}[^>]*>\{text\}<\/RichText>/, "Show more's text is Markdown too");
});

// ---------- invariant 187: agent text renders its Markdown everywhere ----------

test("bold around inline code closes on its own marker, at the start of a bullet and twice on a line", () => {
  // 2.6.0-beta.12: the scan for the closing `**` started one past the opening backtick, read the code's closing
  // backtick as an opening one and jumped past the `**`, so the asterisks stayed on screen.
  for (const [md, want] of [
    ["- **`acme-web`** — ships `v2` next", ["acme-web", " — ships ", "v2", " next"]],
    ["**`a`**: one and **`b`**", ["a", ": one and ", "b"]],
    ["**``x`y``** done", ["x`y", " done"]],
  ] as const) {
    const spans = parseMarkdown(md).flatMap(b => b.kind === "list" ? b.items.flatMap(it => it.spans) : b.kind === "paragraph" ? b.spans : []);
    assert.deepEqual(spans.map(s => s.text), want, md);
    assert.ok(spans.every(s => !s.text.includes("**")), `no raw ** in ${md}`);
    assert.ok(spans[0]!.code && spans[0]!.bold, `the first code is bold in ${md}`);
  }
});

test("every RichText reads Markdown: default, one-line, plain titles and search hits show no raw marks", async () => {
  const md = "Rename `acme-cli` to **`acme`**, see _the notes_";
  const words = "Rename acme-cli to acme, see the notes";
  for (const props of [{ markdown: undefined }, { markdown: undefined, numberOfLines: 1 }, { markdown: undefined, numberOfLines: 3 }, { markdown: undefined, plain: true, numberOfLines: 1 }, { markdown: undefined, numberOfLines: 2, marks: { ranges: [[7, 15]], colors } }]) {
    const { r, text } = await render(md, props);
    assert.equal(text, words, JSON.stringify(props));
    const code = r.root.findAll(n => typeof n.type !== "string" && JSON.stringify(n.props.style ?? null).includes("monospace"));
    assert.ok(code.length >= 1, `inline code keeps its look: ${JSON.stringify(props)}`);
  }
  // A one-line title stays one line of text: a list or a heading runs inline, with no block views.
  const { r, text } = await render("## Fix `login`\n- one\n- two", { markdown: undefined, plain: true, numberOfLines: 1 });
  assert.equal(text, "Fix login • one • two");
  assert.equal(r.root.findAll(n => n.props.accessibilityRole === "list").length, 0, "no list block in a one-line title");
  const hit = await render("Ship `acme-web` today", { markdown: undefined, numberOfLines: 2, marks: { ranges: [[6, 14]], colors } });
  assert.equal(hit.text, "Ship acme-web today", "a search hit inside code: its backticks gone");
  const lit = hit.r.root.findAll(n => typeof n.type !== "string" && (n.props.style as { borderRadius?: number } | undefined)?.borderRadius === 2);
  assert.ok(lit.some(n => n.props.children === "acme-web"), "and its words highlighted");
});

test("Home's rows read their title and ask line as Markdown, search hit or not", async () => {
  // 2.6.0-beta.12 renders: the workspace view drew Q1 clean while Home's row beside it showed **`maxBackoffMs`**.
  const { marks } = await import("../client/home-list");
  for (const ranges of [null, [[22, 34]] as [number, number][]]) {
    let r: ReturnType<typeof create> | undefined;
    await act(async () => { r = create(createElement(Text, null, marks("Which cap should **`maxBackoffMs`** default to?", ranges, colors))); });
    const words: string[] = [];
    const walk = (j: unknown) => { if (typeof j === "string") words.push(j); else if (j && typeof j === "object") for (const c of (j as { children?: unknown[] }).children ?? []) walk(c); };
    walk(r!.toJSON());
    assert.equal(words.join(""), "Which cap should maxBackoffMs default to?", `ranges ${JSON.stringify(ranges)}`);
  }
});

test("one inline Markdown parser: only rich-text.tsx and card-md.ts read Markdown, and card-md has no marks regex of its own", async () => {
  const { readdir } = await import("node:fs/promises");
  const allowed = new Set(["client/rich-text.tsx", "shared/card-md.ts", "shared/markdown.ts", "shared/turn-clamp.ts"]);
  for (const dir of ["client", "shared"]) {
    for (const f of await readdir(join(import.meta.dirname, "..", dir))) {
      if (!/\.tsx?$/.test(f) || allowed.has(`${dir}/${f}`)) continue;
      const code = await readFile(join(import.meta.dirname, "..", dir, f), "utf8");
      assert.doesNotMatch(code, /\b(?:parseInline|parseMarkdown)\b/, `${dir}/${f} parses Markdown itself; draw it with RichText`);
    }
  }
  const card = await readFile(join(import.meta.dirname, "..", "shared", "card-md.ts"), "utf8");
  assert.match(card, /parseInline\(/, "card text reads its inline marks with parseInline");
  assert.doesNotMatch(card, /\\\*\\\*/, "no second bold regex");
});

test("TurnView message envelopes collapse via answerLine and offer Show original / Hide original in full mode", async () => {
  const { TurnView } = await import("../client/turn-view");
  const envelope = "Follow-up answer Q7 (After inspecting Batch 7 (#21 to #23), how should we proceed?): Something else — \"Include links\"\nNone of your options: the developer's own answer is in the quotes.";
  let r: ReturnType<typeof create> | undefined;
  const orig = console.error; console.error = () => {};
  try {
    await act(async () => {
      r = create(createElement(TurnView, {
        turn: { empty: false, rows: [{ kind: "message", from: "Follow-up", text: envelope }] },
        theme: { colors } as never,
        compact: false,
        full: true,
      }));
    });
  } finally { console.error = orig; }
  const collect = (j: unknown, out: string[] = []): string[] => {
    if (typeof j === "string") out.push(j);
    else if (j && typeof j === "object") for (const ch of (j as { children?: unknown[] }).children ?? []) collect(ch, out);
    return out;
  };
  const before = collect(r!.toJSON()).join("");
  assert.ok(before.includes('Answered: Something else · "Include links"'), "shows parsed envelope summary");
  assert.ok(!before.includes("None of your options"), "hides raw envelope boilerplate by default");
  const toggle = r!.root.findAll(n => n.props.accessibilityRole === "button" && n.props.accessibilityLabel === "Show the original message")[0];
  assert.ok(toggle, "offers Show original in full mode");
  await act(async () => { (toggle!.props.onPress as () => void)(); });
  const after = collect(r!.toJSON()).join("");
  assert.ok(after.includes("None of your options"), "Show original expands the full envelope");
  const hide = r!.root.findAll(n => n.props.accessibilityRole === "button" && n.props.accessibilityLabel === "Hide the original message")[0];
  assert.ok(hide, "updates button label to Hide original");
});

test("inline file:// links become compact file chips with full path metadata while SAFE_URL stays strict", () => {
  assert.deepEqual(parseInline("See [rich-text.tsx](file:///work/app/client/rich-text.tsx#L41-L67)."), [
    { text: "See " },
    { text: "rich-text.tsx:41-67", file: "/work/app/client/rich-text.tsx:41-67" },
    { text: "." },
  ]);
  assert.deepEqual(parseInline("Open [`foo.ts`](file:///work/app/src/foo.ts#L10)"), [
    { text: "Open " },
    { text: "foo.ts:10", file: "/work/app/src/foo.ts:10" },
  ]);
  assert.deepEqual(parseInline("[/work/app/deep/nested/dir/file.ts](file:///work/app/deep/nested/dir/file.ts)"), [
    { text: "file.ts", file: "/work/app/deep/nested/dir/file.ts" },
  ]);
  const [list] = parseMarkdown("- See [foo.ts](file:///work/app/src/foo.ts#L10)\n  wrapped") as Extract<MdBlock, { kind: "list" }>[];
  assert.equal(list.items[0]!.spans[1]!.file, "/work/app/src/foo.ts:10");
  // Literal %20 in filename survives wrapped continuation reparsing unchanged.
  const [pctList] = parseMarkdown("- See [x](file:///work/a%2520b.ts)\n  continued") as Extract<MdBlock, { kind: "list" }>[];
  assert.equal(pctList.items[0]!.spans[1]!.file, "/work/a%20b.ts");
  // Parenthesized paths survive multiple continuation lines without backslash escaping/growth.
  const [parenList] = parseMarkdown("- See [page.tsx](file:///work/app/(auth)/page.tsx#L12)\n  line two\n  line three") as Extract<MdBlock, { kind: "list" }>[];
  assert.equal(parenList.items[0]!.spans[1]!.file, "/work/app/(auth)/page.tsx:12");
  assert.ok(parseInline("[bad](javascript:alert(1))").every(s => !s.url && !s.file));
});

test("card-md preserves file:// destinations on parsed runs", async () => {
  const { inline } = await import("../shared/card-md");
  const runs = inline("Open [open](file:///work/app/src/retry.ts#L42)");
  assert.deepEqual(runs, [
    { text: "Open " },
    { text: "open:42", file: "/work/app/src/retry.ts:42" },
  ]);
});

test("RichText renders file:// spans as copyable button chips and inert monospace text in plain mode", async () => {
  const md = "Edited [rich-text.tsx](file:///work/app/client/rich-text.tsx#L41-L67) today";
  let rendered: Awaited<ReturnType<typeof render>> | undefined;
  let plain: Awaited<ReturnType<typeof render>> | undefined;
  let markedRender: Awaited<ReturnType<typeof render>> | undefined;
  try {
    rendered = await render(md);
    assert.equal(rendered.text, "Edited rich-text.tsx:41-67 today");
    const chips = rendered.r.root.findAll(n => n.props.accessibilityRole === "button" && n.props.accessibilityLabel === "Copy path /work/app/client/rich-text.tsx:41-67");
    assert.ok(chips.length >= 1, "rendered a copyable file chip");
    assert.equal(rendered.r.root.findAll(n => n.props.accessibilityRole === "link").length, 0, "file:// does not open as a browser URL link");
    plain = await render(md, { markdown: undefined, plain: true, numberOfLines: 1 });
    assert.equal(plain.text, "Edited rich-text.tsx:41-67 today");
    assert.equal(plain.r.root.findAll(n => n.props.accessibilityRole === "button").length, 0, "plain mode stays non-interactive");
    // Advancing source cursor past a file:// link prevents trailing text from matching inside the skipped label.
    const markSrc = "[foobar](file:///work/x)bar";
    markedRender = await render(markSrc, { markdown: undefined, numberOfLines: 1, marks: { ranges: [[1, 7]], colors } });
    assert.equal(markedRender.text, "foobarbar");
    const hitNodes = markedRender.r.root.findAll(n => Boolean(n.props.style) && typeof n.props.style === "object" && (n.props.style as { fontWeight?: string }).fontWeight === "600");
    assert.equal(hitNodes.length, 0, "trailing 'bar' after [foobar](file:///work/x) is not falsely highlighted");
  } finally {
    await act(async () => {
      rendered?.r.unmount();
      plain?.r.unmount();
      markedRender?.r.unmount();
    });
  }
});


test("360: one file chip: agent cards draw RichText's FileRun, with no second copy of it", async () => {
  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const cards = await readFile(join(import.meta.dirname, "..", "client/card-blocks.tsx"), "utf8");
  assert.match(cards, /if \(r\.file\) return <FileRun [^>]*file=\{r\.file\}/, "a card's file run is the one chip");
  assert.doesNotMatch(cards, /Copy path/, "no second chip with its own copy and label");
});

test("a fenced code block has one Copy that copies the whole block, a clamped one too", async () => {
  const { copied } = await import("./support/native/plugin-ui.mjs" as string) as { copied: string[] };
  const md = "Run this first:\n\n```sh\nnpm run migrate:staging\nnpm run seed\n```\n\nThen tell me.";
  const whole = "npm run migrate:staging\nnpm run seed";
  const copyButtons = (r: Awaited<ReturnType<typeof render>>["r"]) => r.root.findAll(n => typeof n.type === "string" && n.props.accessibilityLabel === "Copy code" && typeof n.props.onPress === "function");
  let normal: Awaited<ReturnType<typeof render>> | undefined;
  let clamped: Awaited<ReturnType<typeof render>> | undefined;
  let plain: Awaited<ReturnType<typeof render>> | undefined;
  try {
    normal = await render(md);
    const buttons = copyButtons(normal.r);
    assert.equal(buttons.length, 1, "one Copy per block");
    copied.length = 0;
    await act(async () => { (buttons[0]!.props.onPress as () => void)(); });
    assert.deepEqual(copied, [whole]);
    // Two lines: the paragraph takes one, so the block shows its first line and "…".
    clamped = await render(md, { numberOfLines: 2 });
    const code = clamped.r.root.findAll(n => typeof n.type === "string" && typeof n.props.children === "string" && n.props.children.startsWith("npm run migrate:staging"));
    assert.equal(code.length, 1, "the block draws once");
    assert.equal(code[0]!.props.children, "npm run migrate:staging\n…", "the block is really clamped");
    const cut = copyButtons(clamped.r);
    assert.equal(cut.length, 1, "a clamped block keeps its one Copy");
    copied.length = 0;
    await act(async () => { (cut[0]!.props.onPress as () => void)(); });
    assert.deepEqual(copied, [whole], "a clamped block copies all of it, not what's shown");
    plain = await render(md, { markdown: undefined, plain: true, numberOfLines: 1 });
    assert.equal(plain.r.root.findAll(n => n.props.accessibilityLabel === "Copy code").length, 0, "a plain line has no buttons");
  } finally {
    await act(async () => {
      normal?.r.unmount();
      clamped?.r.unmount();
      plain?.r.unmount();
    });
  }
});
