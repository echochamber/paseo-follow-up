import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildHome, metaChips, railChips, type Workstream } from "../shared/home";
import { pr, snapshot, workspace } from "./fixtures";

type Snapshot = Parameters<typeof snapshot>[0];

/**
 * a-phone-row-says-what-the-desktop-row-says (invariant 342): a phone row's PR and badges come from the same list as
 * the desktop row's rail (`railChips`). 2026-12-08 renders: a workspace whose PR conflicts read "Conflict  #7311 ✓"
 * on Home at 1440 and only "#7311 ✓" at 390. The phone drew `s.pr` alone, and Conflict is a row badge.
 */
const NOW = Date.parse("2026-03-04T12:00:00Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

const row = (prs: Partial<Snapshot>[]): Workstream => {
  const w = workspace({ id: "w-frost", title: "Frost alerts", mainAgentId: "agent-frost", updatedAt: at(60),
    prs: prs.map((over, i) => pr({ key: `example/app#${48 + i}`, number: 48 + i, snapshot: snapshot(over) })) });
  return buildHome({ now: NOW, rows: [], paseo: [], tracked: [w] }).byKey.get("ws:w-frost")!;
};
const words = (chips: ReturnType<typeof railChips>) => chips.map(c => c.kind === "badge" ? c.badge.text : `${c.pr.label} ${c.pr.checks?.text ?? ""}`.trim());

test("a phone row names the conflict its desktop row names, in the same order", () => {
  const s = row([{ conflict: true }]);
  assert.deepEqual(words(railChips(s)), ["Conflict", "#48 ✓"]);
  assert.deepEqual(words(metaChips(s, "touch")), words(railChips(s)));
});

test("every badge the desktop rail draws, the phone draws too; the sidebar view keeps its PR alone", () => {
  const s = row([{ conflict: true, reviewDecision: "APPROVED" }]);
  assert.deepEqual(words(metaChips(s, "touch")), words(railChips(s)));
  assert.deepEqual(words(metaChips(s, "dense")), ["#48 ✓"]);
  // Show › Pull request off: the rail and the phone line both lose the PR, never the badges.
  const off = { ...s, pr: null };
  assert.deepEqual(words(metaChips(off, "touch")), ["Conflict", "Approved"]);
});

test("the phone row draws its chips through metaChips, never s.pr on its own", () => {
  const src = readFileSync(new URL("../client/home-list.tsx", import.meta.url), "utf8");
  const row = src.slice(src.indexOf("const Row = memo("));
  const phone = row.slice(row.indexOf("{touch ? <View"), row.indexOf(": dense ? <View"));
  assert.match(phone, /metaChips\(rail, dense \? "dense" : "touch"\)/, "a compact sidebar row (dense and touch) keeps the PR alone");
  assert.doesNotMatch(phone, /metaChips\(rail, "touch"\)/, "the phone branch never picks the touch list without checking dense");
  assert.doesNotMatch(phone, /PrSummaryText/, "the phone's PR comes from the same list as its badges");
  const meta = src.slice(src.indexOf("function MetaLine("), src.indexOf("\n}", src.indexOf("function MetaLine(")));
  assert.match(meta, /kind === "badge"/, "the meta line draws badges");
  assert.doesNotMatch(meta, /s\.pr\b/, "the meta line reads its chips, never the row's PR directly");
});
