// Invariant 377 (`one-pr-detail`): the one detail read serves the pane and the workspace PR sheet alike, so what it
// returns can't depend on which surface opened it first. The sheet reads PRs the page's list may not hold (a tracked
// merge request after a restart, a push the list hasn't seen yet), so the read takes what the caller knows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tempDir, trackPersistence } from "./support/store-temp-dir";
import { checkedApi } from "./support/checked-graphql";
import { PrInbox, detailQuery, type PrInboxDeps } from "../server/pr-inbox";
import { fileTotals } from "../shared/pr-subject";
import type { InboxPr, PrDetail } from "../shared/pr-inbox";

// Invented: a fictional repository, people and words.
const NOW = Date.parse("2026-04-02T10:00:00Z");
const KEY = "example/app#73";
const GL_REPO = "gitlab.example.com/tools/app";

function deps(o: { calls: string[]; head?: () => string; author?: boolean; extra?: Partial<PrInboxDeps> }): PrInboxDeps {
  return {
    dir: "", now: () => NOW, on: () => true, workspaceOf: async () => null,
    api: { accounts: async () => ["lena-dev"] },
    act: async () => ({ state: "submitted", result: "ok" }),
    repoApi: checkedApi({ graphql: async (_repo: string, query: string) => {
      o.calls.push(query);
      return { data: { repository: { pullRequest: {
        body: `Body at ${o.head?.() ?? "h1"}`, bodyHTML: "<p>x</p>", headRefOid: o.head?.() ?? "h1", headRefName: "lena/cache",
        ...(o.author === undefined ? {} : { viewerDidAuthor: o.author }),
        reviewThreads: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
        files: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
      } } } };
    } }),
    ...o.extra,
  };
}

test("the read takes the caller's head: a kept read for another head is read again, the same head reuses it", async t => {
  const dir = await tempDir(t, "pr-detail-reads-");
  const calls: string[] = [];
  let head = "h1";
  const inbox = trackPersistence(dir, new PrInbox(deps({ calls, head: () => head })));
  assert.equal((await inbox.detail(KEY, { head: "h1" })).body, "Body at h1");
  head = "h2"; // the workspace saw the push; the page's list hasn't read since
  assert.equal((await inbox.detail(KEY, { head: "h2" })).body, "Body at h2", "never the old head's files under the new head");
  assert.equal(calls.length, 2);
  await inbox.detail(KEY, { head: "h2" });
  assert.equal(calls.length, 2, "the same head reuses the kept read");
});

test("Edit's ownership rides the read: GitHub's viewerDidAuthor, never assumed", async t => {
  assert.match(detailQuery(73), /\bviewerDidAuthor\b/, "the same one request");
  for (const [author, mine] of [[true, true], [false, false], [undefined, undefined]] as const) {
    const dir = await tempDir(t, "pr-detail-reads-");
    const inbox = trackPersistence(dir, new PrInbox(deps({ calls: [], author })));
    assert.equal((await inbox.detail(KEY)).mine, mine);
  }
});

test("a tracked merge request the list never read still shows its description, read from GitLab once", async t => {
  const dir = await tempDir(t, "pr-detail-reads-");
  const asked: string[] = [];
  const inbox = trackPersistence(dir, new PrInbox(deps({ calls: [], extra: {
    listable: () => false,
    gitlab: { hosts: () => [], list: async () => ({ login: null, prs: [], bodies: {} }), description: async key => { asked.push(key); return "Moves the cache to Redis."; } },
  } })));
  const d = await inbox.detail(`${GL_REPO}#12`);
  assert.equal(d.body, "Moves the cache to Redis.", "never \"No description\" for a merge request that has one");
  await inbox.detail(`${GL_REPO}#12`);
  assert.deepEqual(asked, [`${GL_REPO}#12`], "read once, then kept");
});

test("a merge request's ownership: its author among the developer's GitLab logins", async t => {
  const dir = await tempDir(t, "pr-detail-reads-");
  const mr = (number: number, login: string): InboxPr => ({
    repo: GL_REPO, number, title: "x", url: `https://gitlab.example.com/tools/app/-/merge_requests/${number}`, author: { login, name: login }, state: "OPEN", draft: false,
    baseRef: "main", headRef: "b", headSha: "s", pushedAt: NOW, updatedAt: NOW, additions: 0, deletions: 0, files: 0,
    threads: { resolved: 0, total: 0, fromOthers: false }, reviewers: [], requested: null, yourReview: null, decision: "required",
    checks: { state: "none", passed: 0, failed: 0, running: 0, failedNames: [] }, mergeable: "clean", canMerge: true, autoMerge: false, inQueue: false,
  });
  const inbox = trackPersistence(dir, new PrInbox(deps({ calls: [], extra: {
    listable: () => false,
    gitlab: { hosts: () => ["gitlab.example.com"], list: async () => ({ login: "lena-dev", prs: [mr(1, "lena-dev"), mr(2, "omar-x")], bodies: {} }) },
  } })));
  await inbox.read({ wait: true });
  assert.equal((await inbox.detail(`${GL_REPO}#1`)).mine, true);
  assert.equal((await inbox.detail(`${GL_REPO}#2`)).mine, false);
  assert.equal((await inbox.detail(`${GL_REPO}#3`)).mine, undefined, "not listed: unknown, so no Edit");
});

test("the Files heading's line counts: the PR's totals, else the files read only once every page is in", () => {
  const files = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `f${i}.ts`, change: "modified" as const, additions: 2, deletions: 1 }));
  const d = (n: number, total: number, cursor: string | null) => ({ files: files(n), filesTotal: total, filesCursor: cursor }) as Pick<PrDetail, "files" | "filesTotal" | "filesCursor">;
  assert.deepEqual(fileTotals({ additions: 500, deletions: 90 }, d(100, 101, "c1")), { files: 101, additions: 500, deletions: 90 }, "the pane's totals from the list");
  assert.deepEqual(fileTotals({}, d(100, 101, "c1")), { files: 101 }, "a partial sum is never shown as the PR's");
  assert.deepEqual(fileTotals({}, d(3, 3, null)), { files: 3, additions: 6, deletions: 3 }, "every file read: their sum is the PR's");
});
