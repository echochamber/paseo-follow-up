import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { tempDir, trackPersistence } from "./support/store-temp-dir";
import { checkedApi } from "./support/checked-graphql";
import { PrReviews, type PrReviewsDeps } from "../server/pr-review";
import { DEVELOPER, agentActor } from "../shared/actor";
import {
  blockOfQuote, descriptionBlocks, descriptionText, locateQuote, quoteOf, reviewBody, reviewRefusal, reviewView, sentWords, submitLabel, unsentWhy,
} from "../shared/pr-review";
import { batchPlan, buildInbox, type InboxPr } from "../shared/pr-inbox";

// Invented data only (example/app #2210, a webhook retry PR): invariants 384 and 385.
const NOW = Date.parse("2026-03-10T12:00:00Z");
const KEY = "example/app#2210";
const BODY = [
  "Retries a failed webhook delivery.",
  "",
  "## Schedule",
  "",
  "- 1 min, 5 min, then every 30 min for a day",
  "- Gives up after **48** tries",
  "",
  "Logs each try in the delivery log.",
].join("\n");

type Call = { query: string; variables: Record<string, string> };
function fake(o: { calls: Call[]; head?: string; mine?: boolean; state?: string; pending?: { id: string; body: string; comments: number } | null; fail?: string }) {
  return checkedApi({ graphql: async (_repo: string, query: string, variables: Record<string, string>) => {
    o.calls.push({ query, variables });
    if (query.includes("addPullRequestReview(")) return o.fail ? { errors: [{ message: o.fail }] } : { data: { addPullRequestReview: { pullRequestReview: { id: "PRR_1", url: "https://github.com/example/app/pull/2210#pullrequestreview-1", state: /event: (\w+)/.exec(query)?.[1] } } } };
    if (query.includes("submitPullRequestReview(")) return { data: { submitPullRequestReview: { pullRequestReview: { id: o.pending!.id, url: "https://github.com/example/app/pull/2210#pullrequestreview-2", state: /event: (\w+)/.exec(query)?.[1] } } } };
    return { data: { repository: { pullRequest: {
      id: "PR_kw2210", state: o.state ?? "OPEN", headRefOid: o.head ?? "abc1234", viewerDidAuthor: o.mine ?? false, body: BODY,
      reviews: { nodes: o.pending ? [{ id: o.pending.id, body: o.pending.body, viewerDidAuthor: true, comments: { totalCount: o.pending.comments } }] : [] },
    } } } };
  } });
}
function reviews(dir: string, o: Parameters<typeof fake>[0] & Partial<PrReviewsDeps>) {
  const api = fake(o);
  return trackPersistence(dir, new PrReviews({ dir, now: () => NOW, graphql: api.graphql, ...Object.fromEntries(Object.entries(o).filter(([k]) => ["reviewComments", "kept", "sent"].includes(k))) }));
}
const q = (exact: string) => { const text = descriptionText(BODY); const at = text.indexOf(exact); return quoteOf(text, at, at + exact.length); };

test("review-body-quotes-each-comment: the summary, then each quote and its words in description order, rules between", () => {
  const late = { quote: q("Logs each try in the delivery log."), body: "Which log?", at: NOW - 1000 };
  const early = { quote: q("1 min, 5 min, then every 30 min for a day"), body: "A day feels long for payment hooks. Can we stop after 6 hours?", at: NOW };
  const gone = { quote: { exact: "Retries forever", prefix: "", suffix: "" }, body: "Old note.", at: NOW - 5000 };
  assert.equal(reviewBody("Looks good overall.", [late, gone, early], BODY), [
    "Looks good overall.",
    "> 1 min, 5 min, then every 30 min for a day\n\nA day feels long for payment hooks. Can we stop after 6 hours?",
    "> Logs each try in the delivery log.\n\nWhich log?",
    "> Retries forever\n\nOld note.",
  ].join("\n\n---\n\n"));
  assert.equal(reviewBody("", [{ quote: { exact: "line one\nline two", prefix: "", suffix: "" }, body: "x", at: 1 }], BODY), "> line one\n> line two\n\nx", "every line of a quote is quoted");
  assert.equal(reviewBody("Top.", [], BODY, "Started on GitHub."), "Top.\n\n---\n\nStarted on GitHub.", "a pending review's own words are kept");
});

