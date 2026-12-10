// Invariant 399 (an-approved-pr-leaves-needs-your-review). Someone else's PR leaves Needs your review once GitHub says
// its review requirement is met (decision approved), or, on a repository with no requirement, once someone else
// approved and no change request is open. It waits on its author then: Waiting for author, "Approved by <name>", no
// Approve at rest. One rule (`needsYourReview`) feeds the page, the sidebar and Home's count, pr_inbox and the review
// requests the ranker and the daily message read (invariant 373). Invented data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tempDir, trackPersistence } from "./support/store-temp-dir";
import { checkedApi } from "./support/checked-graphql";
import { buildInbox, inboxForAgent, narrowWord, needsYourReview, reviewCount, sectionOf, type InboxPr, type PrInboxView } from "../shared/pr-inbox";
import { PrInbox, type PrInboxDeps } from "../server/pr-inbox";

const NOW = Date.parse("2026-03-10T12:00:00Z");
const H = 3_600_000;
const ME = ["kai-dev"];
const nia = { login: "nia-v", name: "Nia Vale" };

function pr(o: Partial<InboxPr> & { number: number }): InboxPr {
  return {
    repo: "example/app", title: `Change ${o.number}`, url: `https://github.com/example/app/pull/${o.number}`,
    author: nia, state: "OPEN", draft: false, baseRef: "main", headRef: `branch-${o.number}`, headSha: `sha${o.number}`,
    pushedAt: NOW - 5 * H, updatedAt: NOW - 3 * H, additions: 10, deletions: 2, files: 1,
    threads: { resolved: 0, total: 0, fromOthers: false }, requested: "you", yourReview: null,
    reviewers: [{ login: "kai-dev", name: "Kai Doe", state: "waiting" }],
    decision: "required", checks: { state: "passed", passed: 3, failed: 0, running: 0, failedNames: [] },
    mergeable: "blocked", canMerge: false, autoMerge: false, inQueue: false,
    ...o,
  };
}
const dana = { login: "dana-q", name: "Dana Quill", state: "approved" as const };
const omar = { login: "omar-s", name: "Omar Salt", state: "changes" as const };
const waitingMe = { login: "kai-dev", name: "Kai Doe", state: "waiting" as const };

// #6101 approved (requirement met); #6102 no requirement, Dana approved; #6103 no requirement, Dana approved but Omar
// asked for changes; #6104 needs two approvals, has one; #6105 asks the developer, nobody reviewed yet.
const PRS = [
  pr({ number: 6101, decision: "approved", reviewers: [waitingMe, dana] }),
  pr({ number: 6102, decision: "none", reviewers: [waitingMe, dana] }),
  pr({ number: 6103, decision: "none", reviewers: [waitingMe, dana, omar] }),
  pr({ number: 6104, decision: "required", reviewers: [waitingMe, dana], blockedBy: "Needs 1 more approval" }),
  pr({ number: 6105 }),
];
const inbox = buildInbox({ prs: PRS, logins: ME, now: NOW });
const rowsOf = (id: string) => inbox.sections.find(s => s.id === id)!.rows.map(r => r.pr.number);

test("a PR whose review requirement is met leaves Needs your review for Waiting for author (invariant 399)", () => {
  assert.deepEqual(rowsOf("review").sort(), [6103, 6104, 6105]);
  assert.deepEqual(rowsOf("author").sort(), [6101, 6102]);
  assert.equal(sectionOf(PRS[0]!, ME, NOW), "author");
  assert.equal(needsYourReview(PRS[0]!, ME), false, "approved: met");
  assert.equal(needsYourReview(PRS[1]!, ME), false, "no requirement, someone else approved");
  assert.equal(needsYourReview(PRS[2]!, ME), true, "no requirement, but a change request is open");
  assert.equal(needsYourReview(PRS[3]!, ME), true, "two approvals needed, one given: GitHub still says required");
  assert.equal(needsYourReview(PRS[4]!, ME), true);
});

