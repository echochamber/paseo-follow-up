// Small things a live pass over the Pull requests page found (fu-378): each fact said once, "you" for the developer,
// the row's running action said once and its Undo offered at once, a section not searched yet never reading as
// empty, and a branch word that only looks like a Linear key never shown as one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildInbox, inboxForAgent, mergeState, narrowWord, outcomeButton, outcomeWord, paneFacts, rowLabel, type InboxPr, type Outcome, type PrInboxView } from "../shared/pr-inbox";
import { undoFlow, type BatchResult } from "../shared/pr-undo";
import { filtersChanged, sectionTally } from "../shared/pr-sections";
import { emptyLinkedFile, prIssueLinks, type LinkedFile, type LinkedItem } from "../shared/linked";

// Invented data only: people, repositories, numbers and titles are made up.
const NOW = Date.parse("2026-03-10T12:00:00Z");
const H = 3_600_000;
const ME = ["kai-dev"];

function pr(o: Partial<InboxPr> & { number: number }): InboxPr {
  return {
    repo: "example/app", title: `Change ${o.number}`, url: `https://github.com/example/app/pull/${o.number}`,
    author: { login: "kai-dev", name: "Kai Doe" }, state: "OPEN", draft: false,
    baseRef: "main", headRef: `branch-${o.number}`, headSha: `sha${o.number}`,
    pushedAt: NOW - 5 * H, updatedAt: NOW - 3 * H, additions: 10, deletions: 2, files: 1,
    threads: { resolved: 0, total: 0, fromOthers: false }, reviewers: [], requested: null, yourReview: null,
    decision: "required", checks: { state: "passed", passed: 3, failed: 0, running: 0, failedNames: [] },
    mergeable: "clean", canMerge: true, autoMerge: false, inQueue: false,
    ...o,
  };
}

test("the pane says the checks once: its Checks block, never also a Checks line under Status", () => {
  const passed = pr({ number: 31, decision: "approved" });
  const failed = pr({ number: 32, decision: "approved", mergeable: "blocked", checks: { state: "failed", passed: 2, failed: 1, running: 0, failedNames: ["lint"] } });
  const none = pr({ number: 33, decision: "approved", checks: { state: "none", passed: 0, failed: 0, running: 0, failedNames: [] } });
  const inbox = buildInbox({ prs: [passed, failed, none], logins: ME, now: NOW });
  for (const n of [31, 32]) assert.ok(!paneFacts(inbox.rows.get(`example/app#${n}`)!).some(g => g.what === "checks"), `#${n}: the Checks block says it`);
  assert.deepEqual(paneFacts(inbox.rows.get("example/app#33")!).filter(g => g.what === "checks").map(g => g.words), ["No checks"], "with no Checks block, Status still says there are none");
});

test("a review the developer owes reads as theirs: never their own name", () => {
  const theirs = { author: { login: "rin-q", name: "Rin Quill" }, requested: "you" as const };
  const mineAlone = pr({ number: 41, ...theirs, reviewers: [{ login: "kai-dev", name: "Kai Doe", state: "waiting" }] });
  const withDana = pr({ number: 42, ...theirs, reviewers: [{ login: "dana-l", name: "Dana Lee", state: "waiting" }, { login: "Kai-Dev", name: "Kai Doe", state: "waiting" }] });
  const approved = pr({ number: 43, ...theirs, decision: "approved", reviewers: [{ login: "kai-dev", name: "Kai Doe", state: "approved" }] });
  const inbox = buildInbox({ prs: [mineAlone, withDana, approved], logins: ME, now: NOW });
  const row = (n: number) => inbox.rows.get(`example/app#${n}`)!;
  const said = (n: number) => [mergeState(row(n)).text, ...paneFacts(row(n)).map(f => f.words), rowLabel(row(n), NOW)].join(" | ");
  for (const n of [41, 42, 43]) assert.ok(!/\bKai\b/.test(said(n)), `#${n} never names the developer: ${said(n)}`);
  assert.ok(said(41).includes("Needs your review"), said(41));
  assert.ok(said(42).includes("Review required from you and Dana"), said(42));
  assert.ok(said(43).includes("Approved by you"), said(43));
  const view = { prs: [mineAlone], logins: ME, seen: {}, sections: { custom: [], prefs: {} }, customKeys: {}, customErrors: {}, at: NOW, error: null, waitUntil: null, outcomes: {} } as unknown as PrInboxView;
  const status = inboxForAgent(view, NOW).sections.flatMap(s => s.prs).find(p => p.key === "example/app#41")!.status;
  assert.ok(status.includes("Needs your review") && !status.some(w => /\bKai\b/.test(w)), `pr_inbox says the same: ${status.join(", ")}`);
});