test("a quote finds its place again: a text-quote selector, blocks for the pane", () => {
  const text = descriptionText(BODY);
  const sel = q("every 30 min");
  assert.ok(sel.prefix.endsWith("5 min, then"));
  assert.ok(sel.suffix.startsWith("for a day"));
  assert.ok(locateQuote(text, sel) > 0);
  assert.equal(locateQuote(text, { exact: "every 45 min" }), -1);
  // Two matches: the context picks the second "min".
  const twice = quoteOf(text, text.indexOf("min", text.indexOf("5 min")), text.indexOf("min", text.indexOf("5 min")) + 3);
  assert.equal(locateQuote(text, twice), text.replace(/\s+/g, " ").indexOf("min", text.replace(/\s+/g, " ").indexOf("5 min")));
  const blocks = descriptionBlocks(BODY);
  assert.deepEqual(blocks.map(b => b.plain.split("\n")[0]), ["Retries a failed webhook delivery.", "Schedule", "• 1 min, 5 min, then every 30 min for a day", "Logs each try in the delivery log."]);
  assert.equal(blockOfQuote(blocks, sel), 2);
  assert.equal(blockOfQuote(blocks, q("Logs each try")), 3);
  assert.equal(blockOfQuote(blocks, { exact: "nowhere here", prefix: "", suffix: "" }), -1);
  assert.equal(descriptionBlocks("```\na\n\nb\n```\n\nafter").length, 2, "a blank line inside a fence doesn't split it");
});

test("pending-comments-live-on-the-host: added, edited and removed comments survive a reload and touch no GitHub", async t => {
  const dir = await tempDir(t, "pr-review-");
  const calls: Call[] = [];
  const r = reviews(dir, { calls });
  const added = await r.act({ key: KEY, op: "add", quote: q("every 30 min for a day"), body: "Too long?", head: "abc1234" }, DEVELOPER);
  assert.equal(added.review.comments.length, 1);
  const id = added.review.comments[0]!.id;
  await r.act({ key: KEY, op: "edit", id, body: "A day feels long." }, DEVELOPER);
  await r.act({ key: KEY, op: "add", quote: q("Logs each try"), body: "Which log?" }, DEVELOPER);
  await r.act({ key: KEY, op: "summary", summary: "Nice." }, DEVELOPER);
  assert.equal(calls.length, 0, "nothing reaches GitHub until Submit");
  await r.flush();
  const saved = JSON.parse(await readFile(join(dir, "pr-review-drafts.json"), "utf8"));
  assert.equal(saved[KEY].comments.length, 2);
  const again = reviews(dir, { calls });
  const v = await again.view(KEY, BODY);
  assert.deepEqual(v.comments.map(c => c.body), ["A day feels long.", "Which log?"]);
  assert.equal(v.summary, "Nice.");
  assert.equal(v.head, "abc1234", "pinned to the head the developer saw");
  assert.deepEqual(await again.counts(), { [KEY]: 2 });
  await again.act({ key: KEY, op: "remove", id }, DEVELOPER);
  assert.deepEqual(await again.counts(), { [KEY]: 1 });
  await assert.rejects(again.act({ key: KEY, op: "edit", id, body: "x" }, DEVELOPER), /isn't in this review/);
  await again.prune([KEY]);
  assert.deepEqual(await again.counts(), {}, "a closed PR's review goes");
});

test("a quote no longer in the description says so and still sends", () => {
  const v = reviewView(KEY, { summary: "", head: "", at: NOW, comments: [{ id: "a", quote: { exact: "Retries forever", prefix: "", suffix: "" }, body: "x", at: NOW, by: "developer" }] }, BODY);
  assert.equal(v.comments[0]!.found, false);
  assert.match(reviewBody("", v.comments, BODY), /> Retries forever/);
});

test("one-review-one-notification: Submit sends one review, pinned to the head seen, and clears the comments", async t => {
  const dir = await tempDir(t, "pr-review-");
  const calls: Call[] = []; const sent: string[] = [];
  const r = reviews(dir, { calls, sent: (k, e) => sent.push(`${k} ${e}`) });
  await r.act({ key: KEY, op: "add", quote: q("every 30 min for a day"), body: "Stop after 6 hours?", head: "abc1234" }, DEVELOPER);
  await r.act({ key: KEY, op: "add", quote: q("Logs each try"), body: "Which log?", head: "abc1234" }, DEVELOPER);
  const out = await r.act({ key: KEY, op: "submit", event: "approve", summary: "Ship it." }, DEVELOPER);
  const writes = calls.filter(c => /mutation/.test(c.query));
  assert.equal(writes.length, 1, "one write: one review, one notification");
  assert.match(writes[0]!.query, /addPullRequestReview/);
  assert.deepEqual({ ...writes[0]!.variables, body: undefined }, { pr: "PR_kw2210", body: undefined });
  assert.match(writes[0]!.query, /commitOID: "abc1234", body: \$body, event: APPROVE \}/, "pinned to the head read, the verdict in the text");
  assert.equal(writes[0]!.variables.body, "Ship it.\n\n---\n\n> every 30 min for a day\n\nStop after 6 hours?\n\n---\n\n> Logs each try\n\nWhich log?");
  assert.deepEqual(out.sent, { event: "approve", comments: 2, url: "https://github.com/example/app/pull/2210#pullrequestreview-1" });
  assert.equal(out.review.comments.length, 0);
  assert.deepEqual(await r.counts(), {});
  assert.deepEqual(sent, [`${KEY} approve`]);
  assert.equal(sentWords(KEY, "approve", 2), "Approved #2210 with 2 comments");
  assert.equal(sentWords(KEY, "request_changes", 1), "Asked for changes on #2210 with 1 comment");
});

