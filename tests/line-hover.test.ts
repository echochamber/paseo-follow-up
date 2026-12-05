import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { isCut, LINE_CARD, lineCardPlace } from "../shared/line-hover";
import { CHIP_ROW_GAP, rowChips } from "../shared/row-chips";

// a-cut-ask-line-shows-itself-whole (shared/line-hover.ts, client/line-hover.tsx) and chip-lines-read-as-one-block.

const VIEW = { x: 0, y: 0, width: 1440, height: 900 };

test("only a line that is actually cut counts as cut", () => {
  // One line with an ellipsis: wider than its box.
  assert.equal(isCut({ scrollWidth: 412, clientWidth: 236, scrollHeight: 16, clientHeight: 16 }), true);
  // A two-line clamp: taller than its box.
  assert.equal(isCut({ scrollWidth: 300, clientWidth: 300, scrollHeight: 54, clientHeight: 36 }), true);
  // A short line that fits, and a pixel of rounding, are not cut.
  assert.equal(isCut({ scrollWidth: 120, clientWidth: 236, scrollHeight: 16, clientHeight: 16 }), false);
  assert.equal(isCut({ scrollWidth: 237, clientWidth: 236, scrollHeight: 17, clientHeight: 16 }), false);
  // A box not laid out yet (hidden, 0 wide) opens nothing.
  assert.equal(isCut({ scrollWidth: 300, clientWidth: 0, scrollHeight: 16, clientHeight: 0 }), false);
});

test("a sidebar row's card opens beside it, into the main area, level with the row", () => {
  const row = { x: 0, y: 220, width: 300, height: 52 };
  const p = lineCardPlace(row, { width: LINE_CARD.width, height: 80 }, VIEW);
  assert.equal(p.side, "right");
  assert.equal(p.left, 300 + LINE_CARD.gap);
  assert.equal(p.top, 220);
  assert.equal(p.width, LINE_CARD.width);
});

test("near the window's bottom the card moves up to end inside it, still beside the row", () => {
  const row = { x: 0, y: 860, width: 300, height: 34 };
  const p = lineCardPlace(row, { width: LINE_CARD.width, height: 120 }, VIEW);
  assert.equal(p.side, "right");
  assert.equal(p.top + 120, VIEW.height - LINE_CARD.margin);
});

test("a row at the window's right edge (the side panel) gets its card on the left", () => {
  const row = { x: 1080, y: 300, width: 352, height: 44 };
  const p = lineCardPlace(row, { width: LINE_CARD.width, height: 80 }, VIEW);
  assert.equal(p.side, "left");
  assert.equal(p.left + p.width + LINE_CARD.gap, 1080);
});

test("with no room on either side the card goes under the row, or above it near the bottom; never off screen", () => {
  const narrow = { x: 0, y: 0, width: 700, height: 600 };
  const under = lineCardPlace({ x: 10, y: 100, width: 680, height: 40 }, { width: LINE_CARD.width, height: 90 }, narrow);
  assert.equal(under.side, "below");
  assert.equal(under.top, 144);
  const over = lineCardPlace({ x: 10, y: 540, width: 680, height: 40 }, { width: LINE_CARD.width, height: 90 }, narrow);
  assert.equal(over.side, "above");
  assert.ok(over.top + 90 <= 540);
  for (const p of [under, over]) assert.ok(p.left >= LINE_CARD.margin && p.left + p.width <= narrow.width - LINE_CARD.margin);
  // A long line caps at the card's height (the card fades there) and never exceeds a short window.
  const tiny = lineCardPlace({ x: 0, y: 10, width: 200, height: 30 }, { width: LINE_CARD.width, height: 900 }, { x: 0, y: 0, width: 1200, height: 180 });
  assert.equal(tiny.maxHeight, 180 - 2 * LINE_CARD.margin);
  assert.ok(tiny.top >= LINE_CARD.margin);
});

test("an option chip carries its consequence for its card", () => {
  const r = rowChips({ key: "question", agentId: "a1", workspaceId: "w1", questions: [{ id: "Q1", title: "Where should the banner go?", recommend: "A",
    options: [{ letter: "A", label: "Top, under the header", consequence: "Seen first; pushes the table down 40 px." }, { letter: "B", label: "Bottom, as in the prototype" }] }] });
  const picks = r!.chips.filter(c => c.kind === "pick");
  assert.deepEqual(picks.map(p => p.kind === "pick" && [p.label, p.consequence, p.recommended]), [["Top, under the header", "Seen first; pushes the table down 40 px.", true], ["Bottom, as in the prototype", null, false]]);
});

test("every surface that cuts a Needs-you line or an option draws the one hover card", async () => {
  const src = async (f: string) => readFile(new URL(`../client/${f}`, import.meta.url), "utf8");
  // The sidebar view and Home (one Row), the workspace view's index rows (tab and side panel), and every option chip.
  for (const f of ["home-list.tsx", "view-r.tsx", "row-chips.tsx"]) assert.match(await src(f), /useLineHover\(/, `${f} draws the shared card`);
  // Every ChipLine a row draws passes its hover switch, so a cut option shows itself wherever the row's line does.
  for (const f of ["home-list.tsx", "view-r.tsx"]) for (const m of (await src(f)).matchAll(/<ChipLine [^>]*\/>/g)) if (!/layout="touch"/.test(m[0])) assert.match(m[0], /hover=\{/, `${f}: ${m[0].slice(0, 80)}`);
  // One mechanism: no browser title tooltip on these rows.
  for (const f of ["home-list.tsx", "view-r.tsx", "row-chips.tsx"]) assert.doesNotMatch(await src(f), /tooltip=/, `${f} uses the card, not a title tooltip`);
  // The card's timing is the peek's machine, not a timer of its own.
  assert.match(await src("line-hover.tsx"), /peekStep/);
});

test("a wrapped chip line's lines sit half as far apart as before, from one value", async () => {
  // Before: two slops apart (4 + 4 desktop, 6 + 6 touch).
  assert.deepEqual(CHIP_ROW_GAP, { touch: 6, pointer: 4 });
  const chips = await readFile(new URL("../client/row-chips.tsx", import.meta.url), "utf8");
  assert.match(chips, /rowGap: rowGap \/ 2/);
  assert.match(chips, /CHIP_ROW_GAP\[touch \? "touch" : "pointer"\]/);
  // Toward the other line a chip's hit slop is half the gap, so two lines' targets never overlap.
  assert.match(chips, /secondLine \? \{ \.\.\.slop, top: rowGap \/ 2 \} : \{ \.\.\.slop, bottom: rowGap \/ 2 \}/);
});
