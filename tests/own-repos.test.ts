import { testStore, tempDir } from "./support/store-temp-dir";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PrWorkflowStore, type Probe } from "../server/pr-workflow";
import { needsYou } from "../shared/attention";
import {
  agentMerges, agentMergesKey, anyNoReview, isOwnRepo, prWorkflowConfigSchema, repoShippingSummary, reviewOf, reviewRules, setHandedBackPrs,
  setPrWorkflowInputSchema, setReviewRules, type ReviewRules,
} from "../shared/pr-workflow";
import { emptyReviewerConfig, setReviewerConfig } from "../shared/reviewers";
import { defaultReviewHint } from "../shared/pr-workflow";
import { clock, pr, snapshot, workspace } from "./fixtures";

/**
 * 2026-12-05, the developer: every repository under their own GitHub account should let the agent merge by itself (No
 * review), work and org repositories unchanged. Doing it took one set_pr_workflow per repository (16 of them), and new
 * ones still started on Team review. The default's Review now has "No review in your own repos": a repository whose
 * owner is one of the developer's gh logins (a user account, so never an org) is No review unless it sets its own.
 * Opt-in: a config saved before it reads "team". Invariant a-no-review-repo-never-asks-for-review-or-merge.
 */
const probe: Probe = { gtInstalled: async () => false, signedIn: async () => false, initialised: async () => false };
const OWN: ReviewRules = { default: "own", logins: ["dana-dev"], repos: {} };
function fresh(t: { after: (fn: () => void) => void }, rules: Partial<ReviewRules> = {}) {
  setReviewRules({ default: "team", logins: [], repos: {}, ...rules }); setHandedBackPrs([]);
  setReviewerConfig({ ...emptyReviewerConfig(), repos: { "acme-org/app": [{ login: "reviewer", name: "Reviewer" }], "dana-dev/notes": [{ login: "reviewer", name: "Reviewer" }] } });
  t.after(() => { setReviewRules({ default: "team", logins: [], repos: {} }); setHandedBackPrs([]); setReviewerConfig(emptyReviewerConfig()); });
}
const greenUnreviewed = (repo: string) => pr({ repo, snapshot: snapshot({ reviewers: { author: "agent-author", requested: [], teams: [], reviewed: [], complete: true }, prWorkflow: "github", mergeStateStatus: "CLEAN" }), registeredAgentId: "main-agent" });

test("own-repo detection: the owner is one of the developer's logins; an org repo, and a PR from your fork into an org's repo, stay Team review", () => {
  assert.equal(isOwnRepo("dana-dev/notes", ["dana-dev"]), true);
  assert.equal(isOwnRepo("Dana-Dev/Notes", ["dana-dev"]), true, "GitHub owners are case-insensitive");
  assert.equal(isOwnRepo("acme-org/app", ["dana-dev"]), false, "an org's repository is never your own");
  assert.equal(isOwnRepo("dana-devs/app", ["dana-dev"]), false, "the whole owner, not a prefix");
  // A fork under your account is your repository: PRs inside it are yours to merge.
  assert.deepEqual(reviewOf("dana-dev/upstream-tool", OWN), { mode: "none", from: "own" });
  // A PR from that fork into the upstream belongs to the upstream (a PR's repo is its base), an org's: Team review.
  assert.deepEqual(reviewOf("acme-org/upstream-tool", OWN), { mode: "team", from: "default" });
  // A second gh account counts too: every login is the developer's own.
  assert.deepEqual(reviewOf("dana-work/scratch", { ...OWN, logins: ["dana-dev", "dana-work"] }), { mode: "none", from: "own" });
  // No logins read (GitHub off): nothing is own, so nothing starts merging itself.
  assert.deepEqual(reviewOf("dana-dev/notes", { ...OWN, logins: [] }), { mode: "team", from: "default" });
});

test("a repository's own pick wins over the default, both ways", () => {
  assert.deepEqual(reviewOf("dana-dev/notes", { ...OWN, repos: { "dana-dev/notes": "team" } }), { mode: "team", from: "repo" });
  assert.deepEqual(reviewOf("acme-org/app", { ...OWN, repos: { "acme-org/app": "none" } }), { mode: "none", from: "repo" });
  assert.deepEqual(reviewOf("acme-org/app", { default: "none", logins: [], repos: { "acme-org/app": "team" } }), { mode: "team", from: "repo" });
  assert.deepEqual(reviewOf("acme-org/web", { default: "none", logins: [], repos: {} }), { mode: "none", from: "default" });
});

