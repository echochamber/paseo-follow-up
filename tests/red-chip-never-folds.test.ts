import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { railHolds, railKeeps, rowReserve, titleRoom, type Workstream } from "../shared/home";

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
  const calls = row.match(/(rowReserve|titleRoom)\(\{[^}]*\}\)/g) ?? [];
  assert.ok(calls.length >= 3, "the row's reserves");
  for (const c of calls) assert.match(c, /holds: railHolds\(rail\)/, c);
});
