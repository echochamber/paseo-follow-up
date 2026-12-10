// The harness opens Catch up through one helper that knows every label Home gives its entry (docs/testing.md).
// 2026-12-07: every desktop Catch up shot (the gallery's, catch-up, dictation, compass, dismiss, menus) timed out on its
// first click. The daily brief's button lost its count on 2026-12-01 ("Catch up on what needs you, one at a time"),
// desktop's only entry since, and eight copies of the numbered pattern in the scripts never matched it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { MODE } from "../shared/catch-up";

test("the harness's Catch up entry matches every label Home gives the button", async () => {
  // @ts-expect-error: a plain .mjs helper without types
  const { CATCH_UP_ENTRY } = await import("../scripts/ui-home.mjs") as { CATCH_UP_ENTRY: RegExp };
  for (const label of [MODE.buttonLabel(1), MODE.buttonLabel(3), MODE.buttonNeedsLabel(1), MODE.buttonNeedsLabel(2), MODE.buttonPlainLabel])
    assert.match(label, CATCH_UP_ENTRY, `the entry pattern misses "${label}"`);
  assert.doesNotMatch(MODE.buttonLabel(2).replace("Catch up", "Catch up skipped"), CATCH_UP_ENTRY);
});

test("no script opens Catch up with its own pattern", () => {
  const own = readdirSync("scripts").filter(f => f.endsWith(".mjs") && f !== "ui-home.mjs")
    .flatMap(f => readFileSync(`scripts/${f}`, "utf8").split("\n").map((line, i) => ({ at: `scripts/${f}:${i + 1}`, line })))
    .filter(({ line }) => /name: \/\^Catch up on /.test(line)).map(({ at }) => at);
  assert.deepEqual(own, [], "open Catch up with openCatchUp or CATCH_UP_ENTRY from scripts/ui-home.mjs");
});

// 2026-12-06 "Read replaces Sign off" renamed the dock's moves; the gallery's phone decision card still waited on a
// "Sign off" button and timed out. Drives take the moves' names from shared/i18n.ts (`MOVES` in scripts/screenshots.mjs).
test("no script waits on a dock move by a name the client no longer uses", () => {
  const stale = readdirSync("scripts").filter(f => f.endsWith(".mjs"))
    .flatMap(f => readFileSync(`scripts/${f}`, "utf8").split("\n").map((line, i) => ({ at: `scripts/${f}:${i + 1}`, line })))
    .filter(({ line }) => !/^\s*\/\//.test(line) && /["'`]Sign off( & next)?["'`]/.test(line)).map(({ at }) => at);
  assert.deepEqual(stale, [], "use MOVES.signOff / MOVES.signOffNext (shared/i18n.ts EN.moves)");
});