test("upgrade: a config saved before the setting reads Team review, so nobody's repositories start merging themselves", async t => {
  fresh(t, { logins: ["dana-dev"] });
  const old = { version: 1, default: "auto", reviewFix: { kind: "builtin" }, reviewComments: "reply", repos: { "dana-dev/notes": { workflow: "github" } } };
  assert.equal(prWorkflowConfigSchema.parse(old).review, "team");
  const dir = await tempDir(t, "own-repos-upgrade-");
  await writeFile(join(dir, "pr-workflow.json"), JSON.stringify(old));
  const store = testStore(PrWorkflowStore, dir, probe);
  await store.read();
  assert.equal(reviewRules().default, "team");
  assert.equal(agentMerges({ repo: "dana-dev/notes" }), false, "your own repository still asks, as before the update");
  assert.equal(anyNoReview(), false);
  const view = await store.view(["dana-dev/notes"]);
  assert.equal(view.review, "team");
  assert.deepEqual(view.repos.map(r => [r.review, r.reviewFrom, r.reviewSet]), [["team", "default", null]]);
});

test("No review in your own repos: a new repository follows it with no entry, Needs you asks nothing there, an org repo still asks", async t => {
  fresh(t);
  const dir = await tempDir(t, "own-repos-");
  const store = testStore(PrWorkflowStore, dir, probe);
  store.logins = async () => ["Dana-Dev"];
  await store.refreshLogins(1_000);
  await store.mutate(c => { c.review = "own"; });
  // A repository Follow-up has never seen: no per-repository entry, and it is No review at once.
  assert.equal(agentMerges({ repo: "dana-dev/brand-new" }), true);
  assert.equal(agentMergesKey("dana-dev/brand-new#7"), true, "the client's key lookup agrees");
  assert.equal(agentMerges({ repo: "dana-dev/brand-new", agentMerges: false }), false, "register_pr agentMerges false still hands a merge back");
  const own = workspace({ mainAgentId: "main-agent", prs: [greenUnreviewed("dana-dev/notes")] });
  const org = workspace({ mainAgentId: "main-agent", prs: [greenUnreviewed("acme-org/app")] });
  assert.deepEqual(needsYou(own, clock).map(i => i.kind), [], "your own repository asks for neither reviewers nor a merge");
  assert.ok(needsYou(org, clock).some(i => i.kind === "merge"), "an org repository asks as before");
  assert.equal(store.agentWorkflow("dana-dev/notes").noReview, true, "the agent is told it merges its own PR");
  assert.equal(store.agentWorkflow("acme-org/app").noReview, undefined);
  // Shipping PRs says why.
  const view = await store.view(["dana-dev/notes", "acme-org/app"]);
  assert.equal(view.review, "own"); assert.deepEqual(view.logins, ["dana-dev"]);
  const row = view.repos.find(r => r.repo === "dana-dev/notes")!;
  assert.deepEqual([row.review, row.reviewFrom, row.reviewSet], ["none", "own", null]);
  assert.match(repoShippingSummary(row), /No review \(your own repo\)/);
  assert.match(defaultReviewHint(view), /under your GitHub account\. Team review elsewhere\. Your account: dana-dev\./);
  // A per-repository Team review is kept and wins; the file says only what was set.
  await store.mutate(c => { c.repos["dana-dev/notes"] = { review: "team" }; });
  assert.equal(agentMerges({ repo: "dana-dev/notes" }), false);
  await store.flush();
  const saved = JSON.parse(await readFile(join(dir, "pr-workflow.json"), "utf8"));
  assert.equal(saved.review, "own"); assert.deepEqual(saved.repos, { "dana-dev/notes": { review: "team" } });
});

test("the logins never hold a reply: a hanging gh leaves the last logins and the view answers", async t => {
  fresh(t, { logins: ["dana-dev"] });
  const dir = await tempDir(t, "own-repos-hang-");
  const store = testStore(PrWorkflowStore, dir, probe);
  store.logins = () => new Promise<string[]>(() => undefined);
  const started = Date.now();
  await store.refreshLogins(50);
  const view = await store.view(["dana-dev/notes"]);
  assert.ok(Date.now() - started < 1_000, "neither the bounded start-up wait nor the view waited on gh");
  assert.deepEqual(view.logins, ["dana-dev"]);
});

test("set_pr_workflow takes the default's Review without a repository; \"own\" is only for the default", () => {
  assert.ok(setPrWorkflowInputSchema.safeParse({ review: "own" }).success);
  assert.ok(setPrWorkflowInputSchema.safeParse({ review: "none" }).success);
  assert.ok(setPrWorkflowInputSchema.safeParse({ repo: "dana-dev/notes", review: "team" }).success);
  assert.ok(!setPrWorkflowInputSchema.safeParse({ review: "mine" }).success);
});

test("the default's hint says when Follow-up can't tell whose repositories are yours", () => {
  assert.match(defaultReviewHint({ review: "own", logins: [] }), /hasn't read your GitHub login yet/);
  assert.equal(defaultReviewHint({ review: "team", logins: ["dana-dev"] }), "Follow-up asks you to add reviewers and to merge.");
});
