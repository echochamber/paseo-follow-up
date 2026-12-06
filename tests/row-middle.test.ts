import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { CHIP_CENTRE_MARGIN, CHIP_HEIGHT, CHIP_ROW_GAP, CHIP_SLOP_DOWN, TOUCH_TARGET, chipLineTop } from "../shared/row-chips";

/**
 * a-row-s-title-line-is-the-row-s (invariant 275): on a row that opens when pressed and carries a line of answer chips,
 * no chip's target reaches into the row's title line, and a single chip line keeps the row's centre clear too.
 * 2026-12-05: a click in the middle of a new-view index question row answered it through its "B" chip, because the chip
 * line sat right under a one-line title and its target (the pill plus 4 px of slop toward the title) reached the row's
 * centre: 18 px title + 5 px gap over a 22 px chip on the desktop index, 20 + 8 over 32 on a phone, 16 + 4 over 24 on
 * Home's wide row. 2026-12-06: counting a wrapped line's whole block left a ~50 px band under Home's title; a wrapped
 * line adds no room now, so its centre can land on a chip (the title line opens it).
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Where a press at the row's centre lands, for a row of `pad` padding, `above` px of text, the gap, and the chip line. */
const centreHitsChip = (above: number, gap: number, chip: number, slopUp: number, pad = 6) => {
  const centre = pad + (above + gap + chip) / 2;
  const target = pad + above + gap - slopUp;
  return centre > target - CHIP_CENTRE_MARGIN;
};

test("275: the old geometry put the row's centre on a chip (the bug, pinned)", () => {
  assert.equal(centreHitsChip(18, 5, 22, 4), true, "the desktop index question row");
  assert.equal(centreHitsChip(20, 8, 32, 6), true, "a phone index question row");
  assert.equal(centreHitsChip(16, 4, 24, 4), true, "Home's wide row");
});

test("275: chipLineTop keeps a single chip line clear of the row's centre, for every layout and any text above", () => {
  for (const layout of ["wide", "dense", "touch"] as const) {
    for (let above = 12; above <= 80; above++) {
      for (const base of [0, 4, 5, 8]) {
        const gap = chipLineTop(layout, above, base);
        assert.ok(gap >= base, "never tighter than the surface asked for");
        assert.equal(centreHitsChip(above, gap, CHIP_HEIGHT[layout], 0), false, `${layout}: ${above} px above, gap ${gap}`);
      }
    }
  }
  // Rows with plenty above keep their own gap: Home's dense and phone rows (title and state line) don't move.
  assert.equal(chipLineTop("dense", 35, 4), 4);
  assert.equal(chipLineTop("touch", 40, 8), 8);
  // A wrapped line adds no room (no band under the title): Home's wide row keeps its one-line gap.
  assert.equal(chipLineTop("wide", 16, 4), 14);
});

test("275: a phone chip reaches 44 px downward, and toward a wrapped line's other line only half the gap", () => {
  assert.ok(CHIP_HEIGHT.touch + CHIP_SLOP_DOWN.touch >= TOUCH_TARGET, "a single phone chip line: 32 + 12");
  assert.ok(CHIP_SLOP_DOWN.pointer >= 0);
  assert.ok(CHIP_ROW_GAP.touch / 2 < CHIP_SLOP_DOWN.touch, "the wrapped line's inner edge is the one place a phone chip is shorter");
});

test("275: every chip line says what sits above it, no chip reaches up, and phone chip rows leave room for the slop", async () => {
  const src = await readFile(join(root, "client/row-chips.tsx"), "utf8");
  assert.match(src, /const top = chipLineTop\(layout, above, base\);/, "ChipLine derives its gap from what is above it");
  assert.match(src, /const slop = \{ top: 0, bottom: CHIP_SLOP_DOWN\[/, "slop reaches down only");
  assert.doesNotMatch(src, /top: [1-9]\d*, bottom: \d+, left/, "no slop up toward the row's text");
  for (const file of ["client/home-list.tsx", "client/view-r.tsx"]) {
    const text = await readFile(join(root, file), "utf8");
    const lines = [...text.matchAll(/<ChipLine\b[^>]*\/>/g)].map(m => m[0]);
    assert.ok(lines.length > 0, `${file} draws a chip line`);
    for (const l of lines) assert.match(l, /\babove=\{/, `${file}: ${l.slice(0, 80)}… says what sits above it`);
  }
  const home = await readFile(join(root, "client/home-list.tsx"), "utf8");
  assert.match(home, /paddingVertical: touch \? 12 :/, "Home's phone rows keep 12 px under the chips");
  const view = await readFile(join(root, "client/view-r.tsx"), "utf8");
  assert.match(view, /compact \? \(chipRow \? CHIP_SLOP_DOWN\.touch : 10\)/, "the view's phone question rows keep the slop's room");
});
