// alike-asks-are-one-row (AGENTS.md invariant 320). 2026-12-08, the developer: a workspace read "Needs you 24" for one
// thing to do, three rows waiting on reviewers and 18 "Add reviewers to #N" rows naming the same two people. Alike asks
// fold into one row with one action; rows waiting on others fold into one quiet line, out of every count.
import test from "node:test";
import assert from "node:assert/strict";
import { activeNeeds, allNeeds, needsYou, waitingOnOthers, type NeedItem } from "../shared/attention";
import { GROUPS, groupNeeds, memberItems, waitingLine } from "../shared/needs-group";
import { needsYouBlock } from "../shared/needs-block";
import { needsCount } from "../shared/view-r";
import { buildHome } from "../shared/home";
import { deckCards } from "../shared/catch-up";
import { workspaceHeadline } from "../shared/headline";
import { emptyReviewerConfig, setReviewerConfig } from "../shared/reviewers";
import { TOOL_INPUT } from "../server/agent-actions";
import type { Workspace } from "../shared/model";
import { clock, pr, snapshot, workspace } from "./fixtures";

const people = [{ login: "alice", name: "alice" }, { login: "bob", name: "bob" }];
function reviewersSet(t: { after: (fn: () => void) => void }, repos: Record<string, typeof people> = { "example/app": people }) {
  setReviewerConfig({ ...emptyReviewerConfig(), repos });
  t.after(() => setReviewerConfig(emptyReviewerConfig()));
}
const reviewers = { author: "someone-else", requested: [] as string[], teams: [] as string[], reviewed: [] as string[], complete: true };
const unreviewed = (number: number, repo = "example/app", author = "someone-else") => pr({ key: `${repo}#${number}`, repo, number, snapshot: snapshot({ reviewers: { ...reviewers, author }, checksPending: true }), registeredAgentId: "main-agent" });
const personTask = (number: number) => ({ task: { key: `review:example/app#${number}`, kind: "review" as const, target: `example/app#${number}`, title: `Address review on example/app#${number}`, fingerprint: `f${number}` }, held: "person" as const });

/** The shape the developer saw, invented: one other ask, 18 PRs for alice and bob, three rows waiting on reviewers. */
const busy = (patch: Partial<Workspace> = {}) => workspace({
  hold: "Paused while the staging deploy settles",
  prs: Array.from({ length: 18 }, (_, i) => unreviewed(4100 + i)),
  heldTasks: [personTask(3901), personTask(3902), personTask(3903)],
  ...patch,
} as Partial<Workspace>);

test("320: 18 alike reviewers asks are one row with one action; three rows waiting on others leave the count", t => {
  reviewersSet(t);
  const w = busy();
  assert.equal(allNeeds(w, clock).length, 22, "every item still exists, ungrouped, for Dismiss and Undo");
  const items = needsYou(w, clock);
  assert.deepEqual(items.map(i => i.kind), ["hold", "group"], "the hold, then one reviewers row");
  const group = items[1] as Extract<NeedItem, { kind: "group" }>;
  assert.equal(group.title, "Add alice and bob as reviewers on 18 PRs");
  assert.equal(group.of, "reviewers");
  assert.equal(group.members.length, 18, "the expand lists every PR");
  assert.ok(group.members.every(m => m.kind === "reviewers" && m.key === `reviewers:${m.prKey}`), "each member keeps its own key, still actionable alone");
  assert.equal(waitingOnOthers(w, clock).length, 3);
  assert.equal(waitingLine(3), "3 waiting on others");
  assert.equal(waitingLine(0), null);
});

test("320: one source for every count: the panel's block, the new view, the pill and the header dot say 2, not 22", t => {
  reviewersSet(t);
  const w = busy();
  assert.equal(needsYouBlock(needsYou(w, clock), null).count, 2, "the panel's and Home's detail pane's block");
  assert.equal(needsCount(needsYou(w, clock), { permissions: 0, brief: null }), 2, "the new view's index");
  assert.equal(activeNeeds(w, clock).length, 2, "the pill and the header dot (activeNeeds)");
});

