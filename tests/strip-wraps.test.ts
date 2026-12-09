// Invariant 155, nothing-hides-past-the-edge (client/home-chrome.tsx StatusStrip, client/pill.tsx). 2026-11-28, the
// search-wrap renders of 2.6.0-beta.5: on a phone Home's status strip ran off the right edge ("4 W" at 360 wide with a
// large font, "1 Qui" at 390). Root cause: on touch the strip was a sideways ScrollView with its scroll indicator
// hidden, so chips past the edge were cut with nothing saying more was there; the page itself never overflowed, so
// the no-overflow check (invariant 8) passed. The pill's Later chips on a phone were the same. A row of chips now
// wraps onto its own lines on every device, and no client view scrolls sideways out of sight.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createElement } from "react";

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, unknown> };
const { create, act } = await import("react-test-renderer" as string) as {
  create: (el: unknown) => { root: { findAll(f: (n: Node) => boolean): Node[] } };
  act: (f: () => Promise<void> | void) => Promise<void>;
};
const { StatusStrip } = await import("../client/home-chrome");
const { PriorityLine } = await import("../client/priority-line");
const { formatWakeTime } = await import("../client/home-list");
const { homeCounts } = await import("../shared/home");
const { listEntries } = await import("../shared/list-entries");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const colors = new Proxy({}, { get: () => "#888888" });
const theme = { colors } as never;
const items = (n: number, extra: Record<string, unknown> = {}) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, ...extra }));
// Every group has rows: the most chips a phone strip draws.
const model = { raised: 0, groups: [
  { id: "needs", items: items(4) }, { id: "sending", items: items(2) }, { id: "running", items: items(1) },
  { id: "waiting", items: items(4) }, { id: "quiet", items: items(3, { readyToArchive: true }) }, { id: "later", items: items(2) },
] };

