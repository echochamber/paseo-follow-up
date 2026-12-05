import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { answerLine, questionSettled } from "../shared/your-questions";
import { momentView, type MomentCard } from "../shared/moments";
import { needLook, needsCount, needsEntries, sectionSummary } from "../shared/view-r";
import type { ContextRequest } from "../shared/catch-up";

/**
 * Where the answer to the developer's own question is (invariant 259, an-answer-is-never-hidden): the chat card says
 * the answer's first line and opens it whole in place; the workspace view lists an unread answer in Needs you with
 * its first line, and opening it settles it behind one Your questions row. One settled rule for every list.
 */

const ask = (x: Partial<ContextRequest>): ContextRequest => ({
  id: "ctx-0a1b2c3d", workspaceId: "wks_acme", agentId: null, cardKey: null, card: "", ask: "Why does the retry wait a fixed gap?", via: "chat", parentId: null,
  askedOf: "agt_main", state: "answered", answer: "Because the queue already spreads load.\n\nA jittered gap adds nothing here.", error: null,
  askedAt: "2026-12-05T09:00:00Z", settledAt: "2026-12-05T09:02:00Z", deliveredAt: "2026-12-05T09:00:00Z", by: "developer", readAt: null, done: null, task: null, ...x,
} as ContextRequest);

test("one settled rule: asking or an unopened answer waits for you; read, done or withdrawn is settled", () => {
  assert.equal(questionSettled(ask({ state: "asking", answer: null, settledAt: null })), false, "still asking");
  assert.equal(questionSettled(ask({})), false, "answered, not opened");
  assert.equal(questionSettled(ask({ state: "chat", answer: null })), false, "answered in its chat, not opened");
  assert.equal(questionSettled(ask({ state: "failed", answer: null })), false, "couldn't ask: something to read");
  assert.equal(questionSettled(ask({ readAt: "2026-12-05T09:05:00Z" })), true, "opened");
  assert.equal(questionSettled(ask({ state: "withdrawn", readAt: "2026-12-05T09:01:00Z" })), true);
});

test("an answer's line is its first words, without Markdown marks", () => {
  assert.equal(answerLine("Because the queue already spreads load.\n\nMore."), "Because the queue already spreads load.");
  assert.equal(answerLine("\n\n## Short answer\nYes."), "Short answer");
  assert.equal(answerLine("- **Yes**, use `retryAfter`."), "Yes, use retryAfter.");
  assert.equal(answerLine("x".repeat(400)).length, 160);
});

test("the chat card: the answer's first line under the question, a tap opens it whole in place, in both views", () => {
  const card = { kind: "chat-question", requestId: "ctx-0a1b2c3d", question: "Why does the retry wait a fixed gap?" } as MomentCard;
  for (const newView of [false, true]) {
    const v = momentView(card, { request: ask({}), newView });
    assert.equal(v.answer, "Because the queue already spreads load.");
    assert.equal(v.opens, "answer");
    assert.equal(v.word, "Answered");
  }
  const none = momentView(card, { request: ask({ state: "chat", answer: null }), newView: true });
  assert.equal(none.opens, null, "nothing kept to open: the meta says where it is");
  assert.match(none.meta, /answered below in this chat/);
});

test("the workspace view: an unread answer is a Needs-you row, last, newest first; read and asking ones aren't", () => {
  const answers = [
    ask({ id: "ctx-old00001", ask: "Older question?", readAt: null }),
    ask({ id: "ctx-read0001", ask: "Read question?", readAt: "2026-12-05T09:03:00Z" }),
    ask({ id: "ctx-asking01", ask: "Still asking?", state: "asking", answer: null, settledAt: null }),
    ask({ id: "ctx-new00001", ask: "Newer question?" }),
    ask({ id: "ctx-other001", workspaceId: "wks_other", ask: "Other workspace?" }),
  ].filter(r => r.workspaceId === "wks_acme");
  const entries = needsEntries([], { permissions: 1, brief: null, answers });
  assert.deepEqual(entries.map(e => e.kind === "answer" ? e.id : e.kind), ["permissions", "ctx-new00001", "ctx-old00001"]);
  assert.equal(needsCount([], { permissions: 1, brief: null, answers }), 3, "one count: the header, the section and the overview count the rows");
  const look = needLook(entries[1]!);
  assert.deepEqual([look.icon, look.word, look.tone], ["MessageSquareReply", "Answer", "warning"], "Home's answer row look");
  const sum = sectionSummary("needs", { prs: [], mainAgentId: "agt_main" }, 0, { rows: [], needs: [], cards: [], links: 0, permissions: 0, brief: null, answers });
  assert.deepEqual([sum.count, sum.state], [2, "an answer to read"]);
  assert.equal(needsCount([], { permissions: 0, brief: null, answers: answers.map(r => ({ ...r, readAt: "2026-12-05T10:00:00Z" })) }), 0, "opened: settled, no row");
});

test("the client: the card toggles the answer and reads it; the reader reads it on open; links stay outside the tap target", async () => {
  const src = (f: string) => readFile(new URL(`../client/${f}`, import.meta.url), "utf8");
  const moments = await src("moments.tsx");
  assert.match(moments, /view\.opens === "answer" \? toggle/);
  assert.match(moments, /action: "seen"/, "opening the answer on the card reads it");
  assert.match(moments, /expanded=\{view\.opens === "answer" \? expanded : undefined\}/);
  const card = await src("timeline-card.tsx");
  assert.match(card, /aria-expanded/, "a toggle says whether it is open");
  assert.match(card, /<\/Pressable>\s*<View[^>]*>\{after\}<\/View>/, "the opened answer sits under the tap target, so its links stay links");
  const view = await src("view-r.tsx");
  assert.match(view, /function AnswerReader[\s\S]*?action: "seen"/, "opening the row reads it");
  assert.match(view, /key: "questions", section: "needs"/, "settled questions fold behind one row");
  assert.match(view, /r\.open\.kind !== "questions"\)/, "that row is not an ask: no auto-select, no count");
  const panel = await src("panel.tsx");
  assert.match(panel, /needsCount\(needsYou\(w, now\), \{[^}]*answers: asked \}\)/, "the header's N need you counts the answers too");
});
