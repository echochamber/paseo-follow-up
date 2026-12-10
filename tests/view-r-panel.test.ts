import test from "node:test";
import assert from "node:assert/strict";
import { capRows, dockTiles, dockRows, dockOneLine, DOCK_SLACK, indexSections, fitCount, lastActivityWords, quietRows, CAP, QUIET_CAP } from "../shared/view-r";

/**
 * The new view's side panel and phone (invariant 225, the-panel-is-needs-you-and-a-dock): tiles under the header that
 * never move, Needs you filling what is left, a short list never a blank box, and a 5-row cap on every index section
 * of the tab view. Invented data only.
 */

test("225: every tab section shows at most 5 rows; past that the 4 first and \"N more\"", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => `r${i}`);
  assert.deepEqual(capRows(rows(5)), { shown: rows(5), more: 0 });
  assert.deepEqual(capRows(rows(6)), { shown: rows(4), more: 2 });
  assert.deepEqual(capRows(rows(20)), { shown: rows(4), more: 16 });
  assert.deepEqual(capRows([]), { shown: [], more: 0 });
  assert.equal(CAP, 5);
});

test("225, 272: the dock's tiles read in the index's order, in two rows, the same at any count but Resources and Cards", () => {
  const base = { prs: { count: 20, state: "1 to fix", tone: "danger" as const }, resources: 3, found: 2, agents: 6, tasks: { count: 29, state: null, tone: "plain" as const }, cards: 3 };
  const full = dockTiles(base);
  const empty = dockTiles({ prs: { count: 0, state: null, tone: "plain" }, resources: 0, found: 2, agents: 1, tasks: { count: 0, state: null, tone: "plain" }, cards: 0 });
  assert.deepEqual(full.map(t => t.key), ["resources", "cards", "agents", "prs", "tasks"]);
  assert.deepEqual(full.map(t => t.key), indexSections().filter(s => s !== "needs" && s !== "goal"), "the dock reads in the index's order");
  assert.deepEqual(dockRows(full).map(r => r.map(t => t.key)), [["resources", "cards"], ["agents", "prs", "tasks"]], "two rows: what you reach for, then the machinery");
  assert.deepEqual(empty.map(t => t.key), full.map(t => t.key).filter(k => k !== "cards"), "a count never moves a tile; Cards, like Resources, shows only once there is one (invariant 343: no 'Cards 0')");
  assert.equal(full.find(t => t.key === "prs")!.words, "1 to fix", "the PRs tile says its most urgent state beside the count");
  assert.equal(full.find(t => t.key === "resources")!.muted, false);
  assert.equal(full.find(t => t.key === "tasks")!.words, null, "a plain state adds no words");
});

test("272: with nothing pinned the Resources tile stays first and reads \"Resources · 2 found\"; with nothing found either, no tile", () => {
  const counts = { prs: { count: 0, state: null, tone: "plain" as const }, agents: 1, tasks: { count: 0, state: null, tone: "plain" as const }, cards: 0 };
  const onlyFound = dockTiles({ ...counts, resources: 0, found: 2 });
  const r = onlyFound[0]!;
  assert.equal(r.key, "resources", "still first: one order everywhere");
  assert.equal(r.count, null, "no \"0\": nothing pinned has no count");
  assert.equal([r.label, r.count, r.words].filter(x => x != null).join(" · "), "Resources · 2 found");
  assert.equal(r.muted, true, "nothing pinned: muted");
  const none = dockTiles({ ...counts, resources: 0, found: 0 });
  assert.deepEqual(none.map(t => t.key), ["agents", "prs", "tasks"], "nothing pinned or found: no Resources tile (and no cards: no Cards tile)");
  assert.deepEqual(dockRows(none).map(row => row.map(t => t.key)), [[], ["agents", "prs", "tasks"]], "the machinery keeps its own row (an empty first row draws nothing)");
  assert.equal(dockTiles({ ...counts, resources: 1, found: 0 })[0]!.words, null, "pinned: the count, no found words");
});

