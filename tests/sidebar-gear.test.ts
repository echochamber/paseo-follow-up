// The Follow-up sidebar row's gear: Settings in one press, beside the count, without opening Home. The real
// SidebarGear under the native stand-in (tests/support/native), and the row and the In the sidebar picture drawing it.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createElement as ce } from "react";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; children: unknown[]; parent: Node | null };
type Rendered = { root: Node & { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Rendered; act: (f: () => Promise<void> | void) => Promise<void> };
const { SidebarGear } = await import("../client/sidebar-rows");
const colors = new Proxy({}, { get: () => "#888888" });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const read = (f: string) => readFile(join(import.meta.dirname, "..", f), "utf8");

for (const compact of [false, true]) test(`the gear is one labelled button that opens Settings (${compact ? "phone" : "desktop"})`, async () => {
  let pressed = 0;
  let r!: Rendered;
  await act(async () => { r = create(createElement(SidebarGear, { theme: { colors }, compact, onPress: () => { pressed++; } })); });
  try {
    const buttons = r.root.findAll(n => typeof n.type === "string" && typeof n.props.onPress === "function");
    assert.equal(buttons.length, 1);
    assert.equal(buttons[0]!.props.accessibilityLabel, "Follow-up settings");
    assert.equal(buttons[0]!.props.accessibilityRole, "button");
    await act(() => buttons[0]!.props.onPress());
    assert.equal(pressed, 1);
  } finally { await act(() => r.unmount()); }
});

test("the Follow-up row draws the gear in its trailing slot, beside the count, and only with a way to open Settings", async () => {
  const live = await read("client/live.tsx");
  const item = live.slice(live.indexOf("export function sidebarItem"));
  const trailing = item.slice(item.indexOf("trailing="));
  assert.match(trailing, /links\.openSettings && <SidebarGear [^>]*onPress=\{\(\) => links\.openSettings\?\.\(\)\}/, "the gear opens Settings, not Home");
  assert.ok(trailing.indexOf("CountBadge") < trailing.indexOf("SidebarGear"), "the count first, the gear at the right edge");
  assert.match(await read("index.client.tsx"), /sidebarItem\(sources, OVERVIEW, \{ openSettings:/, "the registered row gets Settings' opener");
});

test("the In the sidebar picture shows the gear on Follow-up's row, as the sidebar draws it", async () => {
  const card = await read("client/sidebar-rows.tsx");
  assert.match(card, /label="Follow-up" count=\{[^}]*\} gear \/>/);
});