test("nothing-hides-past-the-edge: Home's phone status strip wraps, never scrolls sideways", async () => {
  let r!: ReturnType<typeof create>;
  await act(() => { r = create(createElement(StatusStrip as never, { theme, model, counts: homeCounts(model as never), filter: null, onFilter: () => {}, touch: true, dense: true } as never)); });
  const sideways = r.root.findAll(n => n.type === "ScrollView" && !!n.props.horizontal);
  assert.equal(sideways.length, 0, "no sideways scroller: chips past the edge would be cut with no hint");
  const bar = r.root.findAll(n => typeof n.type === "string" && n.props.accessibilityLabel === "Status")[0];
  assert.ok(bar, "the strip is a Status toolbar");
  const style = Object.assign({}, ...[bar!.props.style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;
  assert.equal(style.flexWrap, "wrap", "its chips wrap onto their own lines");
  // Every group with rows is still a chip, each with its count.
  for (const label of ["Needs you, 4", "Sending, 2", "Working, 1", "Waiting, 4", "Quiet, 3", "Later, 2"])
    assert.ok(r.root.findAll(n => typeof n.props.accessibilityLabel === "string" && (n.props.accessibilityLabel as string).startsWith(label)).length, `${label} is drawn`);
  // "N to archive" holds the chips' 44 row with a box: a lineHeight would grow with a large font and push the next line down.
  const archive = r.root.findAll(n => typeof n.type === "string" && n.props.testID === "strip-archivable")[0];
  assert.ok(archive, "the archive note is drawn");
  assert.equal((Object.assign({}, ...[archive!.props.style].flat(Infinity).filter(Boolean)) as Record<string, unknown>).minHeight, 44);
  assert.ok(!r.root.findAll(n => [n.props.style].flat(Infinity).some(st => st && typeof st === "object" && "lineHeight" in st && (st as { lineHeight: number }).lineHeight >= 44)).length, "no text takes its row height from a lineHeight");
});

test("nothing-hides-past-the-edge: no client view scrolls sideways unless it says so", async () => {
  // A sideways scroller is allowed only with a visible sign that more is there, named here with why.
  const ALLOWED: Record<string, string> = {
    // A card's table too wide for its card: the first column stays pinned, the cut edge fades, a scrollbar shows and the
    // label says "scrolls sideways" (shared/card-view.ts tableLayout; the cards harness guard checks it really scrolls).
    "client/card-blocks.tsx:ScrollView": "a wide table in a shown card, with a pinned first column and an edge fade",
    // The sidebar's phone status badges (StatusBadges): one row under the filter (2.7.0, two wrapped rows took a fifth of
    // the screen); each edge with more past it fades (status-badges.test.ts checks the fades follow the scroll).
    "client/home-chrome.tsx:ScrollView": "the sidebar's phone status badges, one row with an edge fade on each side with more",
  };
  const root = join(import.meta.dirname, "..");
  const files = ["index.client.tsx", ...(await readdir(join(root, "client"))).filter(f => /\.tsx?$/.test(f)).map(f => `client/${f}`)];
  const found: string[] = [];
  for (const f of files) {
    const src = await readFile(join(root, f), "utf8");
    for (const m of src.matchAll(/<(ScrollView|FlatList|HostScrollView)\b[^>]*\bhorizontal\b/g)) {
      const line = src.slice(0, m.index).split("\n").length;
      if (!ALLOWED[`${f}:${m[1]}`]) found.push(`${f}:${line} <${m[1]} horizontal>`);
    }
  }
  assert.deepEqual(found, [], "a row that doesn't fit wraps (invariant 8: chips go on their own wrapping line)");
});

test("desktop StatusStrip hides zero-count buckets and makes N to archive clickable", async () => {
  const sparse = { raised: 0, groups: [{ id: "needs", items: items(2) }, { id: "quiet", items: items(1, { readyToArchive: true }) }] };
  const picked: unknown[] = [];
  let r!: ReturnType<typeof create>;
  await act(() => {
    r = create(createElement(StatusStrip as never, { theme, model: sparse, counts: homeCounts(sparse as never), filter: null, onFilter: (g: unknown) => picked.push(g), touch: false, dense: false } as never));
  });
  const labels = r.root.findAll(n => n.props.accessibilityRole === "button").map(n => String(n.props.accessibilityLabel));
  assert.ok(labels.some(l => l.startsWith("Needs you, 2")), "non-zero group shown");
  assert.ok(labels.some(l => l.startsWith("to archive, 1")), "archive chip is clickable button");
  assert.ok(!labels.some(l => l.startsWith("Updates, 0") || l.startsWith("Working, 0") || l.startsWith("Sending, 0")), "zero-count buckets hidden on desktop");
  const archBtn = r.root.findAll(n => n.props.testID === "strip-archivable" && typeof n.props.onPress === "function")[0];
  await act(() => { (archBtn!.props.onPress as () => void)(); });
  assert.deepEqual(picked, ["archivable"]);
  const filteredEntries = listEntries({
    model: { groups: [{ id: "needs", title: "Needs you", items: [{ key: "ws:n1", group: "needs", readyToArchive: false }] as never }, { id: "quiet", title: "Quiet", items: [{ key: "ws:q1", group: "quiet", readyToArchive: true }, { key: "ws:q2", group: "quiet", readyToArchive: false }] as never }], needs: 1, running: 0, byKey: new Map(), hold: null, sort: "priority", rankedAt: null, priorities: new Map(), activityKnown: false },
    closed: new Set(), openProjects: new Set(), pages: {}, results: null, hits: null, filter: "archivable", overseer: false, touch: false, afterNeeds: false,
  });
  assert.deepEqual(filteredEntries.filter(e => e.type === "row").map(e => (e as { s: { key: string } }).s.key), ["ws:q1"]);
});

test("PriorityLine drops redundant Paseo chip while preserving external source chips", async () => {
  let paseoRender!: ReturnType<typeof create>;
  let linearRender!: ReturnType<typeof create>;
  await act(() => {
    paseoRender = create(createElement(PriorityLine as never, { reason: "Blocked PR", source: { kind: "paseo", label: "Paseo" }, c: colors } as never));
    linearRender = create(createElement(PriorityLine as never, { reason: "Sprint blocker", source: { kind: "linear", label: "Linear" }, c: colors } as never));
  });
  const textOf = (r: ReturnType<typeof create>) => r.root.findAll(n => typeof n.type === "string" && typeof n.props.children === "string").map(n => n.props.children).join("|");
  assert.equal(textOf(paseoRender), "Blocked PR");
  assert.equal(textOf(linearRender), "Linear|Sprint blocker");
  assert.equal(formatWakeTime("18:00"), "Until 18:00");
  assert.equal(formatWakeTime("tomorrow 09:00"), "Until tomorrow 09:00");
  assert.equal(formatWakeTime("in 25m"), "in 25m");
  assert.equal(formatWakeTime("#12 merges"), "#12 merges");
  assert.equal(formatWakeTime("next event"), "next event");
});
