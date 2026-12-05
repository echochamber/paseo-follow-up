// a-full-window-layer-covers-the-window (AGENTS.md invariant 145): a layer meant to cover the whole window (a card's
// image viewer, the attached-image and notes viewers, New's dialog) draws at the top of the page through FullWindow
// (client/full-window.tsx, a Modal), never `position: fixed` where its opener sits. 2026-11-30, beta.12 in the tab's
// two columns: a card's enlarged image sat under the other column's cards, shifted left and cropped, its Previous and
// Next mid-window; each card's column slot is its own stacking context and the fixed layer was drawn inside it.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createElement as ce } from "react";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; parent: Node | null };
type Root = { root: { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Root; act: (f: () => Promise<void> | void) => Promise<void> };
const { Platform, Image } = await import("./support/native/react-native.mjs" as string) as { Platform: { OS: string }; Image: { getSize?: unknown } };
// The viewer measures each loaded image (useMediaData); the stand-in has no layout, so every image is 960x540.
Image.getSize ??= (_uri: string, ok: (w: number, h: number) => void) => ok(960, 540);
const { MediaViewer } = await import("../client/card-viewer");
const { ImageViewer } = await import("../client/image-viewer");
const colors = new Proxy({}, { get: () => "#888888" });
const theme = new Proxy({ colors }, { get: (tt, k) => (k in tt ? tt[k as keyof typeof tt] : colors) }) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(t: { after(f: () => void): void }, el: unknown) {
  const saved = Platform.OS; Platform.OS = "web"; t.after(() => { Platform.OS = saved; });
  let r!: Root;
  await act(() => { r = create(el); });
  t.after(() => r.unmount());
  return r;
}
/** The layer's dialog root and whether a Modal holds it (the top of the page), and its own position. */
function layer(r: Root) {
  const dialog = r.root.findAll(n => typeof n.type === "string" && n.props.role === "dialog")[0];
  assert.ok(dialog, "the viewer draws a dialog");
  let inModal = false;
  for (let p = dialog.parent; p; p = p.parent) if (p.type === "Modal") inModal = true;
  const style = [dialog.props.style].flat(Infinity).filter(Boolean).reduce((a: object, s: object) => ({ ...a, ...s }), {}) as { position?: string };
  return { inModal, position: style.position };
}

const items = [{ src: { hash: "a".repeat(64), name: "after-1.png" }, before: { hash: "b".repeat(64), name: "before-1.png" }, label: "1 · Cover" }, { src: { hash: "c".repeat(64), name: "after-2.png" }, label: "2 · Overview" }];

test("a card's image viewer opens at the top of the page on the web, desktop and phone alike", async t => {
  const r = await render(t, createElement(MediaViewer, { viewed: { items, index: 0 } as never, workspaceId: "ws-1", theme, onClose() {} }));
  assert.deepEqual(layer(r), { inModal: true, position: "absolute" }, "in a Modal, filling it; never a fixed layer inside the card");
});

// 2026-11-30, the developer: "I'd expect it to be a convenient image popup": the app dimmed behind it, and a click
// outside the image closes it, as the X and Esc do.
test("a card's image viewer dims the app behind it and closes on a click outside the image", async t => {
  let closed = 0;
  const r = await render(t, createElement(MediaViewer, { viewed: { items, index: 0 } as never, workspaceId: "ws-1", theme, onClose() { closed++; } }));
  const dialog = r.root.findAll(n => typeof n.type === "string" && n.props.role === "dialog")[0];
  const backdrop = r.root.findAll(n => n.type === "Pressable" && n.props.importantForAccessibility === "no" && typeof n.props.onPress === "function")[0];
  assert.ok(backdrop, "a backdrop fills the viewer behind its content");
  const fill = [backdrop.props.style].flat(Infinity).filter(Boolean).reduce((a: object, s: object) => ({ ...a, ...s }), {}) as { backgroundColor?: string; position?: string };
  assert.equal(fill.position, "absolute"); assert.match(String(fill.backgroundColor), /^rgba\(0,\s*0,\s*0,\s*0\.[5-9]\d*\)$/, "dimmed, not opaque: the app shows behind");
  await act(() => { backdrop.props.onPress(); });
  assert.equal(closed, 1);
  assert.ok(dialog.props.children, "the dialog holds the backdrop and the rows");
  assert.ok(r.root.findAll(n => n.type === "View" && n.props.pointerEvents === "box-none").length >= 3, "the header, image and control rows over the backdrop let a click outside the controls through");
});

test("the attached-image and notes viewer opens at the top of the page on the web", async t => {
  const r = await render(t, createElement(ImageViewer, { image: { url: "data:image/png;base64,AA==", label: "Pasted image", width: 400, aspect: 2 } as never, onClose() {} }));
  assert.deepEqual(layer(r), { inModal: true, position: "absolute" });
});

// The guard for the next one: no client file draws a fixed layer of its own. A full-window layer goes through
// FullWindow; the only fixed boxes are the ones below, each anchored to an edge and never covering the window.
const FIXED_OK: Record<string, string> = {
  "toasts.tsx": "toasts: a strip anchored under the app header or above the phone's dock, never covering the window",
  "line-hover.tsx": "a cut line's hover card: a small box beside its row on document.body (web only), never covering the window",
};
test("no client layer is fixed in place: a full-window layer goes through FullWindow", async () => {
  const dir = join(import.meta.dirname, "..", "client");
  const found: string[] = [];
  for (const f of (await readdir(dir)).filter(f => /\.tsx?$/.test(f))) {
    const src = await readFile(join(dir, f), "utf8");
    if (/["']fixed["']/.test(src) && !FIXED_OK[f]) found.push(f);
  }
  assert.deepEqual(found, [], "draw a layer that covers the window in FullWindow (client/full-window.tsx), or list an edge-anchored box in FIXED_OK with why");
  for (const f of Object.keys(FIXED_OK)) assert.match(await readFile(join(dir, f), "utf8"), /["']fixed["']/, `${f} has no fixed box any more: drop it from FIXED_OK`);
});
