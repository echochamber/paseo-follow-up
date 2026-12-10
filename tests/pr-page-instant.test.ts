// Invariant 398 `the-pr-page-opens-on-its-last-list`. 2026-12-10, on 2.8.0-beta.1: after the worker started (an
// install, a reload, an idle unload) the Pull requests page sat on "Not read yet · Reading your pull requests from
// GitHub…" for the whole first search (16-20 s measured, two accounts one after the other), because the last search
// lived in memory only and nothing read until the page was opened. Every string and number here is invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tempDir, trackPersistence } from "./support/store-temp-dir";
import { checkedApi } from "./support/checked-graphql";
import { until } from "./support/until";
import { PrInbox, type PrInboxDeps } from "../server/pr-inbox";

const NOW = Date.parse("2026-05-06T10:00:00Z");
const pr = (n: number, author: string) => ({
  number: n, title: `Change ${n}`, url: `https://github.com/birch-co/web/pull/${n}`, state: "OPEN", isDraft: false, updatedAt: "2026-05-06T08:00:00Z",
  additions: 1, deletions: 1, changedFiles: 1, baseRefName: "main", headRefName: `b${n}`, headRefOid: "abc1234", author: { login: author, name: author },
  repository: { nameWithOwner: "birch-co/web", viewerPermission: "WRITE" }, reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "BLOCKED", mergeable: "MERGEABLE",
  isInMergeQueue: false, autoMergeRequest: null, commits: { nodes: [] }, reviewRequests: { nodes: [] }, latestReviews: { nodes: [] }, reviewThreads: { totalCount: 0, nodes: [] }, labels: { nodes: [] },
});
const reply = (login: string, n: number) => ({ data: { viewer: { login }, rateLimit: { remaining: 4990, limit: 5000, cost: 1, resetAt: "2026-05-06T11:00:00Z" }, open: { nodes: [pr(n, login)] }, merged: { nodes: [] }, requested: { nodes: [] } } });
const ACCOUNTS = ["fern-dev", "moss-work"];

function page(dir: string, o: { accounts?: string[]; searches?: (string | null)[]; hang?: boolean; on?: () => boolean; now?: () => number } = {}) {
  const api: PrInboxDeps["api"] = checkedApi({ accounts: async () => o.accounts ?? ACCOUNTS, graphqlAs: async (account: string | null) => {
    o.searches?.push(account);
    if (o.hang) return new Promise(() => undefined);
    return reply(account ?? "x", account === "moss-work" ? 22 : 11);
  } });
  return trackPersistence(dir, new PrInbox({ dir, now: o.now ?? (() => NOW), on: o.on ?? (() => true), workspaceOf: async () => null, repoApi: checkedApi({ graphql: async () => ({}) }), api, act: async () => ({ state: "submitted", result: "ok" }) }));
}

test("after a restart the page draws its last list at once, with when it was read, and reads again in place", async t => {
  const dir = await tempDir(t, "prs-instant-");
  const before = page(dir);
  await before.read({ wait: true });
  await before.flush();
  // A new worker whose search never answers: the page must not wait on it.
  const searches: (string | null)[] = [];
  const after = page(dir, { hang: true, searches, now: () => NOW + 5 * 60_000 });
  const v = await after.read();
  assert.deepEqual(v.prs.map(p => p.number).sort(), [11, 22], "the last list, before any search answers");
  assert.equal(v.at, NOW, "with the time it was read (Updated 5m ago)");
  assert.equal(v.reading, true, "and a fresh read under way");
  assert.ok(searches.length > 0);
});

test("a saved list for other accounts or other sections is dropped, never shown", async t => {
  const dir = await tempDir(t, "prs-instant-");
  const before = page(dir);
  await before.read({ wait: true });
  await before.flush();
  const other = page(dir, { accounts: ["fern-dev", "reed-oss"], hang: true });
  assert.deepEqual((await other.read()).prs, [], "the accounts changed: not that list");
  const dir2 = await tempDir(t, "prs-instant-");
  const first = page(dir2);
  await first.read({ wait: true });
  await first.setSections({ ...await first.sections(), custom: [{ id: "c-1", name: "Docs", filter: "label:docs" }] } as never);
  await first.flush();
  const next = page(dir2, { hang: true });
  assert.deepEqual((await next.read()).prs, [], "the sections changed: not that list");
});

test("with the feature on the worker keeps the list warm before the page is ever opened; off reads nothing", async t => {
  const dir = await tempDir(t, "prs-instant-");
  const searches: (string | null)[] = [];
  const on = page(dir, { searches });
  await on.warm();
  assert.deepEqual([...searches].sort(), ACCOUNTS, "one search per account, page never opened");
  const offSearches: (string | null)[] = [];
  const off = page(await tempDir(t, "prs-instant-"), { searches: offSearches, on: () => false });
  await off.warm();
  assert.deepEqual(offSearches, [], "off: nothing at all");
});

test("the accounts' searches run side by side, so a search costs the slowest account, not their sum", async t => {
  const dir = await tempDir(t, "prs-instant-");
  const started: string[] = []; const release: (() => void)[] = [];
  const api: PrInboxDeps["api"] = checkedApi({ accounts: async () => ACCOUNTS, graphqlAs: async (account: string | null) => {
    started.push(account!); await new Promise<void>(r => release.push(r)); return reply(account!, account === "moss-work" ? 22 : 11);
  } });
  const inbox = trackPersistence(dir, new PrInbox({ dir, now: () => NOW, on: () => true, workspaceOf: async () => null, repoApi: checkedApi({ graphql: async () => ({}) }), api, act: async () => ({ state: "submitted", result: "ok" }) }));
  const read = inbox.read({ wait: true });
  await until(() => started.length >= 2, "both accounts' searches").catch(() => undefined);
  assert.deepEqual([...started].sort(), ACCOUNTS, "both started before either answered");
  release.forEach(r => r());
  assert.equal((await read).prs.length, 2);
});

test("gh's slow account list never holds the saved list, and still drops another account's list when it answers", async t => {
  const dir = await tempDir(t, "prs-instant-");
  const before = page(dir);
  await before.read({ wait: true });
  await before.flush();
  let answer: (a: string[]) => void = () => undefined;
  const api: PrInboxDeps["api"] = checkedApi({ accounts: () => new Promise<string[]>(r => { answer = r; }), graphqlAs: () => new Promise(() => undefined) });
  const after = trackPersistence(dir, new PrInbox({ dir, now: () => NOW + 60_000, on: () => true, workspaceOf: async () => null, repoApi: checkedApi({ graphql: async () => ({}) }), api, act: async () => ({ state: "submitted", result: "ok" }) }));
  const started = Date.now(); // real-clock: how long the page waited on gh
  assert.equal((await after.badge()).prs.length, 2, "shown before gh answers");
  assert.ok(Date.now() - started < 1000);
  answer(["reed-oss"]);
  await until(async () => (await after.badge()).prs.length === 0, "the list to leave");
});
