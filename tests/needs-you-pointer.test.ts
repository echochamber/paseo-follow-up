// Invariant 302, a-pointer-ask-is-its-question. An agent ended its turn with needs_you kind "review" and the ask
// "Waiting on your answer to Q30" instead of questions=["Q30"]. Needs you showed a card that only pointed at the
// question, with a PR's chips and Open PR, while Q30 itself sat elsewhere in the list. The server now records such an
// ask as the questions it names, so every surface shows the question once, in the brief's place.
import test from "node:test";
import assert from "node:assert/strict";
import { buildHome, homeCounts } from "../shared/home";
import { deckCards, needsSource } from "../shared/catch-up";
import { needsYou } from "../shared/attention";
import { briefCardAsk, briefQuestionsEvent, type Brief } from "../shared/brief";
import { foldedAsk, needsYouBlock } from "../shared/needs-block";
import { pointedQuestions, type Question } from "../shared/questions";
import { needsYouQuestions } from "../server/questions";
import { INVARIANTS } from "../shared/status-invariants";
import type { InboxRow } from "../shared/inbox";
import type { Workspace } from "../shared/model";
import { workspace } from "./fixtures";

const NOW = Date.parse("2026-11-09T09:50:00.000Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const q = (id: string, askedMinutesAgo: number, patch: Partial<Question> = {}): Question => ({ id, title: `Billing export format ${id}`, question: `Which format should the billing export use (${id})?`,
  options: [{ letter: "A", label: "CSV", consequence: null }, { letter: "B", label: "Parquet", consequence: null }], recommend: null, big: null, background: null, links: [],
  prKey: null, taskId: null, taskRevision: null, askedBy: "main", askedAt: at(askedMinutesAgo), mode: "decide", answer: null, closed: null, ...patch } as Question);
const ws = (questions: Question[]) => workspace({ id: "w-acme", title: "acme-ledger", mainAgentId: "main", prs: [], questions });
const answered = { answer: { choice: "A", at: at(1), by: "developer" } } as unknown as Partial<Question>;
const withdrawn = { closed: { at: at(1), reason: "No longer needed.", by: "main" } } as unknown as Partial<Question>;

/** What the worker records for a needs_you call (index.server.ts needsYouRpc): the linked questions, the folded ask and kind. */
function record(w: Workspace, call: { kind: "decision" | "action" | "review" | "done"; ask: string }) {
  const r = needsYouQuestions(structuredClone(w), "main", call, "work-around", NOW, null);
  return { kind: r.pointed.length ? "decision" as const : call.kind, ask: foldedAsk(call.ask, r.questionIds, w.questions), questionIds: r.questionIds };
}
const row = (brief: ReturnType<typeof record>): InboxRow => ({ agentId: "main", workspaceId: "w-acme", title: "Main", workspaceTitle: "acme-ledger", multiRoot: false, status: "idle",
  delegatedFrom: null, resumesAt: null, lastActivityAt: at(2), needs: { reasons: [{ reason: "review" as const, at: at(2), detail: brief.ask, dedupeKey: "review" }], since: at(2) },
  snooze: null, signedOffAt: null, undoable: false, seq: 1, muteTurn: false, enable_finish_flags: true,
  brief: { state: "open" as const, kind: brief.kind, source: "agent" as const, ask: brief.ask, questionIds: brief.questionIds, at: at(2) } } as InboxRow);

/** Every surface's view of one workspace: Home's Needs you (the sidebar is the same model), its count, the deck, the workspace view and the chat card. */
function surfaces(w: Workspace, brief: ReturnType<typeof record>) {
  const rows = [row(brief)];
  const model = buildHome({ now: NOW, rows, tracked: [w], paseo: [] });
  const needs = model.groups.find(g => g.id === "needs")?.items ?? [];
  const deck = deckCards({ model, ...needsSource(rows, () => w, NOW) });
  const items = needsYou(w, NOW);
  const block = needsYouBlock(items, brief, w.questions);
  return { needs: needs.map(s => s.key), count: homeCounts(model).needs, deck: deck.map(c => c.key), block: block.cards, blockCount: block.count,
    chat: briefCardAsk({ ...brief, state: "open", source: "agent" }, rows[0], items) };
}

test("a pointer ask is the question it points at, on every surface", () => {
  const w = ws([q("Q30", 20)]);
  for (const ask of ["Waiting on your answer to Q30", "Please answer Q30 above", "Q30 is still open: your call", "Decide Q30 (see #12)"]) {
    const brief = record(w, { kind: "review", ask });
    assert.deepEqual(brief.questionIds, ["Q30"], `${ask}: folds into Q30`);
    assert.equal(brief.kind, "decision");
    assert.equal(brief.ask, "Billing export format Q30", "named by the question everywhere (one-ask-one-title)");
    const s = surfaces(w, brief);
    assert.equal(s.needs.length, 1, "one Needs-you row");
    assert.equal(s.count, 1, "the badge counts one ask");
    assert.deepEqual(s.deck, ["agent:main|Q30"], "Catch up deals the question once, in the brief's place");
    assert.deepEqual(s.block, [{ kind: "question", questionId: "Q30", brief: true, expanded: true }], "the workspace view draws the question card, carrying the brief, and no pointer card");
    assert.equal(s.blockCount, 1);
    assert.ok(!/Waiting on your answer/.test(s.chat), "the chat card names the question, not a pointer");
  }
});

