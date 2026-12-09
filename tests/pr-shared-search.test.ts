import { test } from "node:test";
import assert from "node:assert/strict";
import { tempDir, trackPersistence } from "./support/store-temp-dir";
import { PrInbox, BADGE_MS, type PrInboxDeps } from "../server/pr-inbox";
import { AiJobs } from "../server/ai-jobs";
import { liveRankSources } from "../server/ranker";
import { GithubOffError } from "../shared/github-setup";
import { checkedApi } from "./support/checked-graphql";

// Invariant 373 (one-review-requested-search): the ranker, the daily message and the sources check read the Pull
// requests page's search, never a review-requested search of their own. Invented data only.
const START = Date.parse("2026-03-10T08:00:00Z");
const MIN = 60_000;
const ACCOUNTS = ["kai-dev", "kai-work"];

const pr = (number: number, o: Record<string, unknown> = {}) => ({
  number, title: `Invented change ${number}`, url: `https://github.com/example/app/pull/${number}`, state: "OPEN", isDraft: false,
  updatedAt: "2026-03-10T07:00:00Z", additions: 1, deletions: 1, changedFiles: 1, baseRefName: "main", headRefName: `b${number}`, headRefOid: "abc1234",
  author: { login: "dana-l", name: "Dana Lee" }, repository: { nameWithOwner: "example/app", viewerPermission: "WRITE" },
  reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "BLOCKED", mergeable: "MERGEABLE", isInMergeQueue: false, autoMergeRequest: null,
  commits: { nodes: [] }, reviewRequests: { nodes: [] }, latestReviews: { nodes: [] }, reviewThreads: { totalCount: 0, nodes: [] }, labels: { nodes: [] },
  ...o,
});

