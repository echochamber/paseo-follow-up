// Invariant 300, one-eligibility-for-needs-you (#570). An open question could drop out of Needs you while an agent
// ran: another root agent's Later or Working row covered the workspace without carrying its questions. A question put
// off by one Later could still be dealt through another row's brief. And a brief that linked a removed question and an
// id the workspace never stored stayed open for ever, so a screen whose bounded history no longer held the removed
// question dealt its old options again, and the worker sent the pick. One rule (`eligibleNeeds`) now decides what a
// workspace asks on Home, the sidebar and both Catch up decks, and the worker checks a pick against its own store.
import { testStore, rm } from "./support/store-temp-dir";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attachSent, quiesce } from "./support/queue";
import { buildHome } from "../shared/home";
import { deckCards, needsSource } from "../shared/catch-up";
import { eligibleNeeds, needKey, needsYou } from "../shared/attention";
import { briefQuestionsEvent, briefStep, type Brief, type BriefContent } from "../shared/brief";
import { boundHistory } from "../shared/history";
import { Inbox, type AgentInfo, type Directory } from "../server/inbox";
import type { InboxRow } from "../shared/inbox";
import type { Question } from "../shared/questions";
import type { Workspace } from "../shared/model";
import { workspace } from "./fixtures";

const NOW = Date.parse("2026-11-09T09:50:00.000Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const row = (agentId: string, patch: Partial<InboxRow> = {}): InboxRow => ({ agentId, workspaceId: "w-acme", title: agentId === "main" ? "Main" : "Helper", workspaceTitle: "acme-billing",
  multiRoot: true, status: "idle", delegatedFrom: null, resumesAt: null, lastActivityAt: at(5), needs: null, snooze: null, signedOffAt: null, undoable: false, seq: 1, muteTurn: false,
  enable_finish_flags: true, brief: null, ...patch });
const flag = (minutesAgo: number) => ({ needs: { reasons: [{ reason: "review" as const, at: at(minutesAgo), detail: "Check the rollout plan", dedupeKey: "review" }], since: at(minutesAgo) } });
const later = (setMinutesAgo: number) => ({ snooze: { until: new Date(NOW + 3_600_000).toISOString(), at: at(setMinutesAgo) } });
const linking = (ids: string[]) => ({ brief: { state: "open" as const, kind: "decision" as const, source: "agent" as const, ask: "Pick a rollout", questionIds: ids, at: at(30) } });
const q = (id: string, askedMinutesAgo: number, patch: Partial<Question> = {}): Question => ({ id, title: `Rollout ${id}`, question: `Which rollout for ${id}?`,
  options: [{ letter: "A", label: "Canary", consequence: null }, { letter: "B", label: "All at once", consequence: null }], recommend: null, big: null, background: null, links: [],
  prKey: null, taskId: null, taskRevision: null, askedBy: "main", askedAt: at(askedMinutesAgo), mode: "decide", answer: null, closed: null, ...patch } as Question);
const ws = (questions: Question[], patch: Partial<Workspace> = {}) => workspace({ id: "w-acme", title: "acme-billing", mainAgentId: "main", prs: [], questions, ...patch });

/** Home's Needs-you rows and the deck, as the client and the worker's catch_up_deck build them. */
function surfaces(rows: InboxRow[], w: Workspace) {
  const model = buildHome({ now: NOW, rows, tracked: [w], paseo: [] });
  const needs = model.groups.find(g => g.id === "needs")?.items ?? [];
  const deck = deckCards({ model, ...needsSource(rows, () => w, NOW) });
  return { needs: needs.map(s => s.key), all: model.groups.flatMap(g => g.items.map(s => `${g.id}:${s.key}`)), deck: deck.map(c => c.key) };
}

test("case 1: an open question stays in Needs you whatever the workspace's other agents are doing", () => {
  const w = ws([q("Q1", 2)]);
  // A contributor's Later used to cover the workspace; with the main agent working the list showed only "Working".
  for (const main of ["running", "idle"]) {
    const s = surfaces([row("main", { status: main }), row("helper", { ...flag(9), ...later(8) })], w);
    assert.deepEqual(s.needs, ["ws:w-acme"], `main ${main}: the workspace's own row carries Q1`);
    assert.deepEqual(s.deck, ["ws:w-acme|Q1"]);
  }
  // A contributor's own ask keeps its row, and the workspace's question has its own; the helper's row never deals Q1.
  const ask = surfaces([row("main", { status: "running" }), row("helper", { status: "running", ...flag(3) })], w);
  assert.deepEqual(ask.needs.sort(), ["agent:helper", "ws:w-acme"]);
  assert.deepEqual(ask.deck.sort(), ["agent:helper|finished", "ws:w-acme|Q1"], "one card per ask: Q1 once, never under the helper's row");
});

