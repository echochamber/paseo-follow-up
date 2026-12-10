// Invariant 395, `add-reviewers-is-one-click-everywhere` (2026-12-10). The developer: "make sure the pull requests is
// integrated to follow-up where it can, for example for PRs with no reviewers assigned, make sure I can add (and bulk
// add) reviewers in one click". The page's Add reviewers sent no names, so the worker asked the saved list, and a
// repository with none failed ("No reviewers set"). Now every row on No reviewers yet knows whom its click asks and
// where they came from, and a selection or the whole section asks each PR's own people in one click.
// Invented data only: people, repositories, numbers and titles are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewerPreset, presetWords, type LastAsked } from "../shared/reviewer-preset";
import { batchOf, batchPlan, buildInbox, inboxForAgent, sectionAsks, type InboxPr, type PrInboxView } from "../shared/pr-inbox";
import { emptyReviewerConfig, type ReviewerConfig } from "../shared/reviewers";
import { lastAskedFromHistory } from "../server/reviewer-config";
import type { State } from "../shared/model";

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
    mergeable: "blocked", canMerge: true, autoMerge: false, inQueue: false,
    ...o,
  };
}
const cfg = (patch: Partial<ReviewerConfig> = {}): ReviewerConfig => ({ ...emptyReviewerConfig(), ...patch });
const bare = pr({ number: 3101 });
const reviewed = pr({ number: 3090, updatedAt: NOW - 20 * H, reviewers: [{ login: "rin-q", name: "Rin Quill", state: "approved" }, { login: "lint-bot", bot: true, state: "commented" }, { login: "@example/web", team: true, state: "waiting" }] });
const newer = pr({ number: 3095, updatedAt: NOW - 4 * H, reviewers: [{ login: "sol-v", name: "Sol Vance", state: "waiting" }] });
const theirs = pr({ number: 3099, author: { login: "dee-o", name: "Dee Oak" }, updatedAt: NOW - H, reviewers: [{ login: "ivo-p", state: "approved" }] });
const otherRepo = pr({ number: 77, repo: "example/site", url: "https://github.com/example/site/pull/77", updatedAt: NOW - H, reviewers: [{ login: "ada-l", state: "approved" }] });

test("add-reviewers-is-one-click-everywhere: whom a click asks, in order: the saved list, the default, then who was last asked on the repository", () => {
  const prs = [bare, reviewed, newer, theirs, otherRepo];
  const saved = cfg({ repos: { "example/app": [{ login: "noa-b", name: "Noa Birch" }] }, defaults: [{ login: "dev-lead", name: null }] });
  assert.deepEqual(reviewerPreset({ pr: bare, prs, logins: ME, config: saved }), { reviewers: [{ login: "noa-b", name: "Noa Birch" }], from: "repo" });
  assert.deepEqual(reviewerPreset({ pr: bare, prs, logins: ME, config: cfg({ defaults: [{ login: "dev-lead", name: null }] }) }), { reviewers: [{ login: "dev-lead", name: null }], from: "default" });
  // Nothing saved: the people on the developer's newest other PR in the same repository (never someone else's PR,
  // never another repository, never a bot).
  assert.deepEqual(reviewerPreset({ pr: bare, prs, logins: ME, config: cfg() }), { reviewers: [{ login: "sol-v", name: "Sol Vance" }], from: "recent", key: "example/app#3095" });
  assert.deepEqual(reviewerPreset({ pr: bare, prs: [bare, reviewed], logins: ME, config: cfg() }), { reviewers: [{ login: "rin-q", name: "Rin Quill" }, { login: "example/web", name: null }], from: "recent", key: "example/app#3090" }, "a team is asked as org/team, a bot never");
  // Follow-up's own record of who it asked counts too, and the newer of the two wins.
  const lastAsked: LastAsked = { "example/app": { logins: ["ivo-p", "tess-m"], at: NOW - H, key: "example/app#3080" } };
  assert.deepEqual(reviewerPreset({ pr: bare, prs, logins: ME, config: cfg(), lastAsked }), { reviewers: [{ login: "ivo-p", name: null }, { login: "tess-m", name: null }], from: "recent", key: "example/app#3080" });
  assert.equal(reviewerPreset({ pr: bare, prs: [bare, theirs, otherRepo], logins: ME, config: cfg() }), null, "nobody to suggest: the click opens the picker");
  // The author never reviews their own PR, and the developer is never suggested to themselves.
  assert.equal(reviewerPreset({ pr: bare, prs: [bare], logins: ME, config: cfg({ repos: { "example/app": [{ login: "kai-dev", name: null }] } }) }), null);
  assert.deepEqual(reviewerPreset({ pr: bare, prs: [bare], logins: ME, config: cfg(), lastAsked: { "example/app": { logins: ["kai-dev", "rin-q"], at: NOW } } })?.reviewers, [{ login: "rin-q", name: null }]);
});

