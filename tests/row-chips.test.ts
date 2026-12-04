import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { lineFloorCss, markFloorCss, railChips, rowReserve, titleFloor, titleFloorCss, TITLE_KEEPS, type Workstream } from "../shared/home";

/**
 * row-chips-never-cover-the-time (2026-11-16): a desktop Home row's badges and PR chip yield (shrink, drop the
 * lowest-ranked chip, truncate the last one) before the time column moves. The geometry is checked in a real browser
 * by `scripts/screenshots.mjs --only rowchips` (CDP boxes at list widths 320, 360 and 400); this pins the layout rules.
 */
const src = () => readFile(join(import.meta.dirname, "..", "client/home-list.tsx"), "utf8");
const block = (s: string, start: string) => { const i = s.indexOf(start); assert.ok(i >= 0, `${start} not found`); return s.slice(i, s.indexOf("\n}", i)); };

test("the desktop row draws its chips through one rail, never loose beside the line", async () => {
  const s = await src();
  const row = block(s, "const Row = memo(");
  const desktop = row.slice(row.indexOf("</View> : <View style={{ flex: 1"));
  assert.match(desktop, /<ChipRail s=\{rail\} c=\{c\} dim=\{older\} \/>/);
  assert.doesNotMatch(desktop, /<BadgeView|<PrChipView/, "a chip outside the rail can't yield");
});