test("a question another root agent's live brief links is one row and one card: that agent's", () => {
  // Review of #575: the helper (not in Later) asked Q1 through needs_you. Home drew agent:helper and ws:w-acme for it.
  const asks = { ...flag(3), ...linking(["Q1"]) };
  for (const main of ["running", "idle"]) {
    const once = surfaces([row("main", { status: main }), row("helper", asks)], ws([q("Q1", 3, { askedBy: "helper" })]));
    assert.deepEqual(once.needs, ["agent:helper"], `main ${main}: the helper's row carries Q1, the workspace adds no second row`);
    assert.deepEqual(once.deck, ["agent:helper|Q1"], "one card, dealt on the row that shows it");
  }
  // The workspace's other asks keep its own row; Q1 stays on the helper's.
  const more = surfaces([row("main"), row("helper", asks)], ws([q("Q1", 3, { askedBy: "helper" }), q("Q2", 2)]));
  assert.deepEqual(more.needs.sort(), ["agent:helper", "ws:w-acme"]);
  assert.deepEqual(more.deck.sort(), ["agent:helper|Q1", "ws:w-acme|Q2"]);
  // The main agent's brief linking it too: the main agent's row carries it, once.
  const both = surfaces([row("main", asks), row("helper", asks)], ws([q("Q1", 3)]));
  assert.deepEqual(both.deck.sort(), ["agent:helper|finished", "agent:main|Q1"]);
  // A helper in Later carries nothing (case 2 covers what it puts off).
  const parked = surfaces([row("main"), row("helper", { ...asks, ...later(1) })], ws([q("Q1", 3), q("Q2", 2)]));
  assert.deepEqual(parked.deck, ["ws:w-acme|Q2"]);
});

test("case 1: a question asked after the main agent's Later shows; one it put off waits with it", () => {
  const asked = surfaces([row("main", { status: "running", ...flag(9), ...later(8) })], ws([q("Q1", 2)]));
  assert.deepEqual(asked.needs, ["ws:w-acme"], "a new ask is news");
  assert.deepEqual(asked.deck, ["ws:w-acme|Q1"]);
  const parked = surfaces([row("main", { ...flag(9), ...later(8) })], ws([q("Q1", 20)]));
  assert.deepEqual(parked.needs, [], "Later stays respected");
  assert.deepEqual(parked.all, ["later:agent:main"]);
  assert.deepEqual(parked.deck, []);
});

test("case 2: a question one Later put off is never dealt through another row or a linked brief", () => {
  // The main agent's Later put off Q1 (its brief links it); Q2 arrives after. Only Q2 is an ask.
  const both = ws([q("Q1", 20), q("Q2", 2)]);
  for (const rows of [[row("main", { ...flag(9), ...later(8), ...linking(["Q1"]) })], [row("main"), row("helper", { ...flag(9), ...later(8), ...linking(["Q1"]) })]]) {
    const s = surfaces(rows, both);
    assert.deepEqual(s.needs, ["ws:w-acme"]);
    assert.deepEqual(s.deck, ["ws:w-acme|Q2"], "Q1 stays put off; showing Q2 doesn't bring it back");
    assert.deepEqual(eligibleNeeds(both, rows, NOW).map(i => i.key), ["question:Q2"]);
  }
  // The workspace's own Later put off Q1; a new agent flag whose brief links Q1, on the main agent's row or a
  // contributor's, keeps its row but deals neither Q1 nor the brief's copy of Q1's options.
  const w1 = ws([q("Q1", 20)]);
  const parked = { ...w1, snooze: { until: new Date(NOW + 3_600_000).toISOString(), at: at(8), keys: needsYou(w1, NOW).map(needKey) } } as Workspace;
  for (const rows of [[row("main", { ...flag(5), ...linking(["Q1"]) })], [row("main"), row("helper", { ...flag(5), ...linking(["Q1"]) })]]) {
    const s = surfaces(rows, parked);
    const who = rows.at(-1)!.agentId;
    assert.deepEqual(s.deck, [`agent:${who}|finished`], `${who}: no Q1 card and no brief card`);
  }
});

