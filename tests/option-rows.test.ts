import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { optionMetrics } from "../shared/option-rows";

// Answer options are one compact grouped list on every surface (shared/option-rows.ts, client/option-list.tsx).

test("options: a phone row is a 44 px target with the tightest padding; past answers drop the floor", () => {
  const phone = optionMetrics({ compact: true, dense: false, fine: false });
  const desk = optionMetrics({ compact: false, dense: false, fine: true });
  assert.ok(phone.minHeight >= 44);
  assert.ok(phone.padV <= desk.padV, "tightest on the phone");
  assert.ok(phone.padV <= 4 && phone.consequenceLine <= 16, "the old card's 11 px padding and 17 px lines are gone");
  // A phone row of a label and a two-line consequence: 4 + 18 + 2 × 16 + 4 + a 1 px divider = 59 px, against the old
  // card's 11 + 20 + 1 + 2 × 17 + 11 + a 2 px border + a 6 px gap = 85 px. A label alone still reaches 44 px.
  assert.equal(phone.padV * 2 + phone.labelLine + 2 * phone.consequenceLine + 1, 59);
  assert.ok(Math.max(phone.minHeight, phone.padV * 2 + phone.labelLine) >= 44);
  assert.equal(optionMetrics({ compact: true, dense: false, fine: false, still: true }).minHeight, 0);
});

test("options: the boxed letter only with a fine pointer, a plain letter on touch", () => {
  assert.equal(optionMetrics({ compact: false, dense: false, fine: true }).boxed, true);
  assert.equal(optionMetrics({ compact: false, dense: false, fine: false }).boxed, false, "a touch tablet");
  assert.equal(optionMetrics({ compact: true, dense: false, fine: true }).boxed, false, "a phone");
});

test("options: every surface draws them through the one shared row", async () => {
  // The question block (reader, panel, sheet, pill, Needs you, the chat's shown cards), the chat's brief card and the updates picker.
  const questions = await readFile("client/questions.tsx", "utf8");
  const brief = await readFile("client/brief.tsx", "utf8");
  const updates = await readFile("client/updates.tsx", "utf8");
  assert.match(questions, /<OptionRow c=\{theme\.colors\}/, "OptionCard draws the shared row");
  assert.match(questions, /<OptionList c=\{c\} radio/, "the question's options are one grouped list");
  assert.match(brief, /<SharedOptionRow /, "the brief card's rows are the shared row");
  assert.match(brief, /<OptionList c=\{c\}>/, "the brief card's options are one grouped list");
  assert.match(updates, /<OptionList c=\{c\} radio label="Updates">/);
  // No surface keeps its own bordered option card.
  for (const [name, src] of [["questions", questions], ["brief", brief]] as const) assert.doesNotMatch(src, /borderRadius: 8, borderWidth: 1, borderColor: (selected|noted)/, name);
});
