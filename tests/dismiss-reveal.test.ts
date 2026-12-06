// every-dismiss-can-be-seen (AGENTS.md invariant 59, where the x shows). 2026-12-06, the developer on 2.7.0-beta.23,
// a question open in the new view's reader: "where's the dismiss option?". The x was at opacity 0 until a hover, and
// nothing there could hover it: hidden-until-hover is RevealScope's (a card the pointer reveals it from), and the
// reader, the question dialog, the pill's stepper and the peek drew it outside one. These drive the real DismissX
// under the strict native stand-in (invariant 51) with Platform.OS switched to web (desktop).
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any> };
type Root = { root: { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Root; act: (f: () => Promise<void> | void) => Promise<void> };
const { Platform } = await import("./support/native/react-native.mjs" as string) as { Platform: { OS: string } };
const { DismissX, DismissReveal, RevealScope } = await import("../client/dismiss");
const colors = new Proxy({}, { get: () => "#888888" });
const theme = new Proxy({ colors }, { get: (t, k) => (k in t ? t[k as keyof typeof t] : colors) }) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const x = (compact = false) => createElement(DismissX, { theme, compact, label: "Remove Q1", onPress: () => undefined });
async function draw(el: unknown) {
  let r!: Root;
  await act(() => { r = create(el); });
  const opacity = () => {
    const p = r.root.findAll(n => n.type === "Pressable" && String(n.props.accessibilityLabel).startsWith("Remove Q1"))[0]!;
    const style = typeof p.props.style === "function" ? p.props.style({ pressed: false }) : p.props.style;
    return style.opacity as number;
  };
  return { r, opacity };
}

test.beforeEach(() => { Platform.OS = "web"; });
test.afterEach(() => { Platform.OS = "android"; });

test("desktop, outside any RevealScope (a dialog, the pill, a peek, a reader): the x shows", async () => {
  const { r, opacity } = await draw(x());
  assert.equal(opacity(), 1, "nothing there would reveal it, so it is never hidden");
  await act(() => { r.unmount(); });
});

test("desktop, a list row (RevealScope): hidden until the pointer is over the row, then shown", async () => {
  const { r, opacity } = await draw(createElement(RevealScope, null, x()));
  assert.equal(opacity(), 0, "a row at rest stays quiet");
  const scope = r.root.findAll(n => n.type === "View" && typeof n.props.onMouseEnter === "function")[0]!;
  await act(() => { scope.props.onMouseEnter(); });
  assert.equal(opacity(), 1, "hovered, the x shows");
  await act(() => { scope.props.onMouseLeave(); });
  assert.equal(opacity(), 0, "and goes quiet again");
  await act(() => { r.unmount(); });
});

test("desktop, the selected item (DismissReveal always) shows its x without hover, inside a row too", async () => {
  const { r, opacity } = await draw(createElement(DismissReveal.Provider, { value: "always" }, createElement(RevealScope, null, x())));
  assert.equal(opacity(), 1);
  await act(() => { r.unmount(); });
});

test("phone: always shown, a row too", async () => {
  const { r, opacity } = await draw(createElement(RevealScope, null, x(true)));
  assert.equal(opacity(), 1);
  await act(() => { r.unmount(); });
});

// The question card's own x (dismissAt "top" or "foot") is drawn on every size. On a phone the "Asked … by …" footnote
// moves up under the question as meta, and with it went the foot's x: the new view's reader on a phone and the peek
// (dismissAt "foot") had no Remove at all.
const { QueryClientProvider } = await import("@tanstack/react-query");
const { testQueryClient } = await import("./support/query-client");
const { questionSchema } = await import("../shared/questions");
const { clock, workspace } = await import("./fixtures");
const { QuestionBody } = await import("../client/questions");
const question = questionSchema.parse({
  id: "Q7", title: "Which export format?", question: "Should the nightly export write CSV or JSON lines?", askedBy: "main-agent",
  askedAt: new Date(clock).toISOString(), mode: "stop", options: [{ letter: "A", label: "CSV" }, { letter: "B", label: "JSON lines" }],
});
for (const compact of [true, false]) for (const dismissAt of ["top", "foot"] as const) test(`the question card draws its x: ${compact ? "phone" : "desktop"}, dismissAt ${dismissAt}`, async () => {
  Platform.OS = "android";
  let r!: Root;
  const orig = console.error; console.error = () => {};
  try { await act(() => { r = create(createElement(QueryClientProvider, { client: testQueryClient() }, createElement(QuestionBody, { workspace: workspace({ questions: [question] }), question, theme, compact, now: clock, dismissAt }))); }); }
  finally { console.error = orig; }
  const xs = r.root.findAll(n => n.type === "Pressable" && /^Remove Q7: /.test(String(n.props.accessibilityLabel)));
  assert.equal(xs.length, 1, "one x, wherever the card puts it");
  await act(() => { r.unmount(); });
});