test("a running row action is said once: the word says what it's doing, the button keeps its own name", () => {
  for (const action of ["approve", "merge", "add_reviewers", "auto_merge", "ready"] as const) {
    const o: Outcome = { action, phase: "running" };
    const b = outcomeButton(o);
    assert.ok(b.spinning, `${action} spins`);
    assert.notEqual(b.label, outcomeWord(o).text, `${action}: "${b.label}" isn't the word again`);
  }
  assert.equal(outcomeButton({ action: "auto_merge", phase: "running" }).label, "Auto-merge");
  const done: Outcome = { action: "auto_merge", phase: "done" };
  assert.equal(outcomeButton(done).label, "", "once done, the word says it and the cell only marks it");
});

test("Undo shows the moment the row's action is pressed, before the forge answers", () => {
  const toasts: { id: number; message: string; open: boolean }[] = []; const ran: { action: string; keys: string[] }[] = [];
  const effects = {
    push: (message: string) => { toasts.push({ id: toasts.length + 1, message, open: true }); return toasts.length; },
    update: (id: number, message: string) => { toasts[id - 1]!.message = message; },
    dismiss: (id: number) => { toasts[id - 1]!.open = false; },
    run: (action: string, keys: string[]) => { ran.push({ action, keys }); },
  };
  const keys = ["example/app#51", "example/app#52"];
  const flow = undoFlow("auto_merge", keys, effects);
  assert.deepEqual(toasts.map(t => t.message), ["Auto-merge on for 2 PRs"], "at once, before any answer");
  const results: BatchResult[] = [{ key: keys[0]!, state: "submitted", result: "" }, { key: keys[1]!, state: "failed", result: "no" }];
  flow.settle(results);
  assert.equal(toasts[0]!.message, "Auto-merge on for #51", "the answer narrows it to what changed");
  flow.undo();
  assert.deepEqual(ran, [{ action: "auto_merge_off", keys: [keys[0]!] }]);

  // Undo pressed before the answer: it runs once the answer says what changed, on exactly that.
  ran.length = 0; toasts.length = 0;
  const early = undoFlow("ready", keys, effects);
  early.undo();
  assert.deepEqual(ran, [], "nothing to take back yet");
  early.settle([{ key: keys[0]!, state: "submitted", result: "" }, { key: keys[1]!, state: "submitted", result: "" }]);
  assert.deepEqual(ran, [{ action: "draft", keys }]);

  // Nothing changed: the toast goes.
  toasts.length = 0;
  undoFlow("auto_merge", keys, effects).settle([{ key: keys[0]!, state: "failed", result: "no" }]);
  assert.equal(toasts[0]!.open, false);
  // Actions with no inverse, or whose inverse needs the forge's answer (who was asked), wait for it as before.
  toasts.length = 0;
  undoFlow("merge", keys, effects); undoFlow("add_reviewers", keys, effects);
  assert.equal(toasts.length, 0);
});

