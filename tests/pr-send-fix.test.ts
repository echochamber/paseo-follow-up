// Invariant 397, `a-tracked-pr-sends-its-fix-from-the-page` (2026-12-10). The developer: "make sure the pull requests
// is integrated to follow-up where it can". A tracked PR that came back with changes requested or failing checks
// already has its repair queued in its workspace, but the Pull requests page offered only Open workspace: sending the
// fix meant leaving the page for Home or the panel and pressing Send now there. Now the row and the pane send it in
// one click (the workspace's queued message, as Send now does), a selection sends each workspace's once, and agents
// do the same through pr_batch send_fix with its dry run and confirm.
// Invented data only: people, repositories, numbers and titles are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tempDir, trackPersistence } from "./support/store-temp-dir";
import { batchOf, batchPlan, buildInbox, inboxForAgent, refuseWhy, BATCH_ACTIONS, type InboxPr } from "../shared/pr-inbox";
import { PrInbox, type PrInboxDeps } from "../server/pr-inbox";
import { repairOf } from "../server/pr-send-fix";
import { pr as fixturePr, workspace } from "./fixtures";
import { checkedApi } from "./support/checked-graphql";
import type { Batch } from "../shared/model";

const batchFixture = (o: Pick<Batch, "id" | "state" | "tasks">): Batch => ({ createdAt: new Date(NOW_ISO).toISOString(), sentAt: null, settledAt: null, messageId: `m-${o.id}`, attempts: 0, result: "",
  recipientAgentId: null, contextPath: null, activityAt: null, acknowledgmentError: null, recoveryHandoffs: [], ...o } as Batch);

const NOW_ISO = "2026-03-10T12:00:00Z";
const NOW = Date.parse(NOW_ISO);
const H = 3_600_000;
const ME = ["kai-dev"];
function pr(o: Partial<InboxPr> & { number: number }): InboxPr {
  return {
    repo: "example/app", title: `Change ${o.number}`, url: `https://github.com/example/app/pull/${o.number}`,
    author: { login: "kai-dev", name: "Kai Doe" }, state: "OPEN", draft: false,
    baseRef: "main", headRef: `branch-${o.number}`, headSha: `sha${o.number}`,
    pushedAt: NOW - 5 * H, updatedAt: NOW - 3 * H, additions: 10, deletions: 2, files: 1,
    threads: { resolved: 0, total: 0, fromOthers: false }, reviewers: [{ login: "rin-q", name: "Rin Quill", state: "changes" }], requested: null, yourReview: null,
    decision: "changes", checks: { state: "passed", passed: 3, failed: 0, running: 0, failedNames: [] },
    mergeable: "blocked", canMerge: true, autoMerge: false, inQueue: false,
    ...o,
  };
}
const returned = pr({ number: 5101, workspace: "ws-a", repair: { tasks: 2 } });
const failing = pr({ number: 5102, workspace: "ws-a", repair: { tasks: 1 }, decision: "required", reviewers: [{ login: "rin-q", state: "waiting" }], checks: { state: "failed", passed: 2, failed: 1, running: 0, failedNames: ["unit"] } });
const sent = pr({ number: 5103, workspace: "ws-b" });
const loose = pr({ number: 5104 });
const theirs = pr({ number: 5105, author: { login: "dee-o", name: "Dee Oak" }, workspace: "ws-c", repair: { tasks: 1 }, requested: "you" });