test("320: Home lists the workspace once and Catch up deals one card for the group", t => {
  reviewersSet(t);
  const w = busy({ hold: null });
  const model = buildHome({ now: clock, rows: [], tracked: [w], paseo: [] });
  const needs = model.groups.find(g => g.id === "needs")!.items;
  assert.equal(needs.length, 1);
  assert.equal(needs[0]!.line, "Suggested: alice, bob · 18 PRs", "the row says whom and how many");
  const deck = deckCards({ model, rows: [], items: id => id === w.id ? needsYou(w, clock) : [], open: id => id === w.id ? needsYou(w, clock) : [] });
  assert.equal(deck.length, 1, "one card for the grouped row");
  assert.equal(deck[0]!.item?.kind, "group");
  assert.equal(workspaceHeadline(needsYou(w, clock))!.label, "Add reviewers · 18 PRs");
});

test("320: a workspace whose only items wait on others isn't in Needs you", t => {
  reviewersSet(t);
  const w = workspace({ heldTasks: [personTask(3901), personTask(3902)] } as Partial<Workspace>);
  assert.equal(needsYou(w, clock).length, 0);
  assert.equal(waitingOnOthers(w, clock).length, 2);
  const model = buildHome({ now: clock, rows: [], tracked: [w], paseo: [] });
  assert.equal(model.groups.find(g => g.id === "needs")?.items.length ?? 0, 0);
});

test("320: the key is kind + action + target: different people, one PR alone, or nobody to suggest stay their own rows", t => {
  reviewersSet(t, { "example/app": people, "example/api": [{ login: "carol", name: "carol" }], "example/web": [{ login: "dave", name: "dave" }] });
  // dave wrote both web PRs: nobody is left to suggest, so each opens the picker.
  const w = workspace({ prs: [unreviewed(1), unreviewed(2), unreviewed(3, "example/api"), unreviewed(4, "example/web", "dave"), unreviewed(5, "example/web", "dave")] });
  const items = needsYou(w, clock);
  assert.deepEqual(items.map(i => i.kind === "group" ? `group:${i.members.length}` : i.key),
    ["group:2", "reviewers:example/api#3", "reviewers:example/web#4", "reviewers:example/web#5"],
    "alice and bob's two PRs fold; carol's one PR stays a row; a PR with nobody to suggest opens a picker, so it stays alone");
});

test("320: the grouping is one table, and a kind not in it never groups", () => {
  assert.deepEqual(Object.keys(GROUPS), ["reviewers"]);
  const merges: NeedItem[] = [1, 2].map(n => ({ kind: "merge", key: `merge:example/app#${n}`, prKey: `example/app#${n}`, number: n, title: `#${n} is approved`, detail: "" }));
  assert.deepEqual(groupNeeds(merges), merges, "two stacks' Merges are two decisions");
  const asks: NeedItem[] = [1, 2].map(n => ({ kind: "reviewers", key: `reviewers:example/app#${n}`, prKey: `example/app#${n}`, number: n, suggested: ["bob", "alice"], title: "", detail: "" }));
  const [g] = groupNeeds([asks[0]!, { ...asks[1]!, suggested: ["alice", "bob"] } as NeedItem]);
  assert.equal(g!.kind, "group", "the same people in another order are the same target");
  assert.deepEqual(memberItems([g!]).map(i => i.key), asks.map(i => i.key));
});

test("320: a dismissed member leaves the group; a group of one is a plain row again", t => {
  reviewersSet(t);
  const w = workspace({ prs: [unreviewed(1), unreviewed(2)] });
  const [g] = needsYou(w, clock);
  assert.equal(g!.kind, "group");
  const head = w.prs[0]!.snapshot!.head;
  const dismissed = { ...w, dismissed: [{ key: "reviewers:example/app#1", print: `example/app#1|${head}`, title: "", at: new Date(clock).toISOString(), by: "developer" }] } as unknown as Workspace;
  assert.deepEqual(needsYou(dismissed, clock).map(i => i.key), ["reviewers:example/app#2"]);
});

test("320: Follow-up's reviewers brief for one of the PRs folds into the group", t => {
  reviewersSet(t);
  const w = workspace({ prs: [unreviewed(1), unreviewed(2)] });
  const block = needsYouBlock(needsYou(w, clock), { questionIds: [], kind: "reviewers", prKey: "example/app#2" });
  assert.deepEqual(block.cards, [], "no brief card beside the group");
  assert.equal(block.count, 1);
  assert.equal(block.foldedInto, needsYou(w, clock)[0]!.key);
});

test("320: an agent does the group's one action with add_reviewers over the PRs (agent parity)", () => {
  const input = TOOL_INPUT.add_reviewers.parse({ prs: Array.from({ length: 18 }, (_, i) => `example/app#${4100 + i}`) }) as { prs?: string[] };
  assert.equal(input.prs!.length, 18);
});
