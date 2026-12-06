import { tempDir, testStore } from "./support/store-temp-dir";
import test from "node:test";
import assert from "node:assert/strict";
import { sectionOf } from "../shared/inbox";
import type { Sources } from "../server/inbox-classifier";
import { Inbox, type AgentInfo, type Directory } from "../server/inbox";
import { DaemonDirectory } from "../server/directory";
import { daemonDirectory } from "../server/inbox-directory";
import { runningFinishViolations } from "../shared/status-invariants";

/**
 * Invariant 276 (status-never-waits-on-a-cache-ttl). 2026-12-05 (#506's running-needs render): another agent's note,
 * sent with sourceAgentId, starts a turn. follow.inbox-list had copied the agent list before the note was sent and
 * kept the copy for LIST_FRESH_MS, so the turn starting inside that window never reached the list: the busy main
 * agent read idle and "finished" after agent.turn_started had already patched the shared directory to running.
 */

const T0 = "2026-11-08T10:00:00.000Z";
const NOTE = 'The ledger entry is in.\n\n<paseo-message kind="agent-message" message-id="n1" source-agent-id="h1" source-agent-title="Refund emails" length="23"/>';

async function inboxWithLiveStatus(t: { after(fn: () => unknown): void }) {
  const dir = await tempDir(t, "status-ttl-");
  // `listed` is the agent list as last fetched; `live` is the directory row lifecycle events patch.
  const s = { listed: "idle", live: "idle" };
  const info = (status: string): AgentInfo => ({ id: "a1", workspaceId: "w1", parentAgentId: null, title: "Main", status, archivedAt: null, updatedAt: T0, lastUserMessageAt: T0, requiresAttention: false, attentionReason: null, attentionTimestamp: null, createdAt: T0, pendingPermissionIds: [] } as AgentInfo);
  const sub: AgentInfo = { ...info("idle"), id: "s1", parentAgentId: "a1", title: "Helper" };
  const directory: Directory = {
    async agents() { return [info(s.listed), sub]; },
    async workspaces() { return [{ id: "w1", name: "Line-item refunds" }]; },
    async agent(id) { return id === "a1" ? info(s.live) : id === "s1" ? sub : null; },
    status: id => (id === "a1" ? s.live : id === "s1" ? "running" : null),
    async tail() { return [{ type: "user_message", text: NOTE }]; },
    async clearAttention() {},
  };
  const none: Sources = { ledger: async () => [], defer: async () => false, session: async () => false, schedule: async () => false };
  // A hand-moved clock that never waits out LIST_FRESH_MS (3 s): the note's turn starts 1 s after the last one ended.
  const clock = { at: Date.parse(T0) + 60_000 };
  const inbox = testStore(Inbox, dir, { enabled: async () => ({ enable_inbox: true, enable_inbox_pr_closed: true }), directory, sources: none, guard: async () => null, graceMs: 5, now: () => clock.at });
  await inbox.store.mutate(st => { st.importedAt = T0; st.lastSeen = T0; st.primedAt = T0; st.notifiedAt = T0; });
  return { inbox, s, clock };
}

test("status-never-waits-on-a-cache-ttl: a busy main agent reads busy in inbox_list after another agent's note, inside the list's copy window", async t => {
  const { inbox, s, clock } = await inboxWithLiveStatus(t);
  await inbox.turnEnded({ id: "a1", workspaceId: "w1" }, { kind: "completed" }, "t1");
  const listed = await inbox.list(); const before = listed.rows.find(r => r.agentId === "a1")!;
  assert.ok(before, JSON.stringify({ rows: listed.rows.map(r => [r.agentId, r.status]), unsorted: listed.unsorted?.map(r => r.agentId) }));
  assert.equal(before.status, "idle");
  assert.equal(sectionOf(before, Date.parse(T0) + 60_000), "needs", "the finished turn flags");

  // The note's turn starts: Paseo raises agent.turn_started and the directory row reads running. The list's copy of
  // the agent list is still the idle one, and the clock hasn't moved past its freshness window.
  // The turn starts after the finish it outlives (a pinned clock gave both one instant, and a same-instant finish
  // isn't outlived); the note is another agent's, so only the newer turn retires the finish (a-running-agent-is-not-finished).
  clock.at += 1000;
  s.live = "running";
  await inbox.turnStarted({ id: "a1", workspaceId: "w1" }, "t2");
  const row = (await inbox.list()).rows.find(r => r.agentId === "a1")!;
  assert.ok(row, "the working agent keeps its row (2026-12-05: it dropped out, read idle from the copy)");
  assert.equal(row.status, "running", "inbox_list (and the panel, Home and the pill, which draw its rows) reads the live status");
  assert.equal(row.needs, null, "a running agent is not 'Finished'");
  assert.equal(sectionOf(row, clock.at), "running");
  assert.deepEqual(runningFinishViolations([row]), []);

  // The agent tree under it reads the same live status.
  const tree = await inbox.tree("a1", true);
  assert.equal(tree.nodes.find(n => n.agentId === "s1")?.status, "running", "the tree's nodes read the live status too");

  // And back: the turn ends, the list says idle at once.
  s.live = "idle"; s.listed = "running";
  const ended = (await inbox.list()).rows.find(r => r.agentId === "a1");
  assert.equal(ended?.status ?? "idle", "idle", "an ended turn never reads running from the copy");
});

test("status-never-waits-on-a-cache-ttl: the worker's directory answers the live status a turn_started patched, with no daemon request", async () => {
  let fetches = 0;
  const agent = { id: "a1", workspaceId: "w1", provider: "claude", cwd: "/home/user/app", status: "idle", labels: {}, archivedAt: null, pendingPermissions: [] };
  const client = {
    fetchAgents: async () => { fetches++; return { entries: [{ agent: { ...agent } }], pageInfo: { hasMore: false, nextCursor: null } }; },
    fetchWorkspaces: async () => ({ entries: [{ id: "w1", name: "Line-item refunds" }], pageInfo: { hasMore: false, nextCursor: null } }),
    listProjects: async () => ({ projects: [] }),
  };
  const shared = new DaemonDirectory((async (work: (c: typeof client) => Promise<unknown>) => work(client)) as never, () => Date.parse(T0));
  const dir = daemonDirectory(shared);
  await shared.read();
  assert.equal(dir.status?.("a1"), "idle");
  shared.turnStarted({ id: "a1", workspaceId: "w1" } as never, "t2");
  assert.equal(dir.status?.("a1"), "running", "the patched row is the answer");
  shared.turnEnded({ id: "a1", workspaceId: "w1" } as never, { kind: "completed" });
  assert.equal(dir.status?.("a1"), "idle");
  assert.equal(dir.status?.("nobody"), null, "an agent the directory doesn't hold has no live status");
  assert.equal(fetches, 1, "reading the status sends nothing to Paseo");
});
