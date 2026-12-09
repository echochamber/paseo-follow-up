import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { lineFloorCss, markFloorCss, railChips, READ_PX, rowReserve, titleFloor, titleMaxCss, titleRoom, TITLE_KEEPS, type Workstream } from "../shared/home";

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
  assert.match(desktop, /<ChipRail s=\{rail\} c=\{c\} dim=\{older\} reserve=\{rowReserve\(\{[^}]*\}\)\} \/>/);
  assert.doesNotMatch(desktop, /<BadgeView|<PrChipView/, "a chip outside the rail can't yield");
});

test("the line shrinks first (to its floor), the rail's hidden second line drops chips whole, in priority order", async () => {
  const rail = block(await src(), "function ChipRail(");
  for (const rule of [/flexGrow: 1, flexShrink: 10000, flexBasis: railKeeps\(s\)/, /minWidth: \(held && Platform\.OS === "web" \? `min\(\$\{holds\}px, 100%\)` : held\)/, /height: 20/, /overflow: "hidden"/, /flexWrap: "wrap"/, /hiddenChips\(/]) assert.match(rail, rule);
  assert.match(rail, /railChips\(s\)/, "the rail draws railChips' order: the last to fit drops first");
});

test("nothing runs onto the time: the rail keeps \"+N\" whole and the title gives way last with a whole shrink factor", async () => {
  const all = await src();
  const rail = block(all, "function ChipRail(");
  assert.match(rail, /const more = hidden\.size > 0 \? morePx\(hidden\.size\) : 0;/, "a rail that says +N keeps the count's width");
  assert.match(rail, /`max\(\$\{more\}px, \$\{held\} \+ \$\{6 \+ more\}px\)`/, "beside its red chips' hold, and never less than the count (invariant 344)");
  assert.match(rail, /minWidth: least,/);
  const row = block(all, "const Row = memo(");
  const title = row.match(/<Text numberOfLines=\{1\} style=\{\{ flexShrink: sendNow \? 1 : 0, minWidth: titleFloor\(titleText\), maxWidth: Platform\.OS === "web" \? titleMaxCss\(titleText, /);
  // 2026-12-04, 1440: a token shrink 0.001 drew "+3" over the time (factors summing below 1 absorb only that share);
  // a factor of 100 still lost the title a pixel to its line ("acme-split-shipme…"). It never shrinks: its max-width
  // is the room the rest of the row leaves.
  assert.ok(title, "the wide row's title is bounded by the room the row leaves, never by a shrink factor");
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
  assert.equal(titleMaxCss("acme-split-shipments", 300), "max(80px, min(55%, 100% - 300px))", "the room the row leaves, never under its floor");
  const wide = rowReserve({ title: "Search filters", word: "Question", mark: "1 running", rail: true, sendNow: false, read: false });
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
  // Needs you and Updates rows alike (leads): the word (Merged, Done, Answer) keeps its place.
  assert.match(row, /s\.word && leads\(s\.group\) \? <Text numberOfLines=\{1\} style=\{\{ flexShrink: 0, color, fontSize: 12 \}\}>\{s\.word\}/);
  assert.match(row, /\.\.\.s\.badges\.map\(b => b\.text\), s\.pr && prChipSpoken\(s\.pr\)/);
});

test("a chip never truncates (a-row-never-clips-a-chip): it shows whole or drops into \"+N\"; the time never shrinks", async () => {
  const s = await src();
  // 2026-12-04 renders: a lone "Conflict" badge shrank to a sliver ("C") at the end of a Send row.
  for (const name of ["export function BadgeView(", "export function PrChipView("]) assert.match(block(s, name), /testID="follow-up-row-chip"[^>]*style=\{\{ flexShrink: 0,/, name);
  assert.match(block(s, "export function PrChipView("), /flexShrink: 0, color: c\.foreground[^]*\{prLabelText\(s\.pr\.label\)\}/, "the PR number never truncates");
  assert.match(block(s, "function RowTime("), /testID="follow-up-row-time" style=\{\{ flexShrink: 0[,}]/);
});

test("a squeezed line shows words or nothing, and the running mark's words show whole or not at all", async () => {
  // 2026-12-04 list 320 render: "Permission · ◌ 1." — the mark's "1 running" cut to "1.", and a line squeezed to a few
  // pixels left a lone "·" or "· …".
  const s = await src();
  const row = block(s, "const Row = memo(");
  const line = row.slice(row.indexOf('testID="follow-up-row-line"'), row.indexOf("<RunningMark"));
  assert.match(line, /flexWrap: "wrap"[^}]*height: 16, overflow: "hidden"/, "the line is one line high and wraps what doesn't fit out of sight");
  assert.match(line, /<View style=\{\{ width: 0, height: 16 \}\} \/>\s*<Text (?:ref=\{lineRef as never\} )?numberOfLines=\{1\} style=\{\{ flexGrow: 1, flexShrink: 1, flexBasis: LINE_SHOWS, minWidth: LINE_SHOWS/, "its words need LINE_SHOWS beside a zero-width spacer, or wrap away");
  const mark = block(s, "function RunningMark(");
  assert.match(mark, /web \? \{ flexWrap: "wrap"[^}]*overflow: "hidden"/);
  assert.match(mark, /testID="follow-up-row-running-text" numberOfLines=\{1\} style=\{\{ flexShrink: web \? 0 : 1/, "the count never ellipsizes on the web");
});

/** A CSS min()/max() width from shared/home.ts, resolved in a box `w` px wide. */
const resolve = (css: string, w: number): number =>
  Function(`return ${css.replace(/(\d+(?:\.\d+)?)%/g, (_, p) => String(Number(p) / 100 * w)).replace(/px/g, "").replace(/\b(min|max)\(/g, "Math.$1(")}`)() as number;

test("an update's Read pill is in the row's reserve: the title and line give way before it reaches the time (invariant 34)", async () => {
  // 2026-12-06, Home's Pinned at 1440: a merged-PR update read "+1", then its Read pill drawn over "2m". The pill sat
  // in the row's line but in neither the title's room (titleMaxCss) nor the line's floor (rowReserve), so the row's
  // floors overran it by the pill's width. Its parts as laid out: title, word, line, "+N", the pill, 10 px apart.
  const title = "acme-order-export-to-the-warehouse", word = "Merged", line = "Order export runs nightly at 01:00 and the warehouse gets every order";
  const pill = 10 + 8 + 59, more = 6 + 8 * 2 + 2;
  for (let w = 380; w <= 900; w += 20) {
    const t = Math.min(title.length * 7, resolve(titleMaxCss(title, titleRoom({ word, line, mark: null, rail: true, sendNow: false, read: true })), w));
    const l = resolve(lineFloorCss(line, rowReserve({ title, word, mark: null, rail: true, sendNow: false, read: true })), w);
    const drawn = t + 10 + word.length * 7 + 10 + l + 10 + more + pill;
    assert.ok(drawn <= w + 0.5, `a ${w} px row draws ${Math.round(drawn)} px: the pill runs onto the time`);
  }
  assert.ok(READ_PX >= pill, `READ_PX (${READ_PX}) covers the pill, its margin and the gap (${pill})`);
  // Both floors on the row read the pill: the title's room and the line's (and the running mark's) reserve.
  const row = block(await src(), "const Row = memo(");
  assert.match(row, /titleMaxCss\(titleText, titleRoom\(\{[^}]*read: !!readChip \}\)\)/, "the title's room leaves the pill");
  assert.equal((row.match(/rowReserve\(\{[^}]*read: !!readChip \}\)/g) ?? []).length, 3, "the line's floor, the running mark's reserve and the rail's hold leave the pill");
});
