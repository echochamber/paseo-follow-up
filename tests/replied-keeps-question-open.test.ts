/**
 * Invariant 280, a-card-never-says-answered-while-its-question-is-open. 2026-12-06: an agent's end-of-turn card pointed
 * at an open stored question; the developer then wrote the agent about something else, and the chat card collapsed to
 * "Answered · You replied" while the question stayed open in Needs you (its answer null on the server). A message alone
 * never answers a card that links stored questions: the card follows the server's questions (a pick, or the agent's
 * record_answer), and the turn-end check names a question still open after the developer's free text.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { briefReply, briefStep, pickBrief, shouldReopen, shownBrief, type Brief, type NeedsYouCall } from "../shared/brief";
import { turnEndDecision, turnEndMessage } from "../shared/turn-checks.mjs";
import { stillOpenLine } from "../shared/agent-text.mjs";
import { turnEndCheck } from "../server/turn-end";
import { INVARIANTS } from "../shared/status-invariants";
import { workspace } from "./fixtures";

const T0 = "2026-12-01T09:00:00.000Z";
const at = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString();
const one: NeedsYouCall = { ask: "Choose where nightly exports land", kind: "decision",
  decisions: [{ question: "Which bucket gets the nightly exports?", options: [{ label: "The cold archive" }, { label: "The shared reports bucket" }], recommend: 0 }] };
const two: NeedsYouCall = { ask: "Two calls on the importer", kind: "decision",
  decisions: [{ question: "Batch size?", options: [{ label: "200 rows" }, { label: "2000 rows" }] }, { question: "Retry failed rows?", options: [{ label: "Yes, twice" }, { label: "No" }] }] };
const card = (call: NeedsYouCall, questionIds: string[]): Brief =>
  briefStep(null, { type: "create", id: "brief:t4", turnId: "t4", content: pickBrief({ agent: call }), flagged: true, seq: 1, questionIds, workspaceId: "w-acme" }, at(0)).brief!;

test("an unrelated message leaves a card with an open stored question open, chips and all", () => {
  const b = card(one, ["Q31"]);
  const r = briefStep(b, { type: "message", text: "Unrelated: rename the staging banner to Preview" }, at(2));
  assert.equal(r.brief, b, "nothing changes");
  assert.deepEqual(r.appends, [], "the chat row isn't re-appended");
  assert.equal(r.brief!.state, "open");
  assert.equal(r.brief!.decisions[0].chosen ?? null, null);
});

test("nothing typed in chat settles a card, not even an exact option letter: the agent records it if it was the answer", () => {
  const b = card(one, ["Q31"]);
  assert.equal(briefStep(b, { type: "message", text: "B" }, at(2)).brief, b);
  assert.equal(briefStep(b, { type: "message", text: "The shared reports bucket" }, at(2)).brief, b);
});

test("a bare letter on a card with several open questions picks nothing: it can't say which", () => {
  const b = card(two, ["Q40", "Q41"]);
  const r = briefStep(b, { type: "message", text: "A" }, at(2));
  assert.equal(r.brief, b);
});

test("a message never settles a card of any kind by itself: Action, Review, a decision without stored questions", () => {
  const action = briefStep(null, { type: "create", id: "brief:a1", turnId: "a1", content: pickBrief({ agent: { ask: "Rotate the staging signing key in the vault", kind: "action" } }), flagged: true, seq: 1 }, at(0)).brief!;
  const review = briefStep(null, { type: "create", id: "brief:r1", turnId: "r1", content: pickBrief({ agent: { ask: "Review the importer change", kind: "review" } }), flagged: true, seq: 1 }, at(0)).brief!;
  const untracked = card(one, []);
  for (const b of [action, review, untracked]) {
    const r = briefStep(b, { type: "message", text: "Unrelated: rename the staging banner to Preview" }, at(2));
    assert.equal(r.brief, b, `${b.kind}: nothing changes`);
    assert.deepEqual(r.appends, [], `${b.kind}: the chat row isn't re-appended`);
  }
  assert.equal(briefStep(action, { type: "message", text: "Done" }, at(2)).brief, action, "even the word Done: the card's own Done button says it");
  assert.equal(briefStep(action, { type: "done" }, at(2)).brief!.outcome, "Done");
  assert.equal(briefStep(untracked, { type: "message", text: "A" }, at(2)).brief, untracked, "a typed letter picks nothing either");
});

test("a failed turn's card: the developer's message retires it as a new turn; Retry answers it", () => {
  const err = briefStep(null, { type: "create", id: "brief:e1", turnId: "e1", content: pickBrief({ error: { message: "The test runner crashed" } }), flagged: true, seq: 1 }, at(0)).brief!;
  assert.equal(briefStep(err, { type: "message", text: "Try again with --runInBand" }, at(2)).brief!.state, "superseded");
  assert.equal(briefStep(err, { type: "retry" }, at(2)).brief!.state, "answered");
});

test("the card follows the server: answered with the choice once record_answer lands", () => {
  const b = card(one, ["Q31"]);
  const kept = briefStep(b, { type: "message", text: "The archive, the reports bucket is shared with sales" }, at(2)).brief!;
  const r = briefStep(kept, { type: "questions", answers: { Q31: { choice: "A", words: null } } }, at(3));
  assert.equal(r.brief!.state, "answered");
  assert.equal(r.brief!.outcome, "You picked A · The cold archive");
});

test("a stored \"You replied\" card whose question is still open reopens, and every surface shows it open", () => {
  const legacy: Brief = { ...card(one, ["Q31"]), state: "answered", outcome: "You replied", outcomeAt: at(2) };
  assert.equal(shouldReopen(legacy, new Set(["Q31"])), true, "the repair and the invariant both catch it");
  assert.equal(shouldReopen(legacy, new Set()), false, "its question settled: it stays answered");
  assert.equal(shouldReopen({ ...legacy, outcome: "You picked A · The cold archive" }, new Set(["Q31"])), false);
  assert.equal(shouldReopen({ ...legacy, state: "signed", outcome: "Signed off" }, new Set(["Q31"])), false, "a sign-off is the developer's");
  const q = { id: "Q31", question: "Which bucket gets the nightly exports?", options: [{ letter: "A", label: "The cold archive" }, { letter: "B", label: "The shared reports bucket" }], answer: null, closed: null };
  const shown = shownBrief(legacy, { brief: legacy }, [q] as never);
  assert.equal(shown.brief.state, "open", "the chat card reads open while Q31 is");
  assert.equal(shown.brief.outcome, null);
  const answered = shownBrief(legacy, { brief: legacy }, [{ ...q, answer: { choice: "A", by: "developer", at: at(3) } }] as never);
  assert.equal(answered.brief.state, "answered");
});

test("invariant 280 is registered and holds on the grid", () => {
  const inv = INVARIANTS.find(i => i.id === "a-card-never-says-answered-while-its-question-is-open");
  assert.ok(inv, "registered");
  assert.equal(inv!.check(workspace({}), Date.parse(T0)), null);
});

test("turn-end: one short line names a question still open after the developer's free text, only then", () => {
  const base = { trigger: "hook" as const, role: "main" as const, root: true, nudgeOn: true, changed: false, synced: false, needsYouCalled: true, askedElsewhere: false, bookkeeping: false, due: [], receipt: {}, now: Date.parse(T0) };
  const quiet = turnEndDecision({ ...base });
  assert.equal(quiet.any, false, "an ordinary turn says nothing");
  const d = turnEndDecision({ ...base, stillOpen: ["Q31"] });
  assert.equal(d.any, true);
  assert.deepEqual(d.stillOpen, ["Q31"]);
  assert.equal(stillOpenLine(["Q31"]), "Q31 is still open: if their message answered it, call record_answer.");
  assert.equal(stillOpenLine(["Q31", "Q32"]), "Q31 and Q32 are still open: if their message answered them, call record_answer.");
  assert.match(turnEndMessage(d, true), /Q31 is still open: if their message answered it, call follow_record_answer\./);
  assert.equal(turnEndDecision({ ...base, role: "contributor", root: false, stillOpen: ["Q31"] }).stillOpen.length, 0, "only the main agent answers for its card");
  // The line's own cost (≈4 characters a token): what an affected turn end adds.
  const chars = stillOpenLine(["Q31"]).length;
  assert.ok(chars < 80, `${chars} characters`);
});

test("turn-end event (no hook): the same line from the worker's facts", () => {
  const items = [{ type: "user_message", text: "Unrelated: rename the staging banner" }, { type: "assistant_message", text: "Renamed." }];
  const r = turnEndCheck({ provider: "opencode", entry: { role: "main", workspaceId: "w-acme" }, items, startedAt: Date.parse(T0), syncedAt: null, needsYouAt: Date.parse(T0) + 1, nudge: true, receipt: {}, now: Date.parse(T0) + 60_000, stillOpen: ["Q31"] });
  assert.match(r.text ?? "", /Q31 is still open/);
  const none = turnEndCheck({ provider: "opencode", entry: { role: "main", workspaceId: "w-acme" }, items, startedAt: Date.parse(T0), syncedAt: null, needsYouAt: Date.parse(T0) + 1, nudge: true, receipt: {}, now: Date.parse(T0) + 60_000 });
  assert.equal(none.text, null);
});

test("the reply note: kept current by the worker, read by the Stop hook for this turn only", async (t) => {
  const { RepliedOpen, stillOpenAfterReply } = await import("../server/replied-open");
  const { tempDir } = await import("./support/store-temp-dir");
  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  process.env.FOLLOW_UP_HOOK_IMPORT = "1";
  // @ts-expect-error plain JS hook, generated into hook-source.ts
  const { repliedStillOpen, stopDecision } = await import("../server/agent-hook.mjs");
  const dir = await tempDir(t, "replied-");
  const start = Date.parse(T0);
  const open = { id: "Q31" }, other = { id: "Q32", answer: { choice: "A" } };
  const r = new RepliedOpen(dir, () => start + 1000);
  await r.note("main-1", ["Q31", "Q32"], [open, other]);
  const file = join(dir, "hook-state", "replied-main-1.json");
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { at: start + 1000, ids: ["Q31"] }, "only the open ones");
  // The hook: this turn, no record_answer yet.
  const turn = { startedAt: start };
  assert.deepEqual(repliedStillOpen({ at: start + 1000, ids: ["Q31"] }, turn, false), ["Q31"]);
  assert.deepEqual(repliedStillOpen({ at: start + 1000, ids: ["Q31"] }, { ...turn, answeredAt: start + 5000 }, false), [], "record_answer this turn");
  assert.deepEqual(repliedStillOpen({ at: start - 120_000, ids: ["Q31"] }, turn, false), [], "a note from an earlier turn");
  assert.deepEqual(repliedStillOpen({ at: start + 1000, ids: ["Q31"] }, turn, true), [], "a contributor owns no card");
  const d = stopDecision({ workspace: { id: "w-acme" }, contributor: false, root: true, brief: { enable_inbox: true, enable_brief_nudge: true }, agentId: "main-1", turn, synced: null, called: { at: start + 10 }, due: [], receipt: {}, now: start + 60_000, replied: { at: start + 1000, ids: ["Q31"] } });
  assert.deepEqual(d.stillOpen, ["Q31"]); assert.equal(d.any, true);
  // The event path's read: the same rule, plus a record_answer call in the turn's items.
  assert.deepEqual(stillOpenAfterReply(r.get("main-1"), start, [open]), ["Q31"]);
  assert.deepEqual(stillOpenAfterReply(r.get("main-1"), start, [open], [{ type: "tool_call", callId: "c1", name: "mcp__paseo__follow_record_answer", status: "completed" }]), []);
  // Q31 answered on the server: the note goes.
  await r.prune([{ mainAgentId: "main-1", questions: [{ id: "Q31", answer: { choice: "B" } }, other] }]);
  assert.equal(r.get("main-1"), null);
  await assert.rejects(readFile(file, "utf8"), /ENOENT/);
});

// Tom's rule (2026-12-06): a card settles only on (1) Done, (2) Reply in the card with words ("You replied"), or (3) the
// agent recording that the developer's chat message answered it. Each path, for a question card and an Action card.
const actionCard = () => briefStep(null, { type: "create", id: "brief:a1", turnId: "a1", content: pickBrief({ agent: { ask: "Rotate the staging signing key in the vault", kind: "action" } }), flagged: true, seq: 1 }, at(0)).brief!;

test("path 1, Done: an Action card's Done settles it; a question card's Done-only answer settles through its question", () => {
  assert.equal(briefStep(actionCard(), { type: "done" }, at(2)).brief!.outcome, "Done");
  const q = card(one, ["Q31"]);
  assert.equal(briefStep(q, { type: "questions", answers: { Q31: { choice: "A", words: null } } }, at(2)).brief!.state, "answered");
});

test("path 2, Reply in the card: an Action card reads You replied; a question card takes the words as its answer instead", () => {
  const r = briefStep(actionCard(), { type: "reply" }, at(2));
  assert.equal(r.brief!.state, "answered"); assert.equal(r.brief!.outcome, "You replied"); assert.equal(r.appends.length, 1);
  const q = card(one, ["Q31"]);
  assert.equal(briefStep(q, { type: "reply" }, at(2)).brief, q, "a card about a stored question is answered through it (Something else)");
  assert.equal(briefStep(q, { type: "questions", answers: { Q31: { choice: "other", words: "Ask finance first" } } }, at(2)).brief!.outcome, "You answered Something else · \"Ask finance first\"");
  assert.equal(briefReply("Rotate the staging signing key in the vault", " Done, but the old key stays for a day "), "Reply to your card \"Rotate the staging signing key in the vault\":\nDone, but the old key stays for a day");
});

test("path 3, the agent records it: record_answer settles a question card (its id) and an Action card (id \"card\")", () => {
  const q = card(one, ["Q31"]);
  assert.equal(briefStep(q, { type: "questions", answers: { Q31: { choice: "B", words: null } } }, at(3)).brief!.outcome, "You picked B · The shared reports bucket");
  // record_answer id "card" is the "reply" step (Inbox.recordReply), as the developer's words.
  assert.equal(briefStep(actionCard(), { type: "reply" }, at(3)).brief!.outcome, "You replied");
  assert.equal(stillOpenLine(["card"]), "Your card is still open: if their message answered it, call record_answer with id \"card\".");
});
