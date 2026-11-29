import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { flagHeadline, pillState } from "../shared/headline";
import { buildHome } from "../shared/home";
import { needsYou } from "../shared/attention";
import type { InboxRow, Reason } from "../shared/inbox";
import type { Workspace } from "../shared/model";
type Question = Workspace["questions"][number];
import { askOutranksFlagViolations, violations } from "../shared/status-invariants";
import { workspace } from "./fixtures";

/**
 * an-ask-outranks-a-pr-flag (2026-11-29 polish audit, P1-1): Billing retries had an open Q1, yet Home's and the
 * sidebar's row word was "Merged", the pill "Merged 34m", and the popover led with a filled Sign off and Later above
 * the question, with Q1's title twice. A merged or closed PR (or a finish without an ask) is news; an ask outranks it.
 */
const NOW = Date.parse("2026-11-29T10:00:00.000Z");
const at = (m: number) => new Date(NOW - m * 60_000).toISOString();
const q1: Question = { id: "Q1", title: "Retry card_declined?", question: "Should card_declined charges retry, or only network failures?", background: null, big: null,
  options: [{ letter: "A", label: "Only network failures" }], recommend: "A", links: [], prKey: null, taskId: null, taskRevision: null, askedBy: "agent-w",
  askedAt: at(40), mode: "work-around", answer: null, closed: null } as never;
const ws = (patch: Partial<Workspace> = {}) => workspace({ id: "w", title: "Billing retries", mainAgentId: "agent-w", questions: [q1], updatedAt: at(60), ...patch });
const row = (reason: Reason, patch: Partial<InboxRow> = {}): InboxRow => ({
  agentId: "agent-w", workspaceId: "w", title: "Main", workspaceTitle: "Billing retries", multiRoot: false, status: "idle", delegatedFrom: null, resumesAt: null,
  lastActivityAt: at(34), needs: { reasons: [{ reason, at: at(34), detail: reason === "pr_merged" ? "#142 merged" : "Done", title: "Add backoff", dedupeKey: reason } as never], since: at(34) },
  snooze: null, signedOffAt: null, undoable: false, seq: 1, muteTurn: false, enable_finish_flags: true, brief: null, ...patch,
});

test("the reported case: an open question outranks a merged-PR flag on the pill and Home's row", () => {
  const w = ws(); const r = row("pr_merged");
  const items = needsYou(w, NOW);
  const h = flagHeadline(r, NOW, items)!;
  assert.equal(h.key, "question");
  assert.equal(h.label, "Question Q1", "the pill names the ask");
  const pill = pillState({ row: r, items, recent: null, now: NOW });
  assert.equal(pill?.mode === "flag" && pill.headline.label, "Question Q1");
  const home = buildHome({ now: NOW, rows: [r], tracked: [w], paseo: [] });
  const item = home.byKey.get("agent:agent-w") ?? [...home.byKey.values()].find(i => i.workspaceId === "w");
  assert.equal(item?.word, "Question", "the row's word is the ask's kind, not Merged");
  assert.deepEqual(askOutranksFlagViolations(r, items, NOW), []);
});

test("an asking brief outranks a merged-PR flag; a done brief doesn't", () => {
  const w = ws({ questions: [] });
  const action = row("pr_merged", { brief: { kind: "action", source: "agent", state: "open", ask: "Rotate the staging key", questionIds: [] } as never });
  assert.equal(flagHeadline(action, NOW, needsYou(w, NOW))!.key, "action");
  const done = row("pr_merged", { brief: { kind: "done", source: "agent", state: "open", ask: "Nothing needed", questionIds: [] } as never });
  assert.equal(flagHeadline(done, NOW, needsYou(w, NOW))!.key, "pr_merged", "nothing asked: the merge is the news");
});

test("an-ask-outranks-a-pr-flag holds for every news flag and every ask kind", () => {
  for (const reason of ["pr_merged", "pr_closed", "finished"] as const) {
    assert.deepEqual(askOutranksFlagViolations(row(reason), needsYou(ws(), NOW), NOW), [], reason);
    assert.deepEqual(violations(ws(), NOW).filter(v => v.id === "an-ask-outranks-a-pr-flag"), []);
  }
});

test("the popover leads with the ask: the question before Sign off, which steps back to secondary", async () => {
  const src = await readFile(join(import.meta.dirname, "..", "client", "pill.tsx"), "utf8");
  assert.match(src, /kind=\{askFirst \? "secondary" : "primary"\}/, "Sign off is outlined while the workspace has something to act on");
  assert.ok(src.indexOf("{askFirst && workspaceSection}") < src.indexOf("{/* 2. Sign off"), "the workspace's ask renders above Sign off");
});

/**
 * a-row-word-names-who-it-waits-on (2026-11-29): a person item's Home row read "Blocked · Part of the review feedback",
 * so the row didn't say who it waits on, while the panel said "Part of #270 waits on its reviewer". The row's word
 * names them ("Reviewer", "Person"), in the same word slot as "Add reviewers", which is longer.
 */
test("a person item's row word says who it waits on", async () => {
  const { workspaceHeadline, rowWord, HEADLINE_WORD } = await import("../shared/headline");
  const person = (review: boolean) => ({ kind: "person", key: "person:t1", taskKey: "t1", prKey: null, review, part: true, title: "Part of the review feedback", detail: "" }) as never;
  assert.equal(rowWord(workspaceHeadline([person(true)])!), "Reviewer");
  assert.equal(rowWord(workspaceHeadline([person(false)])!), "Person");
  for (const review of [true, false]) assert.ok(rowWord(workspaceHeadline([person(review)])!).length <= HEADLINE_WORD.reviewers.length, "fits the slot the longest word already takes");
  // A review flag headlined by its person part carries the same word.
  assert.equal(rowWord(flagHeadline(row("review" as Reason), NOW, [person(true)])!), "Reviewer");
  // Home (and the sidebar, which draws Home's model) reads every row word through rowWord, never the key's generic word.
  const home = await readFile(join(import.meta.dirname, "..", "shared", "home.ts"), "utf8");
  assert.doesNotMatch(home, /HEADLINE_WORD\[h\.key\]/);
});
