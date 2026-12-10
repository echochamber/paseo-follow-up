import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { tempDir, trackPersistence } from "./support/store-temp-dir";
import { checkedApi } from "./support/checked-graphql";
import { buildInbox, CUSTOM_MAX, EMPTY_SECTIONS, inboxForAgent, type InboxPr, type PrInboxView, type PrSections } from "../shared/pr-inbox";
import { applySectionOp, checkSection, checkSections, sectionId, sectionMenu, SECTION_MENU_ACTIONS } from "../shared/pr-sections";
import { ROW_ACTIONS } from "../shared/row-menu";
import { PrInbox, type PrInboxDeps } from "../server/pr-inbox";

// Invariant 375 (prs-sections-on-the-page). Invented data only: people, repositories, numbers and titles are made up.
const NOW = Date.parse("2026-03-10T12:00:00Z");
const H = 3_600_000;
const ME = ["kai-dev"];

function pr(o: Partial<InboxPr> & { number: number }): InboxPr {
  const repo = o.repo ?? "example/app";
  return {
    repo, title: `Change ${o.number}`, url: `https://github.com/${repo}/pull/${o.number}`,
    author: { login: "kai-dev", name: "Kai Doe" }, state: "OPEN", draft: false,
    baseRef: "main", headRef: `branch-${o.number}`, headSha: `sha${o.number}`,
    pushedAt: NOW - 5 * H, updatedAt: NOW - 3 * H, additions: 10, deletions: 2, files: 1,
    threads: { resolved: 0, total: 0, fromOthers: false }, reviewers: [], requested: null, yourReview: null,
    decision: "required", checks: { state: "passed", passed: 3, failed: 0, running: 0, failedNames: [] },
    mergeable: "clean", canMerge: true, autoMerge: false, inQueue: false,
    ...o,
  };
}

const two: PrSections = { custom: [{ id: "billing", name: "Billing", filter: "label:billing" }, { id: "release", name: "Release", filter: "base:release" }], prefs: {} };

test("Add section: a name and a filter, up to the cap, with plain refusals", () => {
  let s = applySectionOp(EMPTY_SECTIONS, { op: "add", name: "  Billing  ", filter: "repo:example/app   label:billing" });
  assert.deepEqual(s.custom, [{ id: "billing", name: "Billing", filter: "repo:example/app label:billing" }]);
  assert.throws(() => applySectionOp(s, { op: "add", name: "billing", filter: "author:dana" }), /already a section called billing/);
  assert.throws(() => applySectionOp(s, { op: "add", name: "Ready to merge", filter: "author:dana" }), /already a section/, "a built-in name too");
  assert.throws(() => applySectionOp(s, { op: "add", name: "Old", filter: "is:merged" }), /open pull requests/, "a filter that can never match is refused up front");
  assert.throws(() => applySectionOp(s, { op: "add", name: "Nothing", filter: "   " }), /Add a filter/);
  for (let i = 1; i < CUSTOM_MAX; i++) s = applySectionOp(s, { op: "add", name: `Team ${i}`, filter: `label:team-${i}` });
  assert.equal(s.custom.length, CUSTOM_MAX);
  assert.throws(() => applySectionOp(s, { op: "add", name: "One more", filter: "label:extra" }), /6 sections of your own/);
  assert.equal(sectionId("Billing", ["billing"]), "billing-2");
  assert.deepEqual(checkSection(EMPTY_SECTIONS, { name: "", filter: "x" }), { ok: false, field: "name", why: "Give the section a name." });
});

