import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { READ_WORD } from "../shared/read";
import { EN } from "../shared/i18n";
import { QUESTION_ACTIONS, withPendingReads } from "../shared/your-questions";
import { bundleStores, fakeHost, settle } from "./client-stores";

/**
 * A read-only item has one Read (invariant 318, `a-read-only-item-has-one-read`). Anything that only needs
 * acknowledging (an answer to the developer's own question, an agent's update, a notice) has one dismiss, labelled Read,
 * on every surface: Home's and the sidebar's row chip, the new view's index and reader, the Your questions card,
 * Catch up, the pill and phones, and the agent tool's `read`. A click takes it off the list at once; a refusal brings
 * it back with a toast. 2026-12-08, the developer, on an answered question that offered Done · Reply · Make a task:
 * "also here it should show read and not done, and instantly disappear when clicked on". Invented data only.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

test("one word: Read is the sign-off's word and the answer's", () => {
  assert.equal(READ_WORD, "Read");
  assert.equal(EN.moves.signOff, READ_WORD, "the inbox's sign-off (pane, pill, Catch up, Command Center) says the same word");
  assert.ok(QUESTION_ACTIONS.includes("read"), "the answer's act is read");
});

test("every surface that acknowledges says Read, never Done, Got it or OK", () => {
  // The answer's actions: Your questions card (Home's pane, the panel, the new view's reader, phones) and Catch up.
  const yq = read("client/your-questions.tsx");
  const actions = yq.slice(yq.indexOf("export function AnswerActions"), yq.indexOf("/** A text field that reaches an agent"));
  assert.match(actions, /title=\{`\$\{READ_WORD\}\$\{k\("D"\)\}`\}/, "the answer's primary is Read");
  assert.doesNotMatch(actions, /title=\{`Done/, "no Done on an answer");
  assert.match(read("client/catch-up.tsx"), /\[aria-label="\$\{READ_WORD\} \(D\)"\]/, "Catch up's key presses the same Read");
  // Row chips (Home, the sidebar, the new view's index): an update's chip draws Read.
  assert.match(read("client/row-chips.tsx"), /chip\.kind === "signoff" \? READ_WORD/);
  // A notice that only informs.
  assert.match(read("client/updates.tsx"), /title=\{READ_WORD\}/);
  // No acknowledge-only word anywhere in the client.
  for (const f of readdirSync("client").filter(f => /\.tsx?$/.test(f))) {
    assert.doesNotMatch(read(`client/${f}`), /title=\{?["'`](Got it|OK|Ok|Okay|Acknowledge|Seen|Mark as read|Dismiss notice)["'`]/, `${f} acknowledges with another word`);
  }
  // The agent tool says read too.
  assert.match(read("server/mcp.mjs"), /action: read \| reply \| task \| withdraw/);
});

test("a row's Read leaves at once: no hold, no Undo window", () => {
  const src = read("client/row-chips.tsx");
  const block = src.slice(src.indexOf('if (chip.kind === "signoff") {'), src.indexOf("// Every other chip that changes something is held"));
  assert.ok(block.length > 0);
  assert.doesNotMatch(block, /runUndoable|setHeld/, "Read is never held");
  assert.match(block, /readAnswer\(|inbox\.signOff\(/);
});

test("pending reads overlay the store: read on the click, back on a refusal, same array when nothing applies", () => {
  const rs = [{ id: "q1", readAt: null }, { id: "q2", readAt: "2026-11-02T08:00:00Z" }];
  assert.equal(withPendingReads(rs, new Map()), rs);
  assert.equal(withPendingReads(rs, new Map([["q2", "x"]])), rs, "already read: nothing to overlay");
  assert.deepEqual(withPendingReads(rs, new Map([["q1", "2026-11-03T09:00:00Z"]])).map(r => r.readAt), ["2026-11-03T09:00:00Z", "2026-11-02T08:00:00Z"]);
});

test("the client's store: Read takes the answer off the list before the reply, and a refusal puts it back", { timeout: 60_000 }, async () => {
  const stores = await bundleStores();
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.parse("2026-11-12T12:00:00Z") });
  const answer = { id: "q-kiln", workspaceId: "w-kiln", agentId: null, cardKey: null, card: "", target: "agent", ask: "Which sensor feeds the kiln alert?", askedOf: "a-kiln", state: "answered",
    answer: "The east one.", askedAt: "2026-11-12T11:00:00Z", deliveredAt: null, settledAt: "2026-11-12T11:30:00Z", error: null, by: "developer", via: "field", parentId: null, readAt: null, done: null, task: null };
  const host = fakeHost(false, { "follow.context-list": { requests: [answer] } });
  type Extras = { context(): { id: string; readAt: string | null }[]; refreshContext(): Promise<void>; questionAction(i: { id: string; action: string }): Promise<unknown>; stop(): Promise<void> };
  const extras = stores.createHomeExtras(host.client as never) as unknown as Extras;
  const unread = () => extras.context().filter(r => !r.readAt).map(r => r.id);
  try {
    await extras.refreshContext(); await settle();
    assert.deepEqual(unread(), ["q-kiln"]);
    const base = (host.client as { rpc: (c: { name: string }, i: unknown) => Promise<unknown> }).rpc;
    let refuse: (e: Error) => void = () => undefined;
    (host.client as { rpc: unknown }).rpc = (c: { name: string }, i: unknown) => c.name === "follow.question-action" ? new Promise((_, reject) => { refuse = reject; }) : base(c, i);
    const out = extras.questionAction({ id: "q-kiln", action: "read" }).catch((e: Error) => e);
    assert.deepEqual(unread(), [], "gone on the click, before any reply");
    refuse(new Error("The worker is restarting"));
    assert.ok(await out instanceof Error, "the caller gets the refusal for its toast");
    assert.deepEqual(unread(), ["q-kiln"], "refused: it is back");
  } finally { await extras.stop(); mock.timers.reset(); }
});

test("an answer's Read reports a refusal as a toast", () => {
  const yq = read("client/your-questions.tsx");
  const hook = yq.slice(yq.indexOf("export function useReadAnswer"), yq.indexOf("/** A question still asking"));
  assert.match(hook, /acts\.act\(id, "read"\)\.catch\(e => \{ pushToast\("error"/);
});

test("the new view's reader moves on after Read: nothing read stays open with a live Read", () => {
  const v = read("client/view-r.tsx");
  assert.match(v, /<AnswerReader [^>]*onRead=\{onAnswered\}/, "the reader's Read steps on like an answered ask");
  assert.match(read("client/your-questions.tsx"), /onRead=\{\(\) => \{ readAnswer\(r\.id\); onRead\?\.\(\); \}\}/);
});