/** A fake GitHub that counts every call: the page's GraphQL search and any REST search. */
function fakeGithub(o: { fail?: string } = {}) {
  const calls = { graphql: 0, rest: 0 };
  const api = checkedApi({
    accounts: async () => ACCOUNTS,
    graphqlAs: async (account: string | null) => {
      calls.graphql++;
      if (account === o.fail) throw new Error("Something went wrong while executing your query.");
      const asked = account === "kai-work" ? pr(901, { reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", login: "kai-work" } }] } }) : pr(902, { author: { login: "kai-dev", name: "Kai" } });
      return { data: { viewer: { login: account }, rateLimit: { remaining: 4900, limit: 5000, cost: 2, resetAt: "2026-03-10T09:00:00Z" },
        open: { nodes: [asked] }, merged: { nodes: [] }, requested: { nodes: account === "kai-work" ? [{ number: 901, repository: { nameWithOwner: "example/app" } }] : [] } } };
    },
    restAs: async () => { calls.rest++; return { items: [] }; },
  });
  return { api, calls };
}

function inbox(dir: string, clock: { t: number }, api: ReturnType<typeof fakeGithub>["api"], on = true): PrInbox {
  const d: PrInboxDeps = { dir, now: () => clock.t, on: () => on, api, repoApi: checkedApi({ graphql: async () => ({}) }), workspaceOf: async () => null, act: async () => ({ state: "submitted", result: "ok" }) };
  return trackPersistence(dir, new PrInbox(d));
}

/**
 * One hour of the worker: the page read every minute while on screen (or the badge every 10 minutes while closed), the
 * ranker's scheduled run at its 60-minute cadence and the daily message's build once.
 */
async function hour(page: "open" | "closed" | "off", t: { name: string }, before = false) {
  const dir = await tempDir(t as never, "pr-shared-");
  const clock = { t: START };
  const gh = fakeGithub();
  const box = inbox(dir, clock, gh.api, page !== "off");
  // `before`: main up to 2026-12-09, where the ranker's source ran its own REST search per gh account.
  const own = async () => (await Promise.all(ACCOUNTS.map(() => gh.api.restAs()))).flatMap(() => [{ repo: "example/app", number: 901, title: "Invented change 901", url: null, author: null }]).slice(0, 1);
  const sources = liveRankSources(new AiJobs(), { run: async () => { throw new Error("no process"); }, slackUser: null, reviews: before ? own : async o => (await box.reviewRequests(o)).map(p => ({ repo: p.repo, number: p.number, title: p.title, url: p.url, author: p.author.login })) });
  if (page === "closed") await box.read({ wait: true }); // opened once since start-up, then left
  const found: string[][] = [];
  for (let m = 0; m < 60; m++) {
    clock.t = START + m * MIN + 1;
    if (page === "open") await box.read({ wait: true });
    if (page === "closed" && m % 10 === 0) while ((await box.badge()).reading) await new Promise(r => setImmediate(r));
    if (m === 17) found.push((await sources.github()).map(r => `${r.repo}#${r.number}`)); // the ranker
    if (m === 42) found.push((await sources.github()).map(r => `${r.repo}#${r.number}`)); // the daily message
  }
  await box.close();
  return { calls: gh.calls, found };
}

test("one-review-requested-search: an hour of ticks makes the page's searches and nothing else", async t => {
  // Before 373: the ranker and the daily message each ran their own REST search per account on top of the page's.
  const was = { open: await hour("open", t, true), closed: await hour("closed", t, true), off: await hour("off", t, true) };
  assert.deepEqual([was.open.calls, was.closed.calls, was.off.calls], [{ graphql: 120, rest: 4 }, { graphql: 12, rest: 4 }, { graphql: 0, rest: 4 }]);
  const open = await hour("open", t);
  assert.equal(open.calls.rest, 0, "no REST review-requested search of its own");
  assert.equal(open.calls.graphql, 60 * ACCOUNTS.length, "page open: one search per account a minute, shared");
  assert.deepEqual(open.found, [["example/app#901"], ["example/app#901"]], "the ranker reads the requests from the page's search");

  const closed = await hour("closed", t);
  assert.equal(closed.calls.rest, 0);
  assert.equal(closed.calls.graphql, 6 * ACCOUNTS.length, "page closed: the badge's six searches; the ranker reads the badge's copy");
  assert.deepEqual(closed.found, [["example/app#901"], ["example/app#901"]]);

  const off = await hour("off", t);
  assert.equal(off.calls.rest, 0);
  assert.equal(off.calls.graphql, 2 * ACCOUNTS.length, "feature off: the ranker's own two reads, through the same search");
  assert.deepEqual(off.found, [["example/app#901"], ["example/app#901"]]);
});

test("one-review-requested-search: a search under BADGE_MS old is reused, an older one is read once", async t => {
  const dir = await tempDir(t, "pr-shared-");
  const clock = { t: START };
  const gh = fakeGithub();
  const box = inbox(dir, clock, gh.api);
  assert.equal(gh.calls.graphql, 0, "cold start: nothing is read before first use");
  assert.equal(box.last(), null);
  await Promise.all([box.reviewRequests(), box.reviewRequests(), box.read({ wait: true })]);
  assert.equal(gh.calls.graphql, ACCOUNTS.length, "concurrent readers join one search");
  clock.t += BADGE_MS - 1;
  await box.reviewRequests();
  assert.equal(gh.calls.graphql, ACCOUNTS.length, "under BADGE_MS: the page's copy");
  clock.t += 2;
  await box.reviewRequests();
  assert.equal(gh.calls.graphql, 2 * ACCOUNTS.length, "past BADGE_MS: one fresh search");
  await box.reviewRequests({ fresh: true });
  assert.equal(gh.calls.graphql, 3 * ACCOUNTS.length, "Retry on the source reads fresh");
  await box.close();
});

test("one-review-requested-search: with the feature off the ranker's search never wakes the page", async t => {
  const dir = await tempDir(t, "pr-shared-");
  const clock = { t: START };
  const gh = fakeGithub();
  const box = inbox(dir, clock, gh.api, false);
  assert.deepEqual((await box.reviewRequests()).map(p => p.number), [901]);
  assert.equal((await box.read()).prs.length, 0, "the page itself still reads nothing while off");
  assert.equal((await box.badge()).prs.length, 0);
  assert.equal(gh.calls.graphql, ACCOUNTS.length);
  await box.close();
});

test("one-review-requested-search: a failed account still counts the others; all failing is a failure, not none", async t => {
  const dir = await tempDir(t, "pr-shared-");
  const clock = { t: START };
  const one = fakeGithub({ fail: "kai-dev" });
  const box = inbox(dir, clock, one.api);
  assert.deepEqual((await box.reviewRequests()).map(p => p.number), [901], "the work account's request is found");
  await box.close();
  const dir2 = await tempDir(t, "pr-shared-");
  const both = fakeGithub({ fail: "kai-work" });
  const box2 = inbox(dir2, clock, checkedApi({ ...both.api, graphqlAs: async () => { both.calls.graphql++; throw new Error("Something went wrong"); } }));
  await assert.rejects(box2.reviewRequests(), /went wrong/);
  await box2.close();
});

test("one-review-requested-search: GitHub off reads as the source off", async t => {
  const dir = await tempDir(t, "pr-shared-");
  const clock = { t: START };
  const gh = fakeGithub();
  const off = new GithubOffError("missing");
  const d: PrInboxDeps = { dir, now: () => clock.t, on: () => true, listable: () => false, api: { ...gh.api, accounts: async () => { throw off; } }, repoApi: checkedApi({ graphql: async () => ({}) }), workspaceOf: async () => null, act: async () => ({ state: "submitted", result: "ok" }) };
  const box = trackPersistence(dir, new PrInbox(d));
  await assert.rejects(box.reviewRequests(), e => e === off);
  assert.equal(gh.calls.graphql, 0);
  await box.close();
});
