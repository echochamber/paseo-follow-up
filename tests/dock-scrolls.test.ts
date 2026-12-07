// a-docked-half-scrolls-on-its-own (AGENTS.md invariant 307). 2026-12-07, the developer on 2.7.0-beta.33 in the Paseo
// Android app: in Catch up, a question's card link opens the card on its own screen, the card on top and the question
// docked under it. A long question's options and Send ran past the bottom of the screen and the question half would
// not scroll. Root cause: DockedPane drew its dock as a plain View (no scroller), and CardScreen capped that View at
// 420 px (360 on desktop), so whatever was taller was cut off with no way to reach it. Now DockedPane bounds every dock
// to a share of the pane and scrolls it on its own (client/dock.ts `dockMaxHeight`); no dock caps its own height.
// These render the real DockedPane under the native stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createElement as ce } from "react";
import { DOCK_SHARE, DOCK_SHARE_TYPING, dockMaxHeight } from "../client/dock";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; parent: Node | null; children: unknown[]; findAll(f: (n: Node) => boolean): Node[] };
type Rendered = { root: Node; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Rendered; act: (f: () => Promise<void> | void) => Promise<void> };
const { View, Pressable, Text } = await import("react-native") as unknown as Record<string, unknown>;
const { DockedPane } = await import("../client/docked-pane");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ROOT = join(import.meta.dirname, "..");

// A fictional long question: its body, three options with consequences, Something else and Send.
const OPTIONS = ["Ship the compact rows", "Ship the roomy rows", "Ship both behind a switch"];
const dock = () => createElement(View, null,
  createElement(Text, null, "Which row density should the acme dashboard ship with? ".repeat(12)),
  ...OPTIONS.map((label, i) => createElement(Pressable, { key: label, accessibilityRole: "radio", accessibilityLabel: `${"ABC"[i]}. ${label}`, onPress: () => undefined }, createElement(Text, null, label))),
  createElement(Pressable, { accessibilityRole: "button", accessibilityLabel: "Send", onPress: () => undefined }, createElement(Text, null, "Send")));

async function mount(compact: boolean) {
  let r!: Rendered;
  await act(async () => { r = create(createElement(DockedPane, { compact, dock }, createElement(Text, null, "The card"))); });
  const host = (f: (n: Node) => boolean) => r.root.findAll(n => typeof n.type === "string" && f(n));
  const ancestors = (n: Node) => { const out: Node[] = []; for (let p = n.parent; p; p = p.parent) if (typeof p.type === "string") out.push(p); return out; };
  return { r, host, ancestors };
}

test("a dock is at most a share of its pane, more while its own field has focus", () => {
  assert.equal(dockMaxHeight(600, false), Math.round(600 * DOCK_SHARE));
  assert.equal(dockMaxHeight(600, true), Math.round(600 * DOCK_SHARE_TYPING));
  assert.ok(DOCK_SHARE < 1 && DOCK_SHARE_TYPING < 1, "the content above always keeps some of the pane");
  assert.equal(dockMaxHeight(0, false), undefined, "before the pane has laid out nothing is capped");
});

for (const compact of [true, false]) test(`the docked question scrolls on its own to its last option and Send (${compact ? "phone" : "desktop"})`, async () => {
  const m = await mount(compact);
  const send = m.host(n => n.props.accessibilityLabel === "Send")[0];
  assert.ok(send, "the dock's Send rendered");
  const scrollers = m.ancestors(send).filter(n => n.type === "ScrollView");
  assert.equal(scrollers.length, 1, "Send sits in the dock's own scroller, not the content's");
  const last = m.host(n => n.props.accessibilityLabel === `C. ${OPTIONS[2]}`)[0];
  assert.equal(m.ancestors(last).find(n => n.type === "ScrollView"), scrollers[0], "the last option scrolls with Send");
  const content = m.host(n => n.type === "ScrollView" && n !== scrollers[0]);
  assert.equal(content.length, 1, "the card above keeps its own scroller");
  // The pane lays out 600 tall (a short phone): the dock is bounded to its share, so the card keeps the rest.
  const pane = m.host(n => n.props.testID === "follow-up-docked-pane")[0];
  assert.ok(pane, "the pane reports its height");
  await act(() => { pane.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 600 } } }); });
  const frame = m.ancestors(scrollers[0])[0];
  const style = Object.assign({}, ...[frame.props.style].flat(Infinity).filter(Boolean));
  assert.equal(style.maxHeight, dockMaxHeight(600, false), "the dock's frame is capped at its share of the pane");
  const own = Object.assign({}, ...[scrollers[0].props.style].flat(Infinity).filter(Boolean));
  assert.equal(own.flexGrow, 0, "the dock's scroller is only as tall as what it holds");
  m.r.unmount();
});

test("no dock caps its own height: DockedPane bounds it and scrolls it", async () => {
  // A maxHeight inside a dock clips what is past it with no scroller to reach it (CardScreen's 420 px, the report).
  const cards = await readFile(join(ROOT, "client/shown-cards.tsx"), "utf8");
  const dockDef = cards.slice(cards.indexOf("const dock = "), cards.indexOf("<DockedPane", cards.indexOf("const dock = ")));
  assert.ok(dockDef.length > 0, "CardScreen still docks its question");
  assert.doesNotMatch(dockDef, /maxHeight/, "CardScreen's dock leaves its height to DockedPane");
});
