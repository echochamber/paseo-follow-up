// Invariant 395, `add-reviewers-is-one-click-everywhere`, Home's half (2026-12-10). The Pull requests page's Add
// reviewers asks a preset (the saved list, the default, then who was last asked on the repository), but Home / Needs
// you's "Add reviewers to #N" read the saved lists only, so on a repository with none it named nobody and opened the
// picker, while the page named people for the same PR. Now both read one record, so they name the same people and say
// where a recent pick came from. With it, `canRequest`: GitHub lets Triage and up request reviews ("To request a review,
// you need write access"; the roles table gives it to Triage), so a row's Add reviewers follows that, not canMerge.
// Invented data only: people, repositories, numbers and titles are made up.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { testStore, tempDir } from "./support/store-temp-dir";
import { Store } from "../server/store";
import { PrActions } from "../server/pr-actions";
import { BrowserBridge } from "../server/browser-bridge";
import { askedFor, emptyReviewerConfig, lastAsked, noteAsked, setLastAsked, setReviewerConfig, splitReviewers, type ReviewerConfig } from "../shared/reviewers";
import { reviewersScope } from "../shared/reviewers-click";
import { needsYou } from "../shared/attention";
import { buildInbox, canAddReviewers, refuseWhy, type InboxPr } from "../shared/pr-inbox";
import { snapshot, pr, workspace, clock } from "./fixtures";

const cfg = (patch: Partial<ReviewerConfig> = {}): ReviewerConfig => ({ ...emptyReviewerConfig(), ...patch });
const open = (author = "kai-dev") => ({ author, requested: [] as string[], teams: [] as string[], reviewed: [] as string[], complete: true });
const reset = (t: TestContext) => t.after(() => { setReviewerConfig(emptyReviewerConfig()); setLastAsked({}); });
const RECORD = { "example/app": { logins: ["rin-q", "kai-dev", "sol-v", "ada-l", "ivo-p"], at: clock - 3_600_000, key: "example/app#3095" } };

test("add-reviewers-is-one-click-everywhere: Home asks the same preset as the page: saved, default, then who was last asked", t => {
  reset(t);
  setLastAsked(RECORD);
  // No saved list: the record, minus the author, at most three people, and it says where they came from.
  assert.deepEqual(askedFor("example/app", "kai-dev"), { reviewers: ["rin-q", "sol-v", "ada-l"].map(login => ({ login, name: null })), source: "recent", key: "example/app#3095" });
  assert.deepEqual(askedFor("Example/App", null).reviewers.length, 3, "repository keys ignore case");
  assert.deepEqual(askedFor("example/site", "kai-dev"), { reviewers: [], source: "none" }, "nobody asked there yet");
  // A saved list still wins, and the default before the record.
  setReviewerConfig(cfg({ defaults: [{ login: "dev-lead", name: "Dee Lead" }] }));
  assert.equal(askedFor("example/app", "kai-dev").source, "default");
  setReviewerConfig(cfg({ repos: { "example/app": [{ login: "noa-b", name: "Noa Birch" }] } }));
  assert.equal(askedFor("example/app", "kai-dev").source, "repo");
});

test("add-reviewers-is-one-click-everywhere: noteAsked keeps the newest request per repository", t => {
  reset(t);
  setLastAsked(RECORD);
  noteAsked("example/app", ["old-one"], clock - 9_000_000, "example/app#3001");
  assert.deepEqual(lastAsked()["example/app"]!.logins[0], "rin-q", "an older request never replaces a newer one");
  noteAsked("Example/App", ["mia-t"], clock, "example/app#3110");
  assert.deepEqual(lastAsked()["example/app"], { logins: ["mia-t"], at: clock, key: "example/app#3110" });
});

test("add-reviewers-is-one-click-everywhere: a Needs-you row names the recent people and where from, and its click asks them", t => {
  reset(t);
  setLastAsked(RECORD);
  const p = pr({ key: "example/app#3101", number: 3101, snapshot: snapshot({ title: "Validate webhook URLs on save", reviewDecision: "REVIEW_REQUIRED", reviewers: open() }) });
  const scope = reviewersScope(p)!;
  assert.deepEqual(scope.logins, ["rin-q", "sol-v", "ada-l"]);
  assert.equal(scope.from, "asked on #3095");
  const item = needsYou(workspace({ prs: [p] }), clock).find(i => i.kind === "reviewers");
  assert.ok(item && item.kind === "reviewers", "the PR asks for reviewers");
  assert.deepEqual(item.suggested, ["rin-q", "sol-v", "ada-l"], "the row names whom its click asks");
  assert.equal(item.title, "Add reviewers to #3101: rin-q, sol-v and ada-l, asked on #3095");
});

