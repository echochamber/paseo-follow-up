import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boxesWithin, holdsCss, railHolds, railKeeps, rowReserve, titleRoom, type Workstream } from "../shared/home";

/**
 * a-red-chip-never-folds (invariant 344): a red chip (a danger badge such as Conflict, or a PR chip whose checks
 * failed) never hides behind "+N". The rail holds its whole width (`railHolds`), and the line gives up its text first:
 * the line's floor and the title's room both leave that width. 2026-12-08 renders at 1440: a finished row whose line
 * was "Rebasing acme/orchard#7311 onto main." drew its Conflict and its PR as "+2", while its line kept 33 characters.
 */
const pr = (checks: { text: string; tone: "danger" | "success" | "muted" } | null) =>
  ({ label: "#48", tone: "open", checks, url: null }) as unknown as Workstream["pr"];
const conflict = { text: "Conflict", tone: "danger" as const };

test("the rail holds every red chip whole, and nothing for a calm row", () => {
  assert.equal(railHolds({ badges: [conflict], pr: pr({ text: "✓", tone: "success" }) }), railKeeps({ badges: [conflict], pr: null }), "Conflict alone, whole");
  assert.equal(railHolds({ badges: [], pr: pr({ text: "✗ 2", tone: "danger" }) }), railKeeps({ badges: [], pr: pr({ text: "✗ 2", tone: "danger" }) }), "failed checks are red too");
  const both = railHolds({ badges: [conflict], pr: pr({ text: "✗ 2", tone: "danger" }) });
  assert.ok(both > railKeeps({ badges: [conflict], pr: null }) + 40, `two red chips hold both (${both})`);
  assert.equal(railHolds({ badges: [{ text: "Approved", tone: "success" }], pr: pr({ text: "✓", tone: "success" }) }), 0);
  assert.equal(railHolds({ badges: [], pr: null }), 0);
});

test("the line's floor and the title's room leave the red chips' width, so the line yields before they fold", () => {
  const base = { title: "Orchard frost warnings", word: "Finished", mark: null, rail: true, sendNow: false, read: true };
  assert.equal(rowReserve({ ...base, holds: 70 }) - rowReserve(base), 70);
  const room = { word: "Finished", line: "Rebasing acme/orchard#7311 onto main.", mark: null, rail: true, sendNow: false, read: true };
  assert.equal(titleRoom({ ...room, holds: 70 }) - titleRoom(room), 70);
});

test("the desktop row gives its rail and its reserves the red chips' width", () => {
  const src = readFileSync(new URL("../client/home-list.tsx", import.meta.url), "utf8");
  const rail = src.slice(src.indexOf("const ChipRail = memo("), src.indexOf("\n}, (a, b)", src.indexOf("const ChipRail = memo(")));
  assert.match(rail, /railHolds\(s\)/, "the rail's min-width holds its red chips");
  const row = src.slice(src.indexOf("const Row = memo("));
  // The rail's own reserve (rail: true) is what the row keeps beside it, so it holds nothing for itself.
  const calls = (row.match(/(rowReserve|titleRoom)\(\{[^}]*\}\)/g) ?? []).filter(c => !/rail: true/.test(c));
  assert.ok(calls.length >= 3, "the row's reserves");
  for (const c of calls) assert.match(c, /holds: railHolds\(rail\)/, c);
});

test("a red PR chip is held at its drawn width, its label as drawn (\"#142 +1\")", () => {
  // 2026-12-09 rowchips at 1024: "#142 +1 ✗ 1" drew 89 px; the rail held 87 (the label counted without its space), so
  // the chip stuck out of its own hold and still folded into "+2".
  const held = railHolds({ badges: [], pr: { label: "#142+1", tone: "open", checks: { text: "✗ 1", tone: "danger" }, url: null } as unknown as Workstream["pr"] });
  assert.ok(held >= 89 + 2, `held ${held}`);
});

test("the hold never takes the room the row's title, word and time need: it caps at what the row leaves", () => {
  // 2026-12-09 rowchips at list 320: a fixed 119 px floor pushed Billing retries' "+2" onto its time.
  assert.equal(holdsCss(92, 300), "min(92px, max(0px, 100% - 300px))");
  const src = readFileSync(new URL("../client/home-list.tsx", import.meta.url), "utf8");
  const rail = src.slice(src.indexOf("const ChipRail = memo("), src.indexOf("\n}, (a, b)", src.indexOf("const ChipRail = memo(")));
  assert.match(rail, /holdsCss\(holds, reserve\)/, "on the web the rail's hold is capped by the row's reserve");
  const row = src.slice(src.indexOf("const Row = memo("));
  assert.match(row, /<ChipRail s=\{rail\} c=\{c\} dim=\{older\} reserve=\{rowReserve\(\{[^}]*\}\)\} \/>/, "the row hands its rail the reserve");
});

test("the rail folds by where its chips are now, not where they last changed size", () => {
  // 2026-12-09 rowchips after the cap: "#188 ✗ 1" (73 px) folded into "+1" beside ~100 free px. A chip's onLayout fires
  // only when its size changes (react-native-web), so a chip that was out of a narrow rail kept its old x once the rail
  // widened, and stayed hidden. On the web the rail reads its chips' boxes against its own, at every refit.
  const wrap = { left: 500, top: 40, width: 120 };
  assert.deepEqual(boxesWithin(wrap, [{ left: 547, top: 40, width: 73 }, null, { left: 520, top: 64, width: 59 }]),
    [{ x: 47, y: 0, width: 73 }, null, { x: 20, y: 24, width: 59 }]);
  const src = readFileSync(new URL("../client/home-list.tsx", import.meta.url), "utf8");
  const rail = src.slice(src.indexOf("const ChipRail = memo("), src.indexOf("\n}, (a, b)", src.indexOf("const ChipRail = memo(")));
  assert.match(rail, /boxesWithin\(/, "refit measures live on the web");
  assert.match(rail, /getBoundingClientRect/);
  assert.match(rail, /minWidth: \(held \&\& Platform\.OS === "web" \? `min\(\$\{holds\}px, 100%\)` : held\)/, "the wrap's floor is the hold, within the rail (its 100% is the rail's, not the row's)");
});
