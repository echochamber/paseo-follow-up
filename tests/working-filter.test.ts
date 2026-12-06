// Invariant 240, the Working filter (`working-lists-every-running-workspace`). 2026-12-06, the developer: they want to
// see every workspace that is working, even when it also needs them. A workspace is still one row (invariant 279), in
// the group of what it needs; the Working chip (Home's status row, the sidebar view's strip) counts every workspace
// with a running agent, and picking it lists them all, a Needs-you row keeping its ask line and "· N running".
import test from "node:test";
import assert from "node:assert/strict";
import { buildHome, runningMark } from "../shared/home";
import { arrangeHome, arrangedCounts, DEFAULT_HOME_VIEW } from "../shared/home-arrange";
import { listEntries } from "../shared/list-entries";
import { deckCards } from "../shared/catch-up";
import type { InboxRow, Reason } from "../shared/inbox";
import { workspace } from "./fixtures";

const NOW = Date.parse("2026-11-09T09:50:00.000Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const row = (agentId: string, patch: Partial<InboxRow> = {}): InboxRow => ({
  agentId, workspaceId: `w-${agentId}`, title: "Main", workspaceTitle: `Workspace ${agentId}`, multiRoot: false, status: "idle", delegatedFrom: null, resumesAt: null,
  lastActivityAt: at(5), needs: null, snooze: null, signedOffAt: null, undoable: false, seq: 1, muteTurn: false, enable_finish_flags: true, brief: null, ...patch,
});
const flagged = (agentId: string, reason: Reason, minutesAgo: number, patch: Partial<InboxRow> = {}) =>
  row(agentId, { needs: { reasons: [{ reason, at: at(minutesAgo), detail: `${reason} detail`, dedupeKey: reason }], since: at(minutesAgo) }, ...patch });

// Two workspaces in Needs you while their agents run (one pinned), one idle in Needs you, one plain Working row, one
// pinned plain Working row.
const paseo = [
  { id: "w-gust", name: "acme-gust-alerts", project: "acme", activityAt: at(5), pinnedAt: "2026-11-08T08:00:00.000Z" },
  { id: "w-reel", name: "acme-reel-sync", project: "acme", activityAt: at(5), pinnedAt: "2026-11-08T07:00:00.000Z" },
  ...["w-tide", "w-idle", "w-spin"].map(id => ({ id, name: id, project: "acme", activityAt: at(5), pinnedAt: null })),
];
const model = () => buildHome({
  now: NOW, paseo: paseo as never, tracked: [workspace({ id: "w-x", enable_tracking: false })],
  rows: [
    flagged("gust", "review", 4, { status: "running" }),
    flagged("tide", "permission", 6, { status: "running" }),
    flagged("idle", "permission", 2),
    row("spin", { status: "running" }),
    row("reel", { status: "running" }),
  ],
});
const facts = (id: string) => paseo.find(p => p.id === id) as never;

test("the Working chip counts every workspace with a running agent; Needs you and the deck are unchanged", () => {
  const m = model();
  const arranged = arrangeHome(m, DEFAULT_HOME_VIEW, facts);
  const counts = arrangedCounts(m, arranged);
  assert.equal(counts.running, 4, "gust and tide (Needs you, running), spin and reel (Working)");
  assert.equal(counts.running, m.running, "the chip says what the brief's 'N running' says");
  assert.equal(counts.needs, 3, "Needs you counts its own rows, as before");
  assert.equal(deckCards({ model: { groups: arranged.byGroup }, rows: [], items: () => [], answers: () => [] }).length, 3, "Catch up deals Needs you only");
  // Still one row per workspace in the unfiltered list (invariant 279).
  const listed = [...(arranged.pinned ?? []), ...arranged.sections.flatMap(s => s.items)].map(s => s.workspaceId);
  assert.equal(new Set(listed).size, listed.length, `one row per workspace: ${listed.join(", ")}`);
});

test("picking Working lists every running workspace; a Needs-you row keeps its ask and its '· N running'", () => {
  const m = model();
  const arranged = arrangeHome(m, DEFAULT_HOME_VIEW, facts);
  const rows = listEntries({ model: m, closed: new Set(), openProjects: new Set(), pages: {}, briefLine: undefined, results: null, hits: null, filter: "running", overseer: false, touch: false, afterNeeds: false, arranged })
    .filter(e => e.type === "row").map(e => (e as { s: { workspaceId: string; group: string; word: string | null; running?: number } }).s);
  assert.deepEqual(rows.map(s => s.workspaceId).sort(), ["w-gust", "w-reel", "w-spin", "w-tide"], "pinned ones included");
  const gust = rows.find(s => s.workspaceId === "w-gust")!;
  assert.equal(gust.group, "needs");
  assert.equal(gust.word, "Review", "its ask line stays");
  assert.equal(runningMark(gust as never), "1 running");
  const header = listEntries({ model: m, closed: new Set(), openProjects: new Set(), pages: {}, briefLine: undefined, results: null, hits: null, filter: "running", overseer: false, touch: false, afterNeeds: false, arranged })
    .find(e => e.type === "header") as { count: number } | undefined;
  assert.equal(header?.count, 4, "the filtered list's header says the chip's number");
  assert.ok(!rows.some(s => s.workspaceId === "w-idle"), "an idle Needs-you workspace isn't working");
});
