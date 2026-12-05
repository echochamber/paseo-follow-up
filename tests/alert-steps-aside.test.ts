import { testStore, tempDir } from "./support/store-temp-dir";
import test from "node:test";
import assert from "node:assert/strict";
import { besideAlert } from "../shared/inbox";
import type { Sources } from "../server/inbox-classifier";
import { Inbox, type AgentInfo, type Directory, type GuardPause } from "../server/inbox";

// another-plugin-s-ask-is-one-needs-you-row (invariant 262), 2026-12-05 adopters render: Follow-up read Session Guard's
// hold itself ("Paused · Hit the usage limit. Pick an account") beside the guard's own alert for the same hold. While
// a live alert names the agent, Follow-up's own paused inference steps aside; it applies again once the alert is gone.
// Every id and string here is invented.

const T0 = "2026-11-08T10:00:00.000Z";

async function setup(t: { after(fn: () => unknown): void }) {
  const dir = await tempDir(t, "alert-aside-");
  const info = (id: string, workspaceId: string): AgentInfo => ({ id, workspaceId, parentAgentId: null, title: `Agent ${id}`, status: "idle", archivedAt: null, updatedAt: T0, lastUserMessageAt: null, requiresAttention: false, attentionReason: null });
  const agents = [info("a1", "w1"), info("a2", "w2")];
  const directory: Directory = {
    async agents() { return agents; },
    async workspaces() { return [{ id: "w1", name: "acme-billing" }, { id: "w2", name: "acme-docs" }]; },
    async agent(id) { return agents.find(a => a.id === id) ?? null; },
    async tail() { return []; },
    async clearAttention() {},
  };
  const none: Sources = { ledger: async () => [], defer: async () => false, session: async () => false, schedule: async () => false };
  const pauses: GuardPause[] = [{ id: "p1", agentId: "a1", phase: "attention" }, { id: "p2", agentId: "a2", phase: "attention" }];
  const alerted = new Set<string>();
  const inbox = testStore(Inbox, dir, {
    enabled: async () => ({ enable_inbox: true, enable_inbox_pr_closed: true }), directory, sources: none, guard: async () => pauses, graceMs: 5, now: () => Date.parse(T0) + 60_000,
    briefs: { async sink() {}, async call() { return null; }, async pr() { return null; } },
    alerted: async () => alerted,
  });
  await inbox.store.mutate(s => { s.importedAt = T0; s.lastSeen = T0; s.primedAt = T0; s.notifiedAt = T0; });
  await inbox.observeGuard();
  await (inbox as unknown as { refreshDirectory(): Promise<void> }).refreshDirectory();
  const row = async (id: string) => (await inbox.list()).rows.find(r => r.agentId === id) ?? null;
  return { inbox, alerted, row };
}

test("an alert naming the agent: one item in the alert's words; the native paused flag and card step aside", async t => {
  const { inbox, alerted, row } = await setup(t);
  // Without an alert, both holds read as Follow-up's own paused item, as today.
  for (const id of ["a1", "a2"]) {
    const r = await row(id);
    assert.ok(r?.needs?.reasons.some(x => x.reason === "paused"), `${id} flags paused`);
    assert.equal(r?.brief?.kind, "paused");
  }
  alerted.add("a1");
  const one = await row("a1");
  assert.equal(one?.needs?.reasons.some(x => x.reason === "paused") ?? false, false, "the alert is the only item for a1");
  assert.equal(one?.brief ?? null, null, "no paused card beside the alert");
  assert.equal(await inbox.brief("a1"), null, "the chat card's live read steps aside too");
  // A different agent keeps its own paused item.
  const other = await row("a2");
  assert.ok(other?.needs?.reasons.some(x => x.reason === "paused"));
  assert.equal(other?.brief?.kind, "paused");
  assert.equal((await inbox.brief("a2"))?.kind, "paused");
  // The alert clears: the native read applies again; nothing was erased.
  alerted.delete("a1");
  assert.ok((await row("a1"))?.needs?.reasons.some(x => x.reason === "paused"));
  assert.equal((await inbox.brief("a1"))?.kind, "paused");
});

test("besideAlert drops only the paused inference: another reason and a non-paused card stay", () => {
  const needs = { reasons: [{ reason: "paused" as const, at: T0, detail: "Paused", dedupeKey: "paused:p1" }, { reason: "error" as const, at: T0, detail: "Turn failed", dedupeKey: "error:t1" }], since: T0 };
  const kept = besideAlert({ needs, brief: { kind: "error", state: "open" } });
  assert.deepEqual(kept.needs?.reasons.map(r => r.reason), ["error"]);
  assert.equal(kept.brief?.kind, "error");
  assert.equal(besideAlert({ needs: null, brief: { kind: "paused", state: "open" } }).brief, null);
  assert.equal(besideAlert({ needs: null, brief: { kind: "paused", state: "answered" } }).brief?.state, "answered", "a closed card is history, not an ask");
});
