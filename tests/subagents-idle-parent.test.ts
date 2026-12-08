import { testStore, tempDir } from "./support/store-temp-dir";
import test from "node:test";
import assert from "node:assert/strict";
import { Inbox, type AgentInfo, type Directory } from "../server/inbox";
import type { Sources } from "../server/inbox-classifier";
import { subagentsOf } from "../shared/inbox";
import { inboxListRpc } from "../shared/contracts";
import { sectionSummary } from "../shared/view-r";
import { workspace } from "./fixtures";

// a-subagent-count-is-the-tree-s (invariant 314). 2026-12-08, on 2.7.2: the new view's Agents tab showed "Main agent"
// with "19 subagents" under it while the main agent ran; once it went idle the "N subagents" row vanished (no "Show all"
// either) though its subagents still ran, and came back on its next turn. The count rode on the main agent's inbox row,
// and follow.inbox-list has a row only for an agent that is flagged, running or signed off today.

const T0 = "2026-11-02T09:00:00.000Z";
const agent = (id: string, parent: string | null, patch: Partial<AgentInfo> = {}): AgentInfo => ({ id, workspaceId: "w1", parentAgentId: parent, title: id, status: "idle", archivedAt: null,
  updatedAt: T0, lastUserMessageAt: null, requiresAttention: false, attentionReason: null, ...patch });

/** A main agent with seven subagents: two running, two idle, two closed, one running under a closed one. */
const team = (mainStatus: string) => [agent("main", null, { status: mainStatus }), agent("fern", "main", { status: "running" }), agent("pike", "main", { status: "running" }),
  agent("wren", "main"), agent("moss", "main"), agent("kelp", "main", { status: "closed" }), agent("reed", "main", { status: "closed" }), agent("nook", "kelp", { status: "running" })];

async function listOf(t: test.TestContext, agents: AgentInfo[], enable_inbox = true) {
  const dir = await tempDir(t, "follow-subagents-idle-");
  const directory: Directory = { async agents() { return agents; }, async workspaces() { return [{ id: "w1", name: "Acme export" }]; },
    async agent(id) { return agents.find(a => a.id === id) ?? null; }, async tail() { return []; }, async clearAttention() {} };
  const none: Sources = { ledger: async () => [], defer: async () => false, session: async () => false, schedule: async () => false };
  const inbox = testStore(Inbox, dir, { enabled: async () => ({ enable_inbox, enable_inbox_pr_closed: true }), directory, sources: none, guard: async () => null, now: () => Date.parse(T0) });
  await inbox.refreshDirectory();
  return inbox.list();
}

test("314 an idle main agent keeps its subagent count: the list carries it whatever the parent's run state", async t => {
  const busy = await listOf(t, team("running"));
  const idle = await listOf(t, team("idle"));
  assert.ok(busy.rows.some(r => r.agentId === "main"), "a running main agent has an inbox row");
  assert.ok(!idle.rows.some(r => r.agentId === "main"), "an idle, unflagged main agent has none (the bug's trigger)");
  const want = { live: 5, all: 7 };
  assert.deepEqual(subagentsOf(busy.subagents, "main"), want);
  assert.deepEqual(subagentsOf(idle.subagents, "main"), want, "the count doesn't depend on the parent's run state");
  assert.deepEqual(subagentsOf(idle.subagents, "kelp"), { live: 1, all: 1 }, "a closed subagent's live child counts under it too");
  assert.deepEqual(subagentsOf(idle.subagents, "wren"), { live: 0, all: 0 }, "an agent with no subagents is absent");
  assert.ok(inboxListRpc.output.safeParse({ ...idle, error: null }).success, "the counts go over the wire");
  // The Needs-you inbox off: still counted (the workspace view doesn't need the inbox).
  assert.deepEqual(subagentsOf((await listOf(t, team("idle"), false)).subagents, "main"), want);
});

test("314 the Agents section reads the list's counts, not an inbox row", async t => {
  const idle = await listOf(t, team("idle"));
  const w = workspace({ mainAgentId: "main" });
  const ctx = { rows: idle.rows, subagents: idle.subagents, needs: [], cards: [], permissions: 0, brief: null };
  assert.equal(sectionSummary("agents", w, 0, ctx).state, "idle · 5 subagents");
  // Every closed: nothing unsettled, so no count on the header (the tab's row offers "Show all").
  const closed = { main: { live: 0, all: 3 } };
  assert.equal(sectionSummary("agents", w, 0, { ...ctx, subagents: closed }).state, "idle");
  assert.deepEqual(subagentsOf(closed, "main"), { live: 0, all: 3 });
});