test("its row says who approved and offers no Approve at rest", () => {
  const row = inbox.rows.get("example/app#6101")!;
  assert.equal(row.word.text, "Approved by Dana");
  assert.equal(row.primary, null);
  // Good news, in the approved tone, so a phone row (which drops muted words, narrowWord) still says it.
  assert.equal(row.word.tone, "approved");
  assert.ok(narrowWord(row, false));
  assert.equal(inbox.rows.get("example/app#6102")!.word.text, "Approved by Dana");
});

test("the developer's own approval is not someone else's: an unreviewed no-requirement PR stays", () => {
  const p = pr({ number: 6106, decision: "none", reviewers: [{ login: "kai-dev", name: "Kai Doe", state: "approved" }], yourReview: { state: "approved", at: NOW - 6 * H } });
  assert.equal(needsYourReview(p, ME), true, "approved before the last push: asked again");
});

test("the sidebar and Home count, and pr_inbox, follow the same rule", () => {
  assert.equal(reviewCount(inbox, NOW).count, 3);
  const view: PrInboxView = { prs: PRS, logins: ME, seen: {}, sections: { custom: [], prefs: {} }, customKeys: {}, at: NOW, error: null, waitUntil: null, outcomes: {} };
  const out = inboxForAgent(view, NOW);
  assert.deepEqual(out.sections.find(s => s.id === "review")!.prs.map(p => p.key).sort(), ["example/app#6103", "example/app#6104", "example/app#6105"]);
  const author = out.sections.find(s => s.id === "author")!.prs.find(p => p.key === "example/app#6101")!;
  assert.equal(author.word, "Approved by Dana");
});

const node = (number: number, decision: string, reviews: { login: string; state: string }[]) => ({
  number, title: `Change ${number}`, url: `https://github.com/example/app/pull/${number}`, state: "OPEN", isDraft: false,
  updatedAt: "2026-03-10T09:00:00Z", additions: 4, deletions: 1, changedFiles: 1, baseRefName: "main", headRefName: `b-${number}`, headRefOid: `sha${number}`,
  author: { login: "nia-v", name: "Nia Vale" }, repository: { nameWithOwner: "example/app", viewerPermission: "WRITE" },
  reviewDecision: decision, mergeStateStatus: "BLOCKED", mergeable: "MERGEABLE", isInMergeQueue: false, autoMergeRequest: null,
  commits: { nodes: [{ commit: { committedDate: "2026-03-10T07:00:00Z", statusCheckRollup: { contexts: { nodes: [] } } } }] },
  reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", login: "kai-dev", name: "Kai Doe" } }] },
  latestReviews: { nodes: reviews.map(r => ({ author: { login: r.login }, state: r.state, submittedAt: "2026-03-10T08:00:00Z" })) },
  reviewThreads: { totalCount: 0, nodes: [] }, labels: { nodes: [] },
});

test("the review requests the ranker and the daily message read leave an approved PR out too (invariant 373)", async t => {
  const dir = await tempDir(t, "pr-approved-");
  const reply = { data: {
    viewer: { login: "kai-dev" }, rateLimit: { remaining: 4990, limit: 5000, cost: 2, resetAt: "2026-03-10T13:00:00Z" },
    open: { nodes: [node(6201, "APPROVED", [{ login: "dana-q", state: "APPROVED" }]), node(6202, "REVIEW_REQUIRED", [])] }, merged: { nodes: [] },
    requested: { nodes: [{ number: 6201, repository: { nameWithOwner: "example/app" } }, { number: 6202, repository: { nameWithOwner: "example/app" } }] },
  } };
  const d = {
    dir, now: () => NOW, on: () => true, workspaceOf: async () => null,
    repoApi: checkedApi({ graphql: async () => ({ data: {} }) }),
    api: checkedApi({ accounts: async () => ["kai-dev"], graphqlAs: async () => reply }),
    act: async () => ({ state: "submitted", result: "ok" }),
  } as PrInboxDeps;
  const box = trackPersistence(dir, new PrInbox(d));
  const asked = await box.reviewRequests({ fresh: true });
  assert.deepEqual(asked.map(p => p.number), [6202]);
});