async function actions(t: TestContext) {
  const store = testStore(Store, await tempDir(t, "follow-home-preset-"));
  let current = snapshot({ reviewers: open() });
  await store.mutate(s => { s.workspaces = [workspace({ prs: [pr({ snapshot: current })] })]; });
  const writes: string[][] = [];
  const github = { observe: async () => new Map([["example/app#1", { snapshot: structuredClone(current), error: null }]]),
    requestReviewers: async (_: unknown, logins: string[]) => { writes.push(logins); const { users, teams } = splitReviewers(logins); current = { ...current, reviewers: { ...current.reviewers!, requested: users, teams } }; } };
  const a = new PrActions(store, github, { merge: async () => { throw Error("Unexpected merge"); }, invalidate() {} }, new BrowserBridge(), () => clock);
  t.after(() => a.close());
  return { actions: a, writes };
}

test("add-reviewers-is-one-click-everywhere: Home's click with no saved list asks the record instead of failing, and records what it asked", async t => {
  reset(t);
  setLastAsked({ "example/app": { logins: ["rin-q", "sol-v"], at: clock - 3_600_000, key: "example/app#3095" } });
  const f = await actions(t);
  const reply = await f.actions.requestReviewers("workspace", "example/app#1");
  assert.equal(reply.state, "submitted", reply.result);
  assert.deepEqual(f.writes, [["rin-q", "sol-v"]]);
  assert.deepEqual(lastAsked()["example/app"], { logins: ["rin-q", "sol-v"], at: clock, key: "example/app#1" });
});

const NOW = Date.parse("2026-03-10T12:00:00Z");
function inboxPr(o: Partial<InboxPr> & { number: number }): InboxPr {
  return {
    repo: "example/app", title: `Change ${o.number}`, url: `https://github.com/example/app/pull/${o.number}`,
    author: { login: "kai-dev", name: "Kai Doe" }, state: "OPEN", draft: false,
    baseRef: "main", headRef: `branch-${o.number}`, headSha: `sha${o.number}`,
    pushedAt: NOW - 5 * 3_600_000, updatedAt: NOW - 3 * 3_600_000, additions: 10, deletions: 2, files: 1,
    threads: { resolved: 0, total: 0, fromOthers: false }, reviewers: [], requested: null, yourReview: null,
    decision: "required", checks: { state: "passed", passed: 3, failed: 0, running: 0, failedNames: [] },
    mergeable: "blocked", canMerge: false, autoMerge: false, inQueue: false,
    ...o,
  };
}

test("add-reviewers-is-one-click-everywhere: Triage can request reviews without merge rights; Read can't", () => {
  const config = cfg({ defaults: [{ login: "dev-lead", name: null }] });
  const triage = inboxPr({ number: 4101, canRequest: true });
  const read = inboxPr({ number: 4102, canRequest: false });
  const inbox = buildInbox({ prs: [triage, read], logins: ["kai-dev"], now: NOW, reviewers: config });
  const t = inbox.rows.get("example/app#4101")!, r = inbox.rows.get("example/app#4102")!;
  assert.equal(t.section, "noreviewers");
  assert.equal(t.primary?.action, "add_reviewers", "Triage: the row offers Add reviewers");
  assert.equal(refuseWhy("add_reviewers", t), null);
  assert.notEqual(r.primary?.action, "add_reviewers", "Read: GitHub would refuse it, so no button");
  assert.equal(refuseWhy("add_reviewers", r), "can't request reviews here");
  assert.deepEqual([canAddReviewers(t), canAddReviewers(r)], [true, false], "the pane's Add follows the same rule");
  assert.equal(r.word?.text, "Only maintainers can add reviewers here");
  // An older read without canRequest keeps canMerge's answer.
  const old = buildInbox({ prs: [inboxPr({ number: 4103, canMerge: true })], logins: ["kai-dev"], now: NOW, reviewers: config }).rows.get("example/app#4103")!;
  assert.equal(refuseWhy("add_reviewers", old), null);
});