const content: BriefContent = { source: "agent", kind: "decision", ask: "Pick the rollouts", slim: false, flagged: true, sourceLine: null, context: null, mono: null, facts: [], links: [], moves: [], also: null,
  decisions: [
    { id: "Q1", question: "Which rollout for billing?", options: [{ letter: "A", label: "Canary", consequence: null }, { letter: "B", label: "All at once", consequence: null }], recommend: null, chosen: null },
    { id: "Q99", question: "Which rollout for search?", options: [{ letter: "A", label: "Canary", consequence: null }, { letter: "B", label: "All at once", consequence: null }], recommend: null, chosen: null },
  ] } as unknown as BriefContent;
const brief = (): Brief => ({ ...briefStep(null, { type: "create", id: "brief:t1", turnId: "t1", content, flagged: true, seq: 1, questionIds: ["Q1", "Q99"], workspaceId: "w-acme" }, at(40)).brief! });
const removed = (minutesAgo: number) => ({ closed: { at: at(minutesAgo), reason: "Removed by the developer", by: "developer", dismissed: true } });

test("case 3: a brief resolves on the worker once no stored question it links is open, whatever the screen's history holds", () => {
  const b = brief();
  // Q1 removed; Q99 was never stored. Before: null (Q99 unknown), so the brief stayed open for ever.
  const event = briefQuestionsEvent(b, [q("Q1", 60, removed(45))]);
  assert.deepEqual(event, { type: "questions", answers: { Q1: null }, dismissed: true });
  assert.equal(briefStep(b, event!, at(1)).brief!.state, "superseded");
  assert.equal(briefQuestionsEvent(b, [q("Q1", 60)]), null, "an open linked question holds it");
  assert.equal(briefQuestionsEvent(b, []), null, "none stored: an ordinary brief, still asking");
  // Why the worker must decide: 30 newer settled questions cut Q1 from the screen's copy of the workspace.
  const newer = Array.from({ length: 30 }, (_, i) => q(`Q${i + 2}`, 40 - i, { closed: { at: at(39 - i), reason: "Withdrawn", by: "main" } }));
  assert.equal(boundHistory(ws([q("Q1", 60, removed(45)), ...newer])).questions.some(x => x.id === "Q1"), false);
});

test("case 3: a pick on a question the worker knows was answered or removed is refused, and nothing is sent", async () => {
  const dir = await mkdtemp(join(tmpdir(), "follow-570-"));
  let inbox: Inbox | null = null;
  try {
    const agent: AgentInfo = { id: "main", workspaceId: "w-acme", parentAgentId: null, title: "Main", status: "idle", archivedAt: null, updatedAt: null, lastUserMessageAt: null, requiresAttention: false, attentionReason: null };
    const directory = { agents: async () => [agent], workspaces: async () => [{ id: "w-acme", name: "acme-billing" }], agent: async () => agent, tail: async () => [], clearAttention: async () => {} } as unknown as Directory;
    const stored = new Map<string, "answered" | "removed" | "closed">([["Q1", "removed"]]);
    inbox = testStore(Inbox, dir, { enabled: async () => ({ enable_inbox: true, enable_inbox_pr_closed: true }), directory, sources: { ledger: async () => [], defer: async () => false, session: async () => false, schedule: async () => false } as never,
      guard: async () => null, graceMs: 5, now: () => NOW,
      briefs: { sink: async () => {}, call: async () => null, pr: async () => null, settledQuestions: async (_w: string, ids: string[]) => new Map([...stored].filter(([id]) => ids.includes(id))) } } as never);
    await inbox.store.mutate(s => { s.entries.main = { ...(s.entries.main ?? {}), agentId: "main", brief: brief() } as never; });
    const sent = await attachSent(inbox, dir);
    await assert.rejects(inbox.briefAction("main", { briefId: "brief:t1", decisionId: "Q1", choice: "A" }), /Q1 was already removed, so nothing was sent/);
    await assert.rejects(inbox.briefAction("main", { briefId: "brief:t1", choices: [{ decisionId: "Q99", choice: "A" }, { decisionId: "Q1", choice: "B" }] }), /Q1 was already removed/);
    await inbox.idle();
    assert.equal(sent.length, 0);
    assert.equal((await inbox.store.snapshot()).entries.main?.brief?.state, "open", "the refused pick changed nothing");
    // A decision with no stored question is still the brief's own to answer.
    await inbox.briefAction("main", { briefId: "brief:t1", decisionId: "Q99", choice: "A" });
    await inbox.idle();
    assert.equal(sent.length, 1);
  } finally { if (inbox) await quiesce(inbox); await rm(dir, { recursive: true, force: true }); }
});