test("a slow answer still leaves the whole Undo window: the early toast waits for it, and the window starts once it lands", () => {
  const log: string[] = [];
  const effects = {
    push: (message: string, _u: () => void, waiting: boolean) => { log.push(`push ${waiting ? "waiting" : "window"}: ${message}`); return 1; },
    update: (_id: number, message: string) => { log.push(`window: ${message}`); },
    dismiss: () => { log.push("dismiss"); },
    run: () => undefined,
  };
  const keys = ["example/app#61"];
  const flow = undoFlow("auto_merge", keys, effects);
  assert.deepEqual(log, ["push waiting: Auto-merge on for #61"], "no clock while the forge hasn't answered");
  flow.settle([{ key: keys[0]!, state: "submitted", result: "" }]);
  assert.deepEqual(log.slice(1), ["window: Auto-merge on for #61"], "the same words, and now the Undo window runs");
  log.length = 0;
  undoFlow("add_reviewers", keys, effects).settle([{ key: keys[0]!, state: "submitted", result: "", reviewers: ["dana-l"] }]);
  assert.ok(log.length === 1 && log[0]!.startsWith("push window:"), `an Undo pushed after the answer starts its window: ${log.join(" | ")}`);
});

test("a section not searched yet says it's searching, never a count of nothing, and a new filter reads again at once", () => {
  assert.equal(sectionTally({ count: 0, reading: true }), "reading");
  assert.equal(sectionTally({ count: 0, filterError: "bad" }), "refused");
  assert.equal(sectionTally({ count: 3 }), 3);
  const one = { custom: [{ id: "billing", name: "Billing", filter: "label:billing" }], prefs: {} };
  assert.ok(filtersChanged({ custom: [], prefs: {} }, one), "a new section");
  assert.ok(filtersChanged(one, { ...one, custom: [{ ...one.custom[0]!, filter: "label:invoices" }] }), "a changed filter");
  assert.ok(!filtersChanged(one, { ...one, prefs: { "custom:billing": { folded: true } } }), "folding searches nothing");
});

const item = (o: Partial<LinkedItem> & { key: string; kind: LinkedItem["kind"] }): LinkedItem =>
  ({ url: o.key, title: null, source: "agent", addedAt: "2026-03-01T00:00:00Z", ...o } as LinkedItem);
const linked = (items: LinkedItem[]): LinkedFile => ({ ...emptyLinkedFile(), workspaces: { "ws-1": { items, excluded: [], candidates: [] } } } as LinkedFile);

test("a branch word is a Linear key only when its team's prefix is on a real Linear item", () => {
  const file = linked([item({ key: "ACME-12", kind: "linear", url: "https://linear.app/acme/issue/ACME-12", title: "Older work" })]);
  assert.deepEqual(prIssueLinks({ file, workspace: null, branch: "kai/change-2210" }), [], "CHANGE is no team anyone has an issue in");
  assert.deepEqual(prIssueLinks({ file: null, workspace: null, branch: "kai/acme-5-x" }), [], "with no Linear item at all, nothing is a key");
  assert.deepEqual(prIssueLinks({ file, workspace: null, branch: "kai/acme-77-retry" }).map(i => [i.key, i.url]), [["ACME-77", "https://linear.app/acme/issue/ACME-77"]], "a known team's key still links");
});

test("a narrow row (pane open, phone) still says which PR a stacked one waits for; other muted words stay left out", () => {
  const base = pr({ number: 2220, decision: "approved", headRef: "a" });
  const asked = pr({ number: 2221, decision: "required", baseRef: "a", headRef: "b", reviewers: [{ login: "dana-l", state: "waiting" }] });
  const onAuto = pr({ number: 2230, decision: "approved", autoMerge: true });
  const inbox = buildInbox({ prs: [base, asked, onAuto], logins: ME, now: NOW });
  const row = (n: number) => inbox.rows.get(`example/app#${n}`)!;
  assert.equal(row(2221).word.tone, "muted");
  assert.equal(narrowWord(row(2221), false)?.text, "Needs review · after #2220", "the section says Ready to merge; only the word says it isn't");
  assert.equal(narrowWord(row(2220), false)?.text, "Approved");
  assert.equal(row(2230).section, "merging");
  assert.equal(narrowWord(row(2230), false), null, "Auto-merge on repeats its section");
  assert.equal(narrowWord(row(2230), true)?.text, "Auto-merge on", "a running action's word always shows");
});