test("a push since refuses Approve and Request changes, keeps every comment; Comment still sends", async t => {
  const dir = await tempDir(t, "pr-review-");
  const calls: Call[] = [];
  const r = reviews(dir, { calls, head: "def5678" });
  await r.act({ key: KEY, op: "add", quote: q("Logs each try"), body: "Which log?", head: "abc1234" }, DEVELOPER);
  await assert.rejects(r.act({ key: KEY, op: "submit", event: "approve" }, DEVELOPER), /Commits were pushed since you looked/);
  await assert.rejects(r.act({ key: KEY, op: "submit", event: "request_changes" }, DEVELOPER), /Commits were pushed since/);
  assert.deepEqual(await r.counts(), { [KEY]: 1 }, "kept");
  assert.ok(calls.every(c => !/mutation/.test(c.query)));
  await r.act({ key: KEY, op: "submit", event: "comment" }, DEVELOPER);
  assert.match(calls.filter(c => /mutation/.test(c.query))[0]!.query, /event: COMMENT \}/);
});

test("your own PR: Comment only, in GitHub's words; a failure keeps everything and quotes GitHub", async t => {
  const dir = await tempDir(t, "pr-review-");
  const calls: Call[] = [];
  const r = reviews(dir, { calls, mine: true, fail: "Something went wrong while executing your query." });
  await r.act({ key: KEY, op: "add", quote: q("Logs each try"), body: "Note to self." }, DEVELOPER);
  await assert.rejects(r.act({ key: KEY, op: "submit", event: "approve" }, DEVELOPER), /You can't approve your own pull request/);
  await assert.rejects(r.act({ key: KEY, op: "submit", event: "comment" }, DEVELOPER), /GitHub didn't take the review: Something went wrong/);
  assert.deepEqual(await r.counts(), { [KEY]: 1 });
  assert.equal(reviewRefusal({ key: KEY, event: "comment", mine: false, open: true, pinned: "a", head: "a", comments: 0, onGithub: 0, summary: " " }), "Write a comment or a summary first.");
  assert.equal(reviewRefusal({ key: "gitlab.example.com/acme/app#4", event: "comment", mine: false, open: true, pinned: "", head: "", comments: 1, onGithub: 0, summary: "" })?.includes("GitLab"), true);
});

test("a review started on github.com goes along: submitPullRequestReview on it, with its words", async t => {
  const dir = await tempDir(t, "pr-review-");
  const calls: Call[] = [];
  const r = reviews(dir, { calls, pending: { id: "PRR_pending", body: "From the diff view.", comments: 3 } });
  await r.act({ key: KEY, op: "add", quote: q("Logs each try"), body: "Which log?" }, DEVELOPER);
  const plan = await r.plan({ key: KEY, op: "submit", event: "comment" }, DEVELOPER);
  assert.equal(plan.onGithub, 3);
  const out = await r.act({ key: KEY, op: "submit", event: "comment" }, DEVELOPER);
  const w = calls.filter(c => /mutation/.test(c.query));
  assert.equal(w.length, 1);
  assert.match(w[0]!.query, /submitPullRequestReview/);
  assert.equal(w[0]!.variables.review, "PRR_pending");
  assert.equal(w[0]!.variables.body, "From the diff view.\n\n---\n\n> Logs each try\n\nWhich log?");
  assert.equal(out.sent!.comments, 4);
});

test("pr_review: the plan shows the exact body and writes nothing; an agent quotes the description as written and follows Review comments", async t => {
  const dir = await tempDir(t, "pr-review-");
  const calls: Call[] = [];
  const agent = agentActor("agent-7", "Reviewer");
  const r = reviews(dir, { calls });
  const bad = await r.plan({ key: KEY, op: "add", quote: { exact: "Retries forever", prefix: "", suffix: "" }, body: "x" }, agent);
  assert.match(bad.refused ?? "", /isn't in the description/);
  await assert.rejects(r.act({ key: KEY, op: "add", quote: { exact: "Retries forever", prefix: "", suffix: "" }, body: "x" }, agent), /isn't in the description/);
  const good = await r.plan({ key: KEY, op: "add", quote: { exact: "Gives up after 48 tries", prefix: "", suffix: "" }, body: "Why 48?" }, agent);
  assert.equal(good.refused, null);
  const added = await r.act({ key: KEY, op: "add", quote: { exact: "Gives up after 48 tries", prefix: "", suffix: "" }, body: "Why 48?" }, agent);
  assert.equal(added.review.comments[0]!.by, "agent:agent-7", "audited");
  assert.equal(added.review.comments[0]!.byName, "Reviewer");
  assert.ok(added.review.comments[0]!.quote.prefix.length > 0, "the agent's quote gets its context from the description");
  const plan = await r.plan({ key: KEY, op: "submit", event: "request_changes", summary: "One question." }, agent);
  assert.equal(plan.body, "One question.\n\n---\n\n> Gives up after 48 tries\n\nWhy 48?");
  assert.equal(plan.refused, null);
  assert.ok(calls.every(c => !/mutation/.test(c.query)), "a plan writes nothing");

  const fixOnly = reviews(dir, { calls: [], reviewComments: () => "fix" });
  assert.match((await fixOnly.plan({ key: KEY, op: "submit", event: "comment" }, agent)).refused ?? "", /Review comments/);
  await assert.rejects(fixOnly.act({ key: KEY, op: "submit", event: "comment" }, agent), /Review comments/);
  await fixOnly.act({ key: KEY, op: "add", quote: q("Logs each try"), body: "Mine." }, DEVELOPER);
});

const pr = (o: Partial<InboxPr> = {}): InboxPr => ({
  repo: "example/app", number: 2210, title: "Retry failed webhooks", url: "https://github.com/example/app/pull/2210", author: { login: "dana-lee", name: "Dana Lee" }, state: "OPEN", draft: false,
  baseRef: "main", headRef: "dana/retries", headSha: "abc1234", pushedAt: NOW - 3_600_000, updatedAt: NOW - 60_000, additions: 40, deletions: 3, files: 2,
  threads: { resolved: 0, total: 0, fromOthers: false }, reviewers: [{ login: "kai-dev", state: "waiting" }], requested: "you", yourReview: null,
  decision: "required", checks: { state: "passed", passed: 3, failed: 0, running: 0, failedNames: [] }, mergeable: "clean", canMerge: true, autoMerge: false, inQueue: false,
  ...o,
});

test("unsent-comments-never-go-behind-your-back: Approve skips a PR with unsent comments and says why; its row reads Submit review · N", () => {
  const inbox = buildInbox({ prs: [pr(), pr({ number: 2211, headSha: "fff" })], logins: ["kai-dev"], now: NOW, reviews: { [KEY]: 2 } });
  const row = inbox.rows.get(KEY)!;
  assert.equal(row.reviewing, 2);
  assert.deepEqual(row.primary, { action: "approve", label: submitLabel(2) });
  const plan = batchPlan("approve", [KEY, "example/app#2211"], inbox);
  assert.deepEqual(plan.runs.map(r => r.key), ["example/app#2211"]);
  assert.deepEqual(plan.refused, [{ key: KEY, why: unsentWhy(2) }]);
  assert.equal(unsentWhy(2), "has 2 comments not sent");
  assert.equal(buildInbox({ prs: [pr()], logins: ["kai-dev"], now: NOW }).rows.get(KEY)!.primary!.label, "Approve", "nothing written: Approve as before");
});