test("225: Needs you shows every entry that fits its height, then \"N more\"", () => {
  assert.equal(fitCount([30, 30, 30], 200, 30), 3, "all fit: no more line");
  assert.equal(fitCount([60, 60, 60, 60], 200, 30), 2, "room is kept for the \"N more\" line");
  assert.equal(fitCount([60, 60, 60, 60], 0, 30), 4, "not measured yet: draw them all");
  assert.equal(fitCount([], 200, 30), 0);
});

test("225: nothing needs you is never a blank box: what is moving, at most 5 rows, else the last activity's age", () => {
  const agents = ["a1", "a2"]; const prs = ["p1", "p2", "p3", "p4"];
  assert.deepEqual(quietRows(agents, prs), ["a1", "a2", "p1", "p2", "p3"], "running agents first, then PRs in checks or review");
  assert.equal(QUIET_CAP, 5);
  assert.deepEqual(quietRows([], []), []);
  const now = Date.parse("2026-12-05T12:00:00Z");
  assert.equal(lastActivityWords("2026-12-05T10:31:00Z", now), "Nothing needs you · last activity 1h ago", "one unit, so the line fits a panel");
  assert.equal(lastActivityWords("2026-12-05T11:58:00Z", now), "Nothing needs you · last activity 2m ago");
  assert.equal(lastActivityWords(null, now), "Nothing needs you");
});

test("225, 272: a dock tile is as wide as its words first, so three tiles in a 380 px panel keep their counts", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../client/view-r.tsx", import.meta.url), "utf8");
  const dock = src.slice(src.indexOf("function DockBody("), src.indexOf("\n}\n", src.indexOf("function DockBody(")));
  // flex: N sizes every tile from zero, so PRs' share cut "Agents 3" to "Agent…" (2026-12-05 render, side panel 1440).
  assert.doesNotMatch(dock, /\bflex: grow\(d\)/, "a tile never starts from zero width");
  assert.match(dock, /flexBasis: "auto"/, "a tile starts at its content's width; only the spare room is shared");
});

test("225: a dock tile never cuts its name, count or status, on a phone or in the side panel", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../client/view-r.tsx", import.meta.url), "utf8");
  const dock = src.slice(src.indexOf("function DockBody("), src.indexOf("\n}\n", src.indexOf("function DockBody(")));
  // Beta.28: a 390 px phone read "Agent…", "PRs 13 · 1 t…", "Tasks 46 · 1 waiting o…"; the side panel at 1440 "Ag…".
  const two = dock.slice(dock.indexOf("{two ? <>"), dock.indexOf("</> : <>"));
  assert.ok(two.length > 0, "a tile has a two-line form");
  assert.doesNotMatch(two, /numberOfLines/, "no line clamp in the two-line form: its words wrap instead");
  assert.match(two, /\{d\.words\}<\/Text>/, "the status is its own line under the name and count");
  assert.match(dock, /dockOneLine\(/, "one rule picks the form on every surface, from measured words");
  assert.doesNotMatch(dock, /compact \? <>|\{compact \?/, "the form is never picked by the surface alone");
  assert.match(dock, /minHeight: compact \? 44 : 32/, "a wrapped tile grows, never shorter than its one-line height");
});

test("225: a dock row stays on one line only when every tile's words fit it", () => {
  const o = { chrome: 36, gap: 6, compact: false };
  // The side panel at 1440 (row 304 px): "Agents 6", "PRs 17 · 1 to fix", "Tasks 30 · 1 waiting on you" don't fit.
  assert.equal(dockOneLine([52, 100, 168], 304, o), false);
  // A wider panel (row 480 px) fits them: one line, as before.
  assert.equal(dockOneLine([52, 100, 168], 480, o), true);
  // Row 1 with no status fits even on a phone.
  assert.equal(dockOneLine([96, 58], 340, { ...o, compact: true }), true);
  // Exactly full is not enough: the slack keeps a rounding pixel from clamping a word.
  assert.equal(dockOneLine([100, 100], 100 + 100 + 36 * 2 + 6 + DOCK_SLACK - 1, o), false);
  // Unmeasured: a phone starts at two lines, a panel at one (no jump on the common case).
  assert.equal(dockOneLine([0, 0, 0], 300, { ...o, compact: true }), false);
  assert.equal(dockOneLine([52, 100, 168], 0, o), true);
});
