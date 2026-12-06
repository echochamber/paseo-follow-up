import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

// 287 a-hover-control-stays-under-the-pointer (client/hover-within.ts): a control shown on hover stays while the pointer
// or focus is on it. react-native-web's Pressable hover is contained: entering a Pressable inside (or drawn over) a
// hovered one runs the outer one's onHoverOut, so a control that onHoverOut takes away vanishes as the pointer reaches it.

/**
 * Every Pressable onHoverOut left in the client, and why nothing it takes away can be under the pointer. A new one fails
 * until it is listed here or reveals through useHoverWithin / hoverWithinProps instead.
 */
const ALLOWED: Record<string, string> = {
  "client/chat.tsx": "ToolRowView's hover only swaps the row's own icon for a chevron; the row holds no other control.",
  "client/hint.tsx": "The ? opens its bubble on its own hover; the bubble is drawn outside the Pressable and holds no control.",
  "client/card-blocks.tsx": "A chart's hit areas are empty Pressables; hover only picks the point the legend names.",
  "client/dismiss.tsx": "Remove's own hover ends its fresh state; Remove holds no control, and the x's reveal is RevealScope's DOM hover.",
  "client/kit.tsx": "Button passes hover to onInteract (a caller's analytics hook) and its own fill; it reveals nothing.",
  "client/motion.tsx": "PressScale's hover is its own fill and scale; it reveals nothing.",
  "client/turn-view.tsx": "usePeekLine's line hover arms or closes the agent peek, a separate floating surface; the peek's own enter and leave are hoverWithinProps.",
};

async function clientFiles(dir = "client"): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await clientFiles(p));
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

test("287: no Pressable's onHoverOut takes away a control; reveals go through useHoverWithin", async () => {
  const found = new Set<string>();
  for (const f of await clientFiles()) {
    if (f === join("client", "hover-within.ts")) continue; // the rule's own doc names onHoverOut
    const src = await readFile(f, "utf8");
    if (/onHoverOut[=:]/.test(src)) found.add(f.split("\\").join("/"));
  }
  const stray = [...found].filter(f => !ALLOWED[f]);
  assert.deepEqual(stray, [], `a Pressable hover takes something away here; reveal it with useHoverWithin (client/hover-within.ts) or list why it can't be under the pointer`);
  for (const f of Object.keys(ALLOWED)) assert.ok(found.has(f), `${f} no longer uses onHoverOut: drop it from ALLOWED`);
});

test("287: the reveals that had the fault use the DOM hover: resource rows, toasts, the agent peek", async () => {
  const view = await readFile(join("client", "view-r.tsx"), "utf8");
  assert.ok(/useHoverWithin\(/.test(view), "a resource row's … shows on the row's DOM hover");
  assert.ok(!/setHot\(/.test(view), "never a Pressable's own hover state");
  const toasts = await readFile(join("client", "toasts.tsx"), "utf8");
  assert.ok(/useHoverWithin\(/.test(toasts), "a toast holds its timer while the pointer is on its Undo");
  const peek = await readFile(join("client", "turn-view.tsx"), "utf8");
  assert.ok(/hoverWithinProps\(/.test(peek), "the peek stays while the pointer is on its buttons");
});

test("287: focus moving inside keeps the control; the pointer or focus leaving takes it away", async () => {
  const { hoverWithinHandlers } = await import("../shared/hover-within");
  const log: string[] = [];
  const p = hoverWithinHandlers(on => log.push(`pointer:${on}`), on => log.push(`focus:${on}`)) as Record<string, (e?: unknown) => void>;
  p.onMouseEnter!(); p.onMouseLeave!();
  const inside = { id: "button" };
  const wrapper = { contains: (n: unknown) => n === inside };
  p.onFocus!(); p.onBlur!({ currentTarget: wrapper, relatedTarget: inside });
  p.onBlur!({ currentTarget: wrapper, relatedTarget: { id: "elsewhere" } });
  p.onBlur!({ currentTarget: wrapper, relatedTarget: null });
  assert.deepEqual(log, ["pointer:true", "pointer:false", "focus:true", "focus:false", "focus:false"], "a blur to a control inside keeps it");
});
