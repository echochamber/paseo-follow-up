import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { register } from "node:module";
import { createElement, type ComponentType, type ReactNode } from "react";
import { DIALOG_BODY_MIN, HOST_CARD_MAX, HOST_HEADER, HOST_OVERLAY_PAD, dialogBodyMax } from "../shared/dialog-fit";

// a-focused-field-and-its-send-stay-in-view (invariant 43), dialogs: a desktop dialog's actions never scroll away in a
// short window. 2026-11-29 (the kept-state critique, P2-1): at 844×390 (a landscape phone is the desktop tier) the PR
// sheet's "Open on GitHub" sat below the window's edge and scrolled with the body, because the host's Modal.Content
// scrolls body and actions as one; Report an issue's desktop frame said so ("short enough to scroll as one").
register("./support/native/hooks.mjs", import.meta.url);
const { create, act } = await import("react-test-renderer" as string) as {
  create: (el: unknown) => { root: Node; unmount(): void }; act: (f: () => Promise<void> | void) => Promise<void>;
};
type Node = { type: unknown; props: Record<string, unknown>; parent: Node | null; findAll(p: (n: Node) => boolean): Node[] };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { DialogFrame } = await import("../client/dialog-frame");
const { Text } = await import("react-native" as string) as { Text: ComponentType<{ children?: ReactNode }> };

test("dialog fit: the body gets the host card's height less its title bar and the footer, never under a few lines", () => {
  // Paseo's desktop card: 85% of the window less the overlay's padding. The renders measured 290 px at 390, 469 at 600.
  assert.equal(Math.floor(HOST_CARD_MAX * (390 - HOST_OVERLAY_PAD)), 290);
  assert.equal(Math.floor(HOST_CARD_MAX * (600 - HOST_OVERLAY_PAD)), 469);
  assert.equal(dialogBodyMax(600, 60), 469 - HOST_HEADER - 60);
  assert.equal(dialogBodyMax(390, 60), 290 - HOST_HEADER - 60);
  assert.equal(dialogBodyMax(200, 200), DIALOG_BODY_MIN);
  // The footer's height counts: a taller footer leaves the body less.
  assert.ok(dialogBodyMax(844, 120) < dialogBodyMax(844, 40));
});

test("dialog fit: on desktop the footer sits outside the body's scroll, which is capped to the window", async () => {
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(createElement(DialogFrame, { compact: false, footer: createElement(Text, null, "Open on GitHub"), children: createElement(Text, null, "Body") })); });
  const body = r.root.findAll(n => n.props.testID === "dialog-body" && typeof n.type === "string")[0] ?? r.root.findAll(n => n.props.testID === "dialog-body")[0];
  assert.ok(body, "the body scrolls in its own ScrollView");
  const flat = (s: unknown): Record<string, unknown> => Array.isArray(s) ? Object.assign({}, ...s.map(flat)) : (s ?? {}) as Record<string, unknown>;
  assert.equal(flat(body.props.style).maxHeight, dialogBodyMax(844, 0));
  const footer = r.root.findAll(n => n.props.children === "Open on GitHub")[0];
  for (let p: Node | null = footer; p; p = p.parent) assert.notEqual(p.props.testID, "dialog-body", "the footer never scrolls with the body");
  await act(() => r.unmount());
});

/**
 * Every dialog whose content ends in a row of Buttons draws through DialogFrame (client/dialog-frame.tsx), never a
 * bare Modal.Content where they'd scroll away with the body. A Modal.Content whose last lines hold a Button fails here;
 * one whose buttons aren't a footer goes in EXEMPT with why.
 */
const EXEMPT: Record<string, string> = {
  "dialog-frame.tsx": "the frame itself",
  // Phones only: the sheet already pins its footer under its own scroll; desktop is NotesDialog, its actions in the header.
  "release-notes.tsx": "the phone sheet's pinned footer",
  // A menu: its buttons are Later's time chips under an item, not a footer.
  "row-menu.tsx": "the row menu's Later chips",
  // Each artifact row has its own Open and Use; Save sits under the field it saves, mid-body.
  "spec.tsx": "per-row buttons in the spec list",
  // The peek's sheet exists on phones only (invariant 183); a phone's sheet is tall.
  "turn-view.tsx": "the phone-only peek sheet",
};

test("dialog fit: no dialog's action row ends a bare Modal.Content", async () => {
  const dir = new URL("../client/", import.meta.url);
  const found: string[] = [];
  for (const f of (await readdir(dir)).filter(f => f.endsWith(".tsx"))) {
    const src = await readFile(new URL(f, dir), "utf8");
    for (const m of src.matchAll(/<\/Modal\.Content>/g)) {
      const tail = src.slice(0, m.index).split("\n").slice(-8).join("\n");
      if (/<Button\b/.test(tail) && !(f in EXEMPT)) found.push(`${f}:${src.slice(0, m.index).split("\n").length}`);
    }
  }
  assert.deepEqual(found, [], `draw these through DialogFrame (client/dialog-frame.tsx): ${found.join(", ")}`);
});