test("add-reviewers-is-one-click-everywhere: the row says whom it asks and where they came from; nobody makes it Pick reviewers…", () => {
  assert.equal(presetWords({ reviewers: [{ login: "noa-b", name: "Noa Birch" }], from: "repo" }), "Noa Birch, saved for this repository");
  assert.equal(presetWords({ reviewers: [{ login: "dev-lead", name: null }], from: "default" }), "dev-lead, your default reviewers");
  assert.equal(presetWords({ reviewers: [{ login: "sol-v", name: "Sol Vance" }, { login: "rin-q", name: "Rin Quill" }], from: "recent", key: "example/app#3095" }), "Sol Vance and Rin Quill, asked on #3095");
  const inbox = buildInbox({ prs: [bare, newer, pr({ number: 3102, repo: "example/site", url: "https://github.com/example/site/pull/3102" })], logins: ME, now: NOW, reviewers: cfg() });
  const row = inbox.rows.get("example/app#3101")!;
  assert.equal(row.section, "noreviewers");
  assert.deepEqual(row.preset?.reviewers.map(r => r.login), ["sol-v"]);
  assert.equal(row.word.text, "Sol Vance, asked on #3095");
  assert.deepEqual(row.primary, { action: "add_reviewers", label: "Add reviewers" });
  const none = inbox.rows.get("example/site#3102")!;
  assert.equal(none.preset, null);
  assert.deepEqual(none.primary, { action: "add_reviewers", label: "Pick reviewers…" }, "a row with nobody to ask opens the picker in one click");
  assert.equal(none.word.text, "Nobody to suggest yet");
});

test("add-reviewers-is-one-click-everywhere: a batch asks each PR its own people; the bar and the section offer it", () => {
  const app2 = pr({ number: 3102 });
  const site = pr({ number: 3103, repo: "example/site", url: "https://github.com/example/site/pull/3103" });
  const config = cfg({ repos: { "example/site": [{ login: "ada-l", name: "Ada Lowe" }] } });
  const inbox = buildInbox({ prs: [bare, app2, newer, site, pr({ number: 3104, repo: "example/docs", url: "https://github.com/example/docs/pull/3104" })], logins: ME, now: NOW, reviewers: config });
  const plan = batchPlan("add_reviewers", ["example/app#3101", "example/site#3103", "example/docs#3104", "example/app#3095"], inbox);
  assert.deepEqual(plan.runs.map(r => [r.key, r.reviewers]), [["example/app#3101", ["sol-v"]], ["example/site#3103", ["ada-l"]]]);
  assert.deepEqual(plan.refused.map(r => [r.key, r.why]), [["example/docs#3104", "nobody to suggest: pick reviewers"], ["example/app#3095", "has reviewers"]]);
  // Picked reviewers still go to every PR as picked.
  assert.deepEqual(batchPlan("add_reviewers", ["example/app#3101", "example/docs#3104"], inbox, ["ivo-p"]).runs.map(r => r.reviewers), [["ivo-p"], ["ivo-p"]]);
  const bar = batchOf(["example/app#3101", "example/app#3102", "example/docs#3104"], inbox);
  const add = bar.find(b => b.action === "add_reviewers");
  assert.deepEqual(add && { label: add.label, keys: add.keys }, { label: "Add reviewers 2", keys: ["example/app#3101", "example/app#3102"] });
  // The section's own button: every row on No reviewers yet that has someone to ask.
  const section = inbox.sections.find(s => s.id === "noreviewers")!;
  assert.deepEqual(sectionAsks(section), ["example/app#3101", "example/app#3102", "example/site#3103"]);
});

test("add-reviewers-is-one-click-everywhere: pr_inbox shows agents whom add_reviewers would ask", () => {
  const v: PrInboxView = { prs: [bare, newer], logins: ME, seen: {}, sections: { custom: [], prefs: {} }, customKeys: {}, at: NOW, error: null, waitUntil: null, outcomes: {}, reviewers: cfg() };
  const row = inboxForAgent(v, NOW).sections.find(s => s.id === "noreviewers")!.prs[0]!;
  assert.deepEqual(row.addReviewers, { asks: ["sol-v"], from: "Sol Vance, asked on #3095" });
});

test("add-reviewers-is-one-click-everywhere: Follow-up's record of who it asked, newest per repository", () => {
  const state = { workspaces: [{ prActions: [
    { kind: "request_reviewers", state: "submitted", reviewers: ["rin-q"], prs: ["example/app#3001"], createdAt: "2026-03-01T10:00:00.000Z" },
    { kind: "request_reviewers", state: "submitted", reviewers: ["sol-v", "example/web"], prs: ["example/app#3002"], createdAt: "2026-03-05T10:00:00.000Z" },
    { kind: "request_reviewers", state: "failed", reviewers: ["ivo-p"], prs: ["example/app#3003"], createdAt: "2026-03-09T10:00:00.000Z" },
    { kind: "merge", state: "submitted", prs: ["example/site#9"], createdAt: "2026-03-09T10:00:00.000Z" },
  ] }] } as unknown as State;
  assert.deepEqual(lastAskedFromHistory(state), { "example/app": { logins: ["sol-v", "example/web"], at: Date.parse("2026-03-05T10:00:00.000Z"), key: "example/app#3002" } });
});