test("Rename, Edit filter, Move and Delete change only that section", () => {
  const renamed = applySectionOp(two, { op: "edit", id: "billing", name: "Payments" });
  assert.equal(renamed.custom[0]!.name, "Payments"); assert.equal(renamed.custom[0]!.id, "billing", "the id stays, so its prefs stay");
  assert.equal(applySectionOp(two, { op: "edit", id: "billing", name: "Billing" }).custom[0]!.name, "Billing", "keeping its own name is fine");
  assert.throws(() => applySectionOp(two, { op: "edit", id: "billing", name: "Release" }), /already a section/);
  assert.equal(applySectionOp(two, { op: "edit", id: "release", filter: "base:release-2" }).custom[1]!.filter, "base:release-2");
  assert.deepEqual(applySectionOp(two, { op: "move", id: "release", by: -1 }).custom.map(c => c.id), ["release", "billing"]);
  assert.equal(applySectionOp(two, { op: "move", id: "billing", by: -1 }), two, "the first can't move up");
  const withPref = applySectionOp(two, { op: "pref", id: "custom:billing", patch: { sort: "title" } });
  const gone = applySectionOp(withPref, { op: "delete", id: "billing" });
  assert.deepEqual(gone.custom.map(c => c.id), ["release"]);
  assert.equal(gone.prefs["custom:billing"], undefined, "its prefs go with it");
  assert.throws(() => applySectionOp(two, { op: "delete", id: "nope" }), /isn't there/);
});

test("the server checks a whole value by the same rules (the page and set_pr_sections)", () => {
  assert.throws(() => checkSections({ custom: [two.custom[0]!, { ...two.custom[1]!, name: "billing" }], prefs: {} }), /already a section/);
  assert.throws(() => checkSections({ custom: [two.custom[0]!, { ...two.custom[1]!, id: "billing" }], prefs: {} }), /same id/);
  assert.throws(() => checkSections({ custom: [{ id: "x", name: "X", filter: "is:closed" }], prefs: {} }), /open pull requests/);
  assert.deepEqual(checkSections(two), two);
});

test("the gear: every section's Sort, Start folded and Hide; a custom one's Rename, Edit filter, Move and Delete", () => {
  const inbox = buildInbox({ prs: [pr({ number: 4101 })], logins: ME, now: NOW, sections: two, customKeys: { billing: ["example/app#4101"], release: [] } });
  const built = inbox.sections.find(s => s.id === "ready")!;
  assert.deepEqual(sectionMenu(built, null).map(i => i.key), ["sort", "fold", "hide"]);
  const sort = sectionMenu(built, null)[0]!;
  assert.deepEqual(sort.children!.filter(c => c.current).map(c => c.arg), ["updated"], "the order in effect is marked");
  const billing = inbox.sections.find(s => s.id === "custom:billing")!;
  assert.deepEqual(sectionMenu(billing, { index: 0, of: 2 }).map(i => i.key), ["sort", "fold", "hide", "rename", "filter", "down", "delete"]);
  assert.deepEqual(sectionMenu(billing, { index: 1, of: 2 }).map(i => i.key), ["sort", "fold", "hide", "rename", "filter", "up", "delete"]);
  assert.match(sectionMenu(billing, { index: 0, of: 1 }).find(i => i.key === "delete")!.confirm!, /^Delete Billing\?/);
  for (const a of SECTION_MENU_ACTIONS) assert.equal((ROW_ACTIONS[a] as { tool?: string }).tool, "set_pr_sections", `${a} is set_pr_sections for an agent`);
});

test("a filter GitHub refused says so on its card and to agents, never an empty card", () => {
  const prs = [pr({ number: 4101 })];
  const inbox = buildInbox({ prs, logins: ME, now: NOW, sections: two, customKeys: { release: [] }, customErrors: { billing: "The listed users cannot be searched." } });
  const billing = inbox.sections.find(s => s.id === "custom:billing")!;
  assert.equal(billing.filterError, "The listed users cannot be searched.");
  assert.equal(inbox.sections.find(s => s.id === "custom:release")!.filterError, undefined);
  assert.equal(inbox.sections.find(s => s.id === "custom:release")!.reading, undefined, "searched and empty");
  const fresh = buildInbox({ prs, logins: ME, now: NOW, sections: two, customKeys: {} });
  assert.equal(fresh.sections.find(s => s.id === "custom:release")!.reading, true, "not searched yet reads as searching");
  const view: PrInboxView = { prs, logins: ME, seen: {}, sections: two, customKeys: { release: [] }, customErrors: { billing: "The listed users cannot be searched." }, at: NOW, error: null, waitUntil: null, outcomes: {} };
  const agent = inboxForAgent(view, NOW);
  const b = agent.sections.find(s => s.id === "custom:billing") as Record<string, unknown> | undefined;
  assert.ok(b, "an agent sees the refused section too");
  assert.equal(b!.filterError, "The listed users cannot be searched.");
  assert.equal(b!.filter, "label:billing");
});

const node = (number: number) => ({
  number, title: `Change ${number}`, url: `https://github.com/example/app/pull/${number}`, state: "OPEN", isDraft: false,
  updatedAt: "2026-03-10T09:00:00Z", additions: 4, deletions: 1, changedFiles: 1, baseRefName: "main", headRefName: `b-${number}`, headRefOid: `sha${number}`,
  author: { login: "kai-dev", name: "Kai Doe" }, repository: { nameWithOwner: "example/app", viewerPermission: "WRITE" },
  reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "BLOCKED", mergeable: "MERGEABLE", isInMergeQueue: false, autoMergeRequest: null,
  commits: { nodes: [] }, reviewRequests: { nodes: [] }, latestReviews: { nodes: [] }, reviewThreads: { totalCount: 0, nodes: [] }, labels: { nodes: [] },
});

test("the server reads a refused alias as that section's error, and the rest of the page as usual", async t => {
  const dir = await tempDir(t, "pr-sections-");
  const reply = { data: {
    viewer: { login: "kai-dev" }, rateLimit: { remaining: 4990, limit: 5000, cost: 2, resetAt: "2026-03-10T13:00:00Z" },
    open: { nodes: [node(4101), node(4102)] }, merged: { nodes: [] }, requested: { nodes: [] },
    c0: null, c1: { nodes: [{ number: 4102, repository: { nameWithOwner: "example/app" } }] },
  }, errors: [{ type: "INVALID_SEARCH", path: ["c0"], message: "The listed users cannot be searched either because the users do not exist or you do not have permission to view the users." }] };
  const d: PrInboxDeps = {
    dir, now: () => NOW, on: () => true, workspaceOf: async () => null,
    repoApi: checkedApi({ graphql: async () => ({ data: {} }) }),
    api: checkedApi({ accounts: async () => ["kai-dev"], graphqlAs: async () => reply }),
    act: async () => ({ state: "submitted", result: "ok" }),
  } as PrInboxDeps;
  const inbox = trackPersistence(dir, new PrInbox(d));
  await inbox.setSections({ custom: [{ id: "dana", name: "Dana's", filter: "author:dana-nope" }, two.custom[1]!], prefs: {} });
  const v = await inbox.read({ wait: true, fresh: true });
  assert.equal(v.error, null, "one refused filter is not the page's error");
  assert.equal(v.prs.length, 2);
  assert.match(v.customErrors?.dana ?? "", /cannot be searched/);
  assert.deepEqual(v.customKeys.release, ["example/app#4102"]);
  assert.equal(v.customKeys.dana, undefined);
  await assert.rejects(inbox.setSections({ custom: [{ id: "x", name: "Drafts", filter: "label:x" }], prefs: {} }), /already a section/, "the server refuses what the page refuses");
});

test("a new filter reads again at once and the page keeps its last read time, never \"Not read yet\" (fu-378)", async t => {
  const dir = await tempDir(t, "pr-sections-");
  let now = NOW; let searches = 0;
  const reply = () => { searches++; return { data: {
    viewer: { login: "kai-dev" }, rateLimit: { remaining: 4990, limit: 5000, cost: 2, resetAt: "2026-03-10T13:00:00Z" },
    open: { nodes: [node(4101)] }, merged: { nodes: [] }, requested: { nodes: [] }, c0: { nodes: [] },
  } }; };
  const d = {
    dir, now: () => now, on: () => true, workspaceOf: async () => null,
    repoApi: checkedApi({ graphql: async () => ({ data: {} }) }),
    api: checkedApi({ accounts: async () => ["kai-dev"], graphqlAs: async () => reply() }),
    act: async () => ({ state: "submitted", result: "ok" }),
  } as PrInboxDeps;
  const inbox = trackPersistence(dir, new PrInbox(d));
  const first = await inbox.read({ wait: true, fresh: true });
  const readAt = first.at;
  now += 60_000;
  await inbox.setSections({ custom: [{ id: "billing", name: "Billing", filter: "label:billing" }], prefs: {} });
  const v = await inbox.read({});
  assert.equal(v.at, readAt, "the last read's time stays until the new search lands");
  assert.equal(v.reading, true, "the new filter's search started on this read");
  const second = await inbox.read({ wait: true });
  assert.equal(searches, 2);
  // An action reads again too, the same way: the time stays until the read lands.
  now += 60_000;
  await inbox.batch("auto_merge", ["example/app#4101"]);
  const after = await inbox.read({});
  assert.ok(after.at !== null && after.at >= second.at!, `after an action the page still says when it last read, never "Not read yet": ${after.at}`);
  assert.equal(after.reading, true, "and it reads again");
});

test("the page draws Add section, the gear and the refusal (source)", async () => {
  const src = await readFile("client/prs.tsx", "utf8");
  assert.match(src, /Add section/);
  assert.match(src, /sectionMenu\(/, "the gear is sectionMenu, drawn by Home's RowMenu");
  assert.match(src, /filterError/);
  assert.doesNotMatch(src, /Change to \$\{SORTS/, "the Sort cycle folded into the gear");
  const actions = await readFile("client/row-actions.ts", "utf8");
  assert.match(actions, /export function runSectionAction/);
});