test("a-tracked-pr-sends-its-fix-from-the-page: a row with a queued repair offers Send fix; the others say why not", () => {
  assert.ok((BATCH_ACTIONS as readonly string[]).includes("send_fix"));
  const inbox = buildInbox({ prs: [returned, failing, sent, loose, theirs], logins: ME, now: NOW });
  const row = (n: number) => inbox.rows.get(`example/app#${n}`)!;
  assert.equal(row(5101).section, "returned");
  assert.deepEqual(row(5101).primary, { action: "send_fix", label: "Send fix" }, "returned with its fix queued: one click sends it");
  assert.equal(row(5102).section, "waiting");
  assert.deepEqual(row(5102).primary, { action: "send_fix", label: "Send fix" }, "checks failed with its fix queued");
  assert.ok(row(5101).restful && row(5102).restful, "Send fix shows at rest, never only on hover");
  assert.equal(refuseWhy("send_fix", row(5101)), null);
  assert.equal(refuseWhy("send_fix", row(5103)), "no fix queued");
  assert.equal(refuseWhy("send_fix", row(5104)), "not in a workspace");
  assert.match(refuseWhy("send_fix", row(5105)) ?? "", /someone else's/);
  assert.notEqual(row(5103).primary?.action, "send_fix");
  // A selection: Send fix N for the rows that have one.
  assert.ok(batchOf(["example/app#5101", "example/app#5102", "example/app#5103"], inbox).some(a => a.action === "send_fix" && a.label === "Send fix 2"));
  const plan = batchPlan("send_fix", ["example/app#5101", "example/app#5104"], inbox);
  assert.deepEqual(plan.runs.map(r => r.key), ["example/app#5101"]);
  assert.deepEqual(plan.refused, [{ key: "example/app#5104", why: "not in a workspace" }]);
  // Agents see it too: pr_inbox lists send_fix among the row's actions, with how many repairs wait.
  const agent = inboxForAgent({ prs: [returned, failing, sent, loose, theirs], logins: ME, seen: {}, sections: { custom: [], prefs: {} }, customKeys: {}, at: NOW, error: null, waitUntil: null, outcomes: {} } as never, NOW);
  const listed = agent.sections.flatMap(s => s.prs).find(p => p.key === "example/app#5101")!;
  assert.ok(listed.actions.includes("send_fix"));
  assert.deepEqual(listed.repair, { tasks: 2 });
});

test("a-tracked-pr-sends-its-fix-from-the-page: repairOf counts the queued repair's tasks about that PR only", () => {
  const w = workspace({ id: "ws-a", prs: [fixturePr({ key: "example/app#5101", number: 5101 })], batches: [
    batchFixture({ id: "b1", state: "pending", tasks: [
      { key: "review:example/app#5101", kind: "review", target: "example/app#5101", title: "Fix review", fingerprint: "f1" },
      { key: "checks:example/app#5101", kind: "checks", target: "example/app#5101", title: "Fix checks", fingerprint: "f2" },
      { key: "checks:example/app#5199", kind: "checks", target: "example/app#5199", title: "Fix checks", fingerprint: "f3" },
    ] }),
  ] });
  assert.deepEqual(repairOf(w, "example/app#5101"), { tasks: 2 });
  assert.equal(repairOf(w, "example/app#5200"), null, "nothing queued about it");
  const out = workspace({ id: "ws-a", batches: [batchFixture({ id: "b1", state: "sent", tasks: [{ key: "review:example/app#5101", kind: "review", target: "example/app#5101", title: "Fix review", fingerprint: "f1" }] })] });
  assert.equal(repairOf(out, "example/app#5101"), null, "already sent: nothing to send");
});

const node = (n: number, o: Record<string, unknown> = {}) => ({
  number: n, title: `Change ${n}`, url: `https://github.com/example/app/pull/${n}`, state: "OPEN", isDraft: false,
  updatedAt: "2026-03-10T09:00:00Z", additions: 4, deletions: 1, changedFiles: 1, baseRefName: "main", headRefName: `b-${n}`, headRefOid: `sha${n}`,
  author: { login: "kai-dev", name: "Kai Doe" }, repository: { nameWithOwner: "example/app", viewerPermission: "WRITE" },
  reviewDecision: "CHANGES_REQUESTED", mergeStateStatus: "BLOCKED", mergeable: "MERGEABLE", isInMergeQueue: false, autoMergeRequest: null,
  commits: { nodes: [] }, reviewRequests: { nodes: [] },
  latestReviews: { nodes: [{ state: "CHANGES_REQUESTED", submittedAt: "2026-03-10T10:00:00Z", author: { login: "rin-q", name: "Rin Quill" } }] },
  reviewThreads: { totalCount: 0, nodes: [] }, labels: { nodes: [] }, ...o,
});

test("a-tracked-pr-sends-its-fix-from-the-page: the worker sends each workspace's queued message once, however many of its PRs were picked", async t => {
  const dir = await tempDir(t, "pr-send-fix-");
  const sends: string[] = [];
  const deps: PrInboxDeps = {
    dir, now: () => NOW, on: () => true,
    workspaceOf: async key => key === "example/app#5104" ? null : "ws-a",
    repoApi: checkedApi({ graphql: async () => ({ data: null }) }),
    api: checkedApi({ accounts: async () => ["kai-dev"], graphqlAs: async () => ({ data: { viewer: { login: "kai-dev" }, rateLimit: { remaining: 4990, limit: 5000, cost: 2, resetAt: "2026-03-10T13:00:00Z" }, open: { nodes: [node(5101), node(5102), node(5104)] }, merged: { nodes: [] }, requested: { nodes: [] } } }) }),
    act: async () => { throw new Error("send_fix never goes through the PR write path"); },
    repairOf: async (_w, key) => key === "example/app#5104" ? null : { tasks: 1 },
    sendFix: async workspaceId => { sends.push(workspaceId); return { state: "submitted", result: "Sent 2 repairs to the main agent." }; },
  };
  const inbox = trackPersistence(dir, new PrInbox(deps));
  const view = await inbox.read({ wait: true });
  assert.deepEqual(view.prs.find(p => p.number === 5101)?.repair, { tasks: 1 }, "the read carries the queued repair");
  const plan = await inbox.plan("send_fix", ["example/app#5101", "example/app#5102", "example/app#5104"]);
  assert.deepEqual(plan.runs.map(r => r.key), ["example/app#5101", "example/app#5102"]);
  assert.deepEqual(sends, [], "a dry run sends nothing");
  const out = await inbox.batch("send_fix", ["example/app#5101", "example/app#5102"]);
  assert.deepEqual(sends, ["ws-a"], "one send for the workspace both PRs belong to");
  assert.deepEqual(out.results.map(r => [r.key, r.state]), [["example/app#5101", "submitted"], ["example/app#5102", "submitted"]]);
});