test("answering the question settles the folded brief", () => {
  const w = ws([q("Q30", 20)]);
  const brief = record(w, { kind: "review", ask: "Waiting on your answer to Q30" });
  const live = { id: "brief:t1", state: "open", questionIds: brief.questionIds } as Brief;
  assert.equal(briefQuestionsEvent(live, w.questions), null, "open while Q30 is open");
  assert.deepEqual(briefQuestionsEvent(live, [q("Q30", 20, answered)])?.answers, { Q30: { choice: "A", words: null } });
});

test("several pointed questions fold together and keep the agent's ask", () => {
  const w = ws([q("Q4", 30), q("Q7", 10)]);
  const brief = record(w, { kind: "action", ask: "Waiting on your answers to Q4 and Q7" });
  assert.deepEqual(brief.questionIds, ["Q4", "Q7"]);
  assert.equal(brief.ask, "Waiting on your answers to Q4 and Q7", "say-it-once: a brief over several questions keeps its own ask");
  const s = surfaces(w, brief);
  assert.equal(s.count, 1);
  assert.deepEqual(s.block.map(c => c.kind === "question" && c.questionId), ["Q4", "Q7"], "two questions, no pointer card");
});

test("a mixed ask keeps its own card: two asks, two counts", () => {
  const w = ws([q("Q30", 20)]);
  for (const ask of ["Answer Q30, then merge #12", "Waiting on Q30; also rotate the staging key", "Review #12 and answer Q30"]) {
    const brief = record(w, { kind: "review", ask });
    assert.deepEqual(brief.questionIds, [], `${ask}: not folded`);
    assert.equal(brief.kind, "review");
    assert.equal(brief.ask, ask, "worded as the agent wrote it");
    const s = surfaces(w, brief);
    assert.deepEqual(s.block.map(c => c.kind), ["brief", "question"], "the card and the question, each once");
    assert.equal(s.blockCount, 2);
  }
});

test("a question id that isn't open stays plain text and never folds", () => {
  for (const [name, w] of [["answered", ws([q("Q30", 20, answered)])], ["withdrawn", ws([q("Q30", 20, withdrawn)])], ["unknown", ws([q("Q12", 20)])]] as const) {
    const brief = record(w, { kind: "review", ask: "Waiting on your answer to Q30" });
    assert.deepEqual(brief.questionIds, [], `${name}: Q30 isn't open, so nothing folds`);
    assert.equal(brief.ask, "Waiting on your answer to Q30");
    assert.equal(brief.kind, "review");
  }
  // An open one beside a closed one: only the open one folds; the closed id adds nothing to do.
  const mixed = ws([q("Q30", 20), q("Q29", 40, answered)]);
  assert.deepEqual(record(mixed, { kind: "review", ask: "Waiting on Q29 and Q30" }).questionIds, ["Q30"]);
});

test("pointedQuestions: what a pointer ask is", () => {
  const qs = [q("Q30", 20), q("Q31", 10)];
  assert.deepEqual(pointedQuestions({ kind: "review", ask: "Waiting on your answer to Q30" }, qs).map(x => x.id), ["Q30"]);
  assert.deepEqual(pointedQuestions({ kind: "decision", ask: "I'm blocked on Q30 and Q31" }, qs).map(x => x.id), ["Q30", "Q31"]);
  assert.deepEqual(pointedQuestions({ kind: "done", ask: "Waiting on Q30" }, qs), [], "a done brief asks nothing");
  assert.deepEqual(pointedQuestions({ kind: "decision", ask: "Waiting on Q30", decisions: [{}] }, qs), [], "decisions say what they ask");
  assert.deepEqual(pointedQuestions({ kind: "decision", ask: "Waiting on Q30", questions: ["Q30"] }, qs), [], "already linked");
  assert.deepEqual(pointedQuestions({ kind: "review", ask: "Merge #12 once Q30 is answered" }, qs), [], "merge is something to do");
  assert.deepEqual(pointedQuestions({ kind: "review", ask: "Review the rollout plan" }, qs), [], "names no question");
});

test("invariant 302 is registered and holds on the grid", () => {
  const inv = INVARIANTS.find(i => i.id === "a-pointer-ask-is-its-question");
  assert.ok(inv, "INVARIANTS lists a-pointer-ask-is-its-question");
});
