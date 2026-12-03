import test from "node:test";
import assert from "node:assert/strict";
import { needsYou } from "../shared/attention";
import { questionSchema } from "../shared/questions";
import { clock, workspace } from "./fixtures";

// Needs-you rows (invariant 249, one-ask-reads-the-same-everywhere): the same ask is one row, counted once, in the same
// words, icon and buttons on Home, the sidebar, the new view and the side panel. One test per reported gap; each
// failed on the code before the fix. Modules are imported dynamically so a missing export fails its own test only.

const ask = (id: string, patch: Record<string, unknown> = {}) => questionSchema.parse({ id, title: `${id} title`, question: `${id} in full`, recommend: "A", askedBy: "main-agent",
  askedAt: new Date(clock - 60_000).toISOString(), mode: "stop", options: ["A", "B"].map(letter => ({ letter, label: `Option ${letter}`, consequence: `What ${letter} costs` })), ...patch });

test("4: the new view's index lists a decision brief and its own question as one row (invariant 79)", async () => {
  const { needsEntries, needsCount } = await import("../shared/view-r");
  const { needsYouBlock } = await import("../shared/needs-block");
  const w = workspace({ prs: [], questions: [ask("Q1"), ask("Q2")] });
  const brief = { questionIds: ["Q1"], kind: "decision" };
  const entries = needsEntries(needsYou(w, clock), { permissions: 0, brief, questions: w.questions } as never);
  assert.equal(entries.length, 2, "the brief folds into Q1; Q2 is its own row");
  assert.equal(entries.filter(e => e.kind === "brief").length, 0, "no separate brief row beside its question");
  assert.equal(needsCount(needsYou(w, clock), { permissions: 0, brief, questions: w.questions } as never), needsYouBlock(needsYou(w, clock), brief, w.questions).count, "the view counts what the panel's block counts");
});

test("5: the new view's index gives each kind its own icon and words, as Home's rows do", async () => {
  const m = await import("../shared/view-r");
  assert.equal(typeof m.needLook, "function", "one shared look per Needs-you entry");
  const review = m.needLook({ kind: "brief", briefKind: "review" });
  assert.notEqual(review.icon, "MessageCircleQuestion", "a Review isn't a question");
  assert.doesNotMatch(review.state, /question/);
  const repair = m.needLook({ kind: "item", item: { kind: "send", key: "send:b1", batchId: "b1", what: "1 repair", title: "Merge conflict to fix on #12", detail: "" } as never });
  assert.notEqual(repair.icon, "MessageCircleQuestion");
  assert.doesNotMatch(repair.state, /question/);
  const w = workspace({ prs: [], questions: [ask("Q1", { mode: "keep-building" })] });
  const q = m.needLook(m.needsEntries(needsYou(w, clock), { permissions: 0, brief: null })[0]!);
  assert.equal(q.icon, "MessageCircleQuestion");
  assert.equal(q.state, "a question waits");
  // The folded header's words follow the first row's kind.
  assert.doesNotMatch(m.sectionSummary("needs", w, clock, { rows: [], needs: [], cards: [], links: 0, permissions: 0, brief: { questionIds: [], kind: "review" } } as never).state ?? "", /question/);
});

test("5: a message from another agent reads \"From <agent>\" once in the side panel's chat", async () => {
  const m = await import("../shared/turn");
  assert.equal(typeof m.messageHead, "function", "one head for a message row");
  assert.equal(m.messageHead({ kind: "message", from: "From Billing agent", text: "hi" }), "From Billing agent");
  assert.equal(m.messageHead({ kind: "message", from: "Billing agent finished", text: "done" }), "Billing agent finished");
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../client/turn-view.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /`From \$\{r\.from\}`/, "the row draws the sender label as given");
});
