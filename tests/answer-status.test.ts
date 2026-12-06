import test from "node:test";
import assert from "node:assert/strict";
import { activity } from "../shared/activity";
import { needsYou } from "../shared/attention";
import { workspaceHeadline } from "../shared/headline";
import { answerHeading, answerStatus, briefAnswerStatus, questionSchema, type Question } from "../shared/questions";
import { INVARIANTS } from "../shared/status-invariants";
import { clock, workspace } from "./fixtures";

/**
 * Only a delivered answer reads "Answered", on every surface (shared/questions.ts answerStatus). 2026-11-13: after Put in
 * chat the chat's card read "Answered 12:00 PM" with a check while the answer sat unsent in the message box. Since
 * invariant 292 Put in chat and Copy record nothing; "copied" and "in-chat" are legacy states that read "Not sent".
 */
type State = NonNullable<Question["answer"]>["delivery"]["state"];
const STATES: State[] = ["sending", "sent", "queued", "unconfirmed", "copied", "in-chat", "signed-off", "recorded"];
const answered = (state: State) => questionSchema.parse({
  id: "Q1", title: "Retry declined cards?", question: "Retry card_declined?", askedBy: "main-agent", askedAt: new Date(clock - 60_000).toISOString(), mode: "stop",
  options: [{ letter: "A", label: "Only network failures" }, { letter: "B", label: "Retry once after 24 hours" }],
  answer: { choice: "B", at: new Date(clock).toISOString(), by: state === "recorded" ? "agent" : "developer", delivery: { state, to: "main-agent", messageId: null, at: new Date(clock).toISOString() } },
});

for (const state of STATES) test(`delivery ${state}: every surface tells the same story`, () => {
  const q = answered(state);
  const s = answerStatus(q)!;
  const w = workspace({ questions: [q] });
  if (state === "copied" || state === "in-chat") assert.equal(s.label, "Not sent");
  // Nothing on Home ever says the answer waits to be sent from the message box.
  assert.notEqual(workspaceHeadline(needsYou(w, clock))?.label, "Send answer");
  // The question dialog's answer block.
  const heading = answerHeading(q)!;
  assert.equal(heading.delivered, s.delivered);
  // The chat's brief card over this question.
  const card = briefAnswerStatus(["Q1"], [q])!;
  assert.equal(card.label === "Answered", s.delivered, "the card says Answered only once it was delivered");
  assert.equal(card.label, s.label);
  // The panel's Activity timeline.
  const row = activity(w).find(r => r.key === "answered:Q1")!;
  assert.equal(/^Answered/.test(row.detail ?? ""), s.delivered);
  assert.equal(row.tone === "success", s.delivered);
  if (state !== "copied" && state !== "in-chat") assert.equal(INVARIANTS.find(i => i.id === "a-draft-is-not-an-answer")!.check(w, clock), null);
});

test("a card over several questions reads the least delivered: one still sending keeps it from reading Answered", () => {
  const sent = { ...answered("sent"), id: "Q1" }, sending = { ...answered("sending"), id: "Q2" };
  assert.equal(briefAnswerStatus(["Q1", "Q2"], [sent, sending])?.label, answerStatus(sending)!.label);
  assert.equal(briefAnswerStatus(["Q1"], [sent, sending])?.label, "Answered");
});