test("the line shrinks first (to its floor), the rail's hidden second line drops chips whole, in priority order", async () => {
  const rail = block(await src(), "function ChipRail(");
  for (const rule of [/flexGrow: 1, flexShrink: 10000, flexBasis: railKeeps\(s\)/, /minWidth: 0/, /height: 20/, /overflow: "hidden"/, /flexWrap: "wrap"/, /hiddenChips\(/]) assert.match(rail, rule);
  assert.match(rail, /railChips\(s\)/, "the rail draws railChips' order: the last to fit drops first");
});

test("nothing runs onto the time: the rail keeps \"+N\" whole and the title gives way last with a whole shrink factor", async () => {
  const all = await src();
  const rail = block(all, "function ChipRail(");
  assert.match(rail, /minWidth: hidden\.size > 0 \? morePx\(hidden\.size\) : 0/, "a rail that says +N keeps the count's width");
  const row = block(all, "const Row = memo(");
  const title = row.match(/<Text numberOfLines=\{1\} style=\{\{ flexShrink: ([^,]+), minWidth: Platform\.OS === "web" \? titleFloorCss\(titleText, [^]*?: titleFloor\(titleText\), maxWidth: "55%"/);
  assert.ok(title, "the wide row's title is found");
  // 2026-12-04, 1440: a token 0.001 let CSS absorb only 0.1 % of the overflow ("2 running", "+3" and "now" drawn over each other).
  assert.equal(title![1], "100", "the title's shrink factor is whole: flex factors that sum below 1 absorb only that share of the overflow");
  // Ranked a hundredfold apart, so each gives way only once the one before is at its floor: line, rail, title, then the
  // running mark (2026-12-04: at factor 1 beside a title at 1, the mark read "2 r…" at 1440 with room to spare).
  assert.match(all, /<RunningMark s=\{s\} c=\{c\} size=\{12\} lineHeight=\{16\} tight reserve=\{rowReserve\(\{ title: titleText, word: [^}]+, mark: null,/, "the wide mark knows what the rest of its row needs");
  // 2026-12-04, lists of 400 px and less: a fixed 160 px line floor beside the word, the mark and "+N" left the title to
  // absorb everything ("S…", blank titles) and still ran onto the time. The floor gives way once the row lacks room.
  assert.match(row, /minWidth: Platform.OS === "web" \? lineFloorCss\(lineText\(s, hit\), rowReserve\(\{ title: titleText, word: [^}]+, mark: [^}]+, rail: [^}]+, sendNow: [^}]+\}\)\)/);
  // 320 px list (2026-12-04): "Permission · 1 running +1" ran "+1" over "1h": the row's minimums (title 80, word, mark
  // 57, "+N", gaps) were 247 px in 226. The wide mark's words give way last of all, down to its spinner.
  const mark = block(all, "function RunningMark(");
  assert.match(mark, /flexShrink: web \? 1 : 0, minWidth: web \? markFloorCss\(text, size, reserve\)/, "a wide row's running mark gives way, down to its spinner, only once the row lacks room");
  assert.equal(markFloorCss("2 running", 12, 200), "min(104px, max(24px, 100% - 200px))", "whole while the row has room, else down to the spinner");
  assert.equal(lineFloorCss("x".repeat(200), 290), "min(160px, max(0px, 100% - 290px))");
  assert.equal(titleFloor("Search filters for the saved views"), TITLE_KEEPS, "a long title keeps 80 px");
  assert.equal(titleFloor("SSO"), 21, "a short one its own width");
  // 2026-12-04, 1440: with a shrink factor alone the title lost a pixel to its line ("acme-split-shipme…").
  assert.equal(titleFloorCss("acme-split-shipments", 300), "min(136px, max(80px, 100% - 300px), 55%)", "whole while the row has room");
  const wide = rowReserve({ title: "Search filters", word: "Question", mark: "1 running", rail: true, sendNow: false });
  assert.ok(wide >= 80 + 8 * 7 + 9 * 7 + 30 + 40 && wide <= 320, `the reserve covers title floor, word, mark and "+N" (${wide})`);
});

test("chips rank red, amber, green, grey: a failing check outlasts Approved, and the PR chip leads its tone", () => {
  const pr = (tone: "danger" | "success" | "muted" | null) => ({ label: "#142", tone: "open", checks: tone ? { text: "x", tone } : null, url: null }) as unknown as Workstream["pr"];
  const order = (badges: Workstream["badges"], p: Workstream["pr"]) => railChips({ badges, pr: p }).map(c => c.kind === "badge" ? c.badge.text : "PR");
  assert.deepEqual(order([{ text: "Asks you", tone: "warning" }, { text: "Approved", tone: "success" }], pr("danger")), ["PR", "Asks you", "Approved"]);
  assert.deepEqual(order([{ text: "Asks you", tone: "warning" }, { text: "Approved", tone: "success" }], pr("success")), ["Asks you", "PR", "Approved"]);
  assert.deepEqual(order([{ text: "Merge ready", tone: "success" }, { text: "Conflict", tone: "danger" }], pr(null)), ["Conflict", "PR", "Merge ready"]);
  assert.deepEqual(order([{ text: "Main agent changed", tone: "muted" }], pr("muted")), ["PR", "Main agent changed"]);
  assert.deepEqual(order([], null), []);
});

test("a Needs-you row's word keeps its place, and the row's label names every chip, even a hidden one", async () => {
  const row = block(await src(), "const Row = memo(");
  assert.match(row, /s\.word && s\.group === "needs" \? <Text numberOfLines=\{1\} style=\{\{ flexShrink: 0, color, fontSize: 12 \}\}>\{s\.word\}/);
  assert.match(row, /\.\.\.s\.badges\.map\(b => b\.text\), s\.pr && prChipSpoken\(s\.pr\)/);
});

test("a chip never truncates (a-row-never-clips-a-chip): it shows whole or drops into \"+N\"; the time never shrinks", async () => {
  const s = await src();
  // 2026-12-04 renders: a lone "Conflict" badge shrank to a sliver ("C") at the end of a Send row.
  for (const name of ["export function BadgeView(", "export function PrChipView("]) assert.match(block(s, name), /testID="follow-up-row-chip"[^>]*style=\{\{ flexShrink: 0,/, name);
  assert.match(block(s, "export function PrChipView("), /flexShrink: 0, color: c\.foreground[^]*\{s\.pr\.label\}/, "the PR number never truncates");
  assert.match(block(s, "function RowTime("), /testID="follow-up-row-time" style=\{\{ flexShrink: 0[,}]/);
});
