import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LISTED_FORGES, SECTION_IDS, SECTION_NAV, batchOf, bodyMarkdown, inboxForAgent, pageNoun, refuseWhy, batchPlan, buildInbox, checksGlyph, COLUMNS, columnsFor, countLine, pageColumns, mergeGlyph, mergeState, paneFacts, reviewersBesideWords, reviewGlyph, rowLabel, sectionOf,
  type InboxPr, type SectionId,
} from "../shared/pr-inbox";

// Invented data only: people, repositories, numbers and titles are made up.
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
    mergeable: "clean", canMerge: true, autoMerge: false, inQueue: false,
    ...o,
  };
}

const someone = { login: "rin-q", name: "Rin Quill" };
const grid: InboxPr[] = [];
for (const mine of [true, false]) for (const draft of [false, true]) for (const decision of ["approved", "changes", "required", "none"] as const)
  for (const checks of ["passed", "failed", "running", "none"] as const) for (const mergeable of ["clean", "conflicts", "behind", "blocked"] as const)
    // A review since the push in every state the developer can leave one (the pane's submit too, invariant 384).
    for (const requested of [null, "you", "@example/web"]) for (const reviewed of [null, "approved", "changes", "commented"] as const) {
      const n = 100 + grid.length;
      grid.push(pr({ number: n, author: mine ? { login: "kai-dev", name: "Kai Doe" } : someone, draft, decision, mergeable, requested,
        checks: { state: checks, passed: 1, failed: checks === "failed" ? 1 : 0, running: checks === "running" ? 1 : 0, failedNames: checks === "failed" ? ["unit"] : [] },
        reviewers: requested ? [{ login: "kai-dev", state: reviewed ?? "waiting" }] : [], yourReview: reviewed ? { state: reviewed, at: NOW - H } : null,
        threads: { resolved: n % 3, total: n % 4, fromOthers: n % 2 === 0 } }));
    }

test("a-pr-sits-in-one-section: every open PR is in at most one built-in section, and All lists each once", () => {
  const inbox = buildInbox({ prs: grid, logins: ME, now: NOW });
  const seen = new Map<string, SectionId>();
  for (const s of inbox.sections) {
    if (!SECTION_IDS.includes(s.id as SectionId)) continue;
    for (const r of s.rows) {
      assert.ok(!seen.has(r.key), `${r.key} is in ${seen.get(r.key)} and ${s.id}`);
      seen.set(r.key, s.id as SectionId);
    }
  }
  // Every PR of the developer's own is somewhere; someone else's only when it asks for the developer.
  for (const p of grid.filter(p => p.author.login === "kai-dev")) assert.ok(seen.has(`${p.repo}#${p.number}`), `#${p.number} of the developer's own is in no section`);
  // Someone else's ready PR that asked the developer is always somewhere: Needs your review until reviewed since the
  // push or met (invariant 399), then Waiting for author, never nowhere.
  for (const p of grid.filter(p => p.author.login !== "kai-dev" && p.requested && !p.draft)) assert.ok(seen.has(`${p.repo}#${p.number}`), `#${p.number} asked the developer and is in no section`);
  const all = inbox.sections.find(s => s.id === "all")!;
  assert.equal(new Set(all.rows.map(r => r.key)).size, all.rows.length, "All lists each open PR once");
  assert.equal(all.count, [...seen.keys()].filter(k => inbox.rows.get(k)!.pr.state === "OPEN").length);
});

test("a stack sits whole in its lowest open PR's section, base first, and each row keeps its own word", () => {
  const base = pr({ number: 2141, decision: "approved", headRef: "a" });
  const mid = pr({ number: 2142, decision: "approved", baseRef: "a", headRef: "b" });
  const top = pr({ number: 2143, decision: "required", baseRef: "b", headRef: "c" });
  const inbox = buildInbox({ prs: [top, base, mid], logins: ME, now: NOW });
  const ready = inbox.sections.find(s => s.id === "ready")!;
  assert.deepEqual(ready.rows.map(r => r.pr.number), [2141, 2142, 2143]);
  assert.equal(ready.rows[1]!.word.text, "Ready · after #2141");
  assert.deepEqual(ready.rows[2]!.stack, { at: 3, of: 3, id: "example/app#2141" });
  assert.equal(ready.rows[1]!.primary?.label, "Merge 2", "Merge names its scope");
});

test("a stacked PR's word is its own state: Ready · after #N only when it is approved, never green over a review it still needs", () => {
  const base = pr({ number: 2220, decision: "approved", headRef: "a" });
  const asked = pr({ number: 2221, decision: "required", baseRef: "a", headRef: "b", reviewers: [{ login: "dana-l", state: "waiting" }] });
  const changes = pr({ number: 2222, decision: "changes", baseRef: "b", headRef: "c" });
  const failing = pr({ number: 2223, decision: "approved", baseRef: "c", headRef: "d", checks: { state: "failed", passed: 1, failed: 1, running: 0, failedNames: ["unit"] } });
  const inbox = buildInbox({ prs: [base, asked, changes, failing], logins: ME, now: NOW });
  const word = (n: number) => inbox.rows.get(`example/app#${n}`)!.word;
  assert.equal(inbox.rows.get("example/app#2221")!.section, "ready", "the stack sits whole in its base's section");
  assert.deepEqual(word(2221), { text: "Needs review · after #2220", tone: "muted" });
  assert.equal(inbox.rows.get("example/app#2222")!.section, "returned", "changes requested leaves for Returned to you");
  assert.deepEqual(word(2223), { text: "Checks failed · after #2222", tone: "danger" });
});

test("a stacked PR that still needs review offers no Merge and says its own blocker (never Merge 2 beside Blocked)", () => {
  const base = pr({ number: 2220, decision: "approved", headRef: "a" });
  const top = pr({ number: 2221, decision: "required", mergeable: "blocked", blockedBy: "Needs review", baseRef: "a", headRef: "b", reviewers: [{ login: "rin-q", state: "waiting" }] });
  const inbox = buildInbox({ prs: [base, top], logins: ME, now: NOW });
  const row = inbox.rows.get("example/app#2221")!;
  assert.equal(row.section, "ready", "it still sits with its stack");
  assert.equal(row.primary, null, "no Merge the batch would refuse");
  assert.equal(mergeState(row).text, "Review required from rin-q");
  assert.equal(inbox.rows.get("example/app#2220")!.primary?.label, "Merge", "the base merges on its own");
});

test("a section's columns drop the ones no row fills; stack and threads are never columns (they ride on the meta line)", () => {
  assert.deepEqual([...COLUMNS], ["unread", "author", "title", "reviewers", "status", "changes", "updated", "action"]);
  const inbox = buildInbox({ prs: [pr({ number: 7, author: someone, requested: "you" }), pr({ number: 8, author: someone, requested: "you" })], logins: ME, now: NOW });
  const review = inbox.sections.find(s => s.id === "review")!;
  const cols = columnsFor(review.rows);
  assert.ok(!cols.includes("reviewers"), "no PR in the section has reviewers");
  assert.ok(cols.includes("title") && cols.includes("status") && cols.includes("updated"), "title, status and updated always show");
  const stacked = buildInbox({ prs: [pr({ number: 1, headRef: "x", threads: { resolved: 1, total: 3, fromOthers: true } }), pr({ number: 2, baseRef: "x", headRef: "y" })], logins: ME, now: NOW });
  assert.deepEqual(columnsFor(stacked.all).filter(c => !["unread", "author", "title", "status", "changes", "updated", "action", "reviewers"].includes(c)), [], "a stack and threads add no column");
});

test("one column template for the page: a column one section fills sits in every visible section, and drops only when none fills it", () => {
  const inbox = buildInbox({ prs: [
    pr({ number: 7, author: someone, requested: "you" }),
    pr({ number: 1, headRef: "x", reviewers: [{ login: "dana", state: "approved" }], decision: "approved" }),
    pr({ number: 2, baseRef: "x", headRef: "y", reviewers: [{ login: "dana", state: "approved" }], decision: "approved" }),
  ], logins: ME, now: NOW });
  const shown = inbox.sections.filter(s => s.count && s.id !== "all");
  const review = shown.find(s => s.id === "review")!;
  assert.ok(!columnsFor(review.rows).includes("reviewers"), "the review section alone has no reviewers");
  const cols = pageColumns(shown);
  assert.ok(cols.includes("reviewers"), "another visible section's reviewers keep their column everywhere");
  assert.deepEqual(cols, [...cols].sort((a, b) => COLUMNS.indexOf(a) - COLUMNS.indexOf(b)), "in the one fixed order");
  const folded = shown.map(s => s.id === "review" ? s : { ...s, folded: true });
  assert.ok(!pageColumns(folded).includes("reviewers"), "a folded section's rows aren't drawn, so they keep no column");
});

test("each status glyph has its words, and the row label and the pane use the same words", () => {
  const p = pr({ number: 9, decision: "approved", mergeable: "conflicts", checks: { state: "failed", passed: 2, failed: 1, running: 0, failedNames: ["lint"] } });
  const inbox = buildInbox({ prs: [p], logins: ME, now: NOW });
  const row = inbox.rows.get("example/app#9")!;
  const glyphs = [checksGlyph(p), reviewGlyph(p), mergeGlyph(p)];
  for (const g of glyphs) assert.ok(g.words.length > 3, `${g.kind} has words`);
  const label = rowLabel(row, NOW);
  for (const g of glyphs) assert.ok(label.includes(g.words), `row label says "${g.words}"`);
  const facts = paneFacts(row);
  assert.equal(mergeState(row).text, "Conflicts with the base branch");
  assert.deepEqual(facts.map(f => f.words), glyphs.filter(g => g.what === "review").map(g => g.words), "the pane reads the glyphs' own words, less the one its head says and the checks its Checks block says (fu-378)");
});

test("the pane says a review decision once, with who", () => {
  const changes = pr({ number: 11, decision: "changes", mergeable: "blocked", blockedBy: "Changes requested", reviewers: [{ login: "dana-l", name: "Dana Lee", state: "changes" }, { login: "kai-dev", name: "Kai Doe", state: "waiting" }] });
  const approved = pr({ number: 12, decision: "approved", mergeable: "clean", reviewers: [{ login: "dana-l", name: "Dana Lee", state: "approved" }, { login: "rin-q", name: "Rin Quill", state: "approved" }] });
  const required = pr({ number: 13, decision: "required", mergeable: "blocked", blockedBy: "Needs review", checks: { state: "running", passed: 1, failed: 0, running: 1, failedNames: [] }, reviewers: [{ login: "kai-dev", name: "Kai Doe", state: "waiting" }] });
  const inbox = buildInbox({ prs: [changes, approved, required], logins: ME, now: NOW });
  const said = (n: number) => { const r = inbox.rows.get(`example/app#${n}`)!; return [mergeState(r).text, ...paneFacts(r).map(f => f.words)]; };
  const changesSaid = said(11);
  assert.equal(changesSaid[0], "Changes requested by Dana", "the head says it, with who");
  assert.equal(changesSaid.filter(w => /changes/i.test(w)).length, 1, `once: ${JSON.stringify(changesSaid)}`);
  assert.ok(!changesSaid.some(w => w.startsWith("Blocked")), "no Blocked that only repeats the review");
  assert.deepEqual(reviewersBesideWords(changes).map(r => r.login), ["kai-dev"], "the reviewers line names only the rest");
  const approvedSaid = said(12);
  assert.equal(approvedSaid.filter(w => /approved/i.test(w)).length, 1, `once: ${JSON.stringify(approvedSaid)}`);
  assert.ok(approvedSaid.includes("Approved by Dana and Rin"));
  assert.deepEqual(reviewersBesideWords(approved), []);
  const requiredSaid = said(13);
  assert.equal(requiredSaid.filter(w => /review/i.test(w)).length, 1, `once: ${JSON.stringify(requiredSaid)}`);
  // kai-dev is the developer (ME), so the line says "your review", never their own name (fu-378).
  assert.ok(requiredSaid.includes("Needs your review"), JSON.stringify(requiredSaid));
});

test("the section nav never needs to cut a name", () => {
  for (const id of [...SECTION_IDS, "all"] as const) assert.ok(SECTION_NAV[id].length <= 18, `${id}: "${SECTION_NAV[id]}" is too long for the 200 px column`);
  const line = countLine(buildInbox({ prs: grid, logins: ME, now: NOW }).sections);
  assert.ok(line.every(l => !l.text.includes("…")));
});

test("the batch bar counts what each action applies to and names what it refuses", () => {
  const base = pr({ number: 31, decision: "approved", headRef: "a" });
  const top = pr({ number: 32, decision: "approved", baseRef: "a", headRef: "b" });
  const theirs = pr({ number: 33, author: someone, requested: "you" });
  const failing = pr({ number: 34, checks: { state: "failed", passed: 0, failed: 1, running: 0, failedNames: ["unit"] } });
  const inbox = buildInbox({ prs: [base, top, theirs, failing], logins: ME, now: NOW });
  const bar = batchOf(["example/app#32", "example/app#33", "example/app#34"], inbox);
  const merge = bar.find(b => b.action === "merge")!;
  assert.deepEqual(merge.keys, ["example/app#32"]);
  assert.deepEqual(merge.first, ["example/app#31"], "a selected PR's unselected parent merges first");
  assert.equal(merge.label, "Merge 2");
  assert.ok(merge.refused.some(r => r.key === "example/app#33" && /someone else/.test(r.why)), "no Merge on someone else's PR");
  assert.ok(merge.refused.some(r => r.key === "example/app#34" && /checks failed/.test(r.why)));
  assert.deepEqual(bar.find(b => b.action === "approve")?.keys, ["example/app#33"]);
});

test("a batch plan pins each approval to the head the row showed and orders merges base first", () => {
  const base = pr({ number: 41, decision: "approved", headRef: "a", headSha: "aaa111" });
  const top = pr({ number: 42, decision: "approved", baseRef: "a", headRef: "b", headSha: "bbb222" });
  const theirs = pr({ number: 43, author: someone, requested: "you", headSha: "ccc333" });
  const inbox = buildInbox({ prs: [top, base, theirs], logins: ME, now: NOW });
  const approve = batchPlan("approve", ["example/app#43"], inbox);
  assert.deepEqual(approve.runs, [{ key: "example/app#43", head: "ccc333" }]);
  const merge = batchPlan("merge", ["example/app#42"], inbox);
  assert.deepEqual(merge.runs.map(r => r.key), ["example/app#41", "example/app#42"]);
  const refused = batchPlan("approve", ["example/app#41", "example/app#99"], inbox);
  assert.deepEqual(refused.runs, []);
  assert.deepEqual(refused.refused.map(r => r.key), ["example/app#41", "example/app#99"]);
});

test("sections follow the design's order of what a PR needs", () => {
  const S = (o: Partial<InboxPr>) => sectionOf(pr({ number: 1, ...o }), ME, NOW);
  assert.equal(S({ author: someone, requested: "you" }), "review");
  assert.equal(S({ author: someone, requested: "you", yourReview: { state: "approved", at: NOW } }), "author", "reviewed since the push: waits on its author");
  assert.equal(S({ decision: "changes" }), "returned");
  assert.equal(S({ decision: "approved" }), "ready");
  assert.equal(S({ decision: "approved", canMerge: false, reviewers: [{ login: "rin-q", state: "approved" }] }), "waiting", "a PR the developer can't merge never reads Ready");
  assert.equal(S({}), "noreviewers");
  assert.equal(S({ reviewers: [{ login: "rin-q", state: "waiting" }] }), "waiting");
  assert.equal(S({ draft: true }), "drafts");
  assert.equal(S({ autoMerge: true }), "merging");
  assert.equal(S({ state: "MERGED", mergedAt: NOW - H }), "merging");
  assert.equal(S({ state: "MERGED", mergedAt: NOW - 30 * H }), null);
});

test("the page's noun is changeNoun's, word for word: short is one change, shorts many", async () => {
  const { changeNoun } = await import("../shared/forge");
  const GL = "gitlab.acme.dev/team/app";
  assert.deepEqual(pageNoun(["example/app"]), changeNoun(["example/app"]));
  assert.deepEqual(pageNoun([GL]), changeNoun([GL]), "GitLab alone names the page");
  assert.deepEqual(pageNoun([GL], ["github"]), changeNoun([]), "a forge the page doesn't list never names it");
  assert.deepEqual({ short: pageNoun([]).short, shorts: pageNoun([]).shorts }, { short: "PR", shorts: "PRs" });
  assert.deepEqual({ short: pageNoun([GL]).short, shorts: pageNoun([GL]).shorts }, { short: "MR", shorts: "MRs" });
});

test("one change's words come from its own repository: pageNoun names only the page", async () => {
  // pageNoun filters by the forges the page lists, so pageNoun([repo]) can name a GitLab merge request "PR" before
  // GitLab is listed. A single change's noun and site are changeNoun([repo]).
  const { readFile, readdir } = await import("node:fs/promises");
  const hits: string[] = [];
  for (const dir of ["shared", "server", "client"]) for (const f of await readdir(new URL(`../${dir}/`, import.meta.url))) {
    if (!/\.(ts|tsx|mts)$/.test(f)) continue;
    const src = await readFile(new URL(`../${dir}/${f}`, import.meta.url), "utf8");
    src.split("\n").forEach((l, i) => { if (/pageNoun\(\[[^\],]*\]\)/.test(l) && !/pageNoun\(\[\]\)/.test(l)) hits.push(`${dir}/${f}:${i + 1}`); });
  }
  assert.deepEqual(hits, [], "a single change named by the page's noun");
});

test("a row and its pane name the row's own forge, never the page's", async () => {
  // A mixed page reads GitHub's words, but a merge request's "Open on" is GitLab. Every component handed a row names
  // where it lives from that row's repository (changeNoun([repo]).site), never from the page's noun.
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../client/prs.tsx", import.meta.url), "utf8");
  const parts = src.split(/\n(?=(?:export )?function )/);
  const leaks = parts.filter(f => /^(?:export )?function \w+\([^)]*\brow\b/.test(f) && /inbox\.noun\.site/.test(f)).map(f => f.slice(0, 60));
  assert.deepEqual(leaks, [], "a row component names its site by the page's noun");
});

test("a PR body's HTML reads as Markdown: images become images, other tags keep their words", () => {
  const body = 'Fixes the retry.<!-- template -->\n<img width="400" alt="the new screen" src="https://github.com/user-attachments/assets/1234">\n<details><summary>Logs</summary>line one<br>line two</details>';
  assert.equal(bodyMarkdown(body), "Fixes the retry.\n![the new screen](https://github.com/user-attachments/assets/1234)\n<details><summary>Logs</summary>line one\nline two</details>", "<details> stays for the parser's fold (invariant 374)");
  assert.equal(bodyMarkdown("<img src='x.png'>"), "![Image](x.png)");
});

test("the page's noun follows the repositories it lists: GitLab alone reads merge requests", async () => {
  const GL = "gitlab.acme.dev/team/app";
  assert.deepEqual(LISTED_FORGES, ["github", "gitlab"], "GitLab merge requests are listed (invariant 347)");
  const mrs = [pr({ number: 41, repo: GL, url: `https://gitlab.acme.dev/team/app/-/merge_requests/41`, author: someone, requested: "you", reviewers: [{ login: "kai-dev", state: "waiting" }] })];
  assert.equal(buildInbox({ prs: mrs, logins: ME, now: NOW }).noun.Many, "Merge requests");
  const n = pageNoun([GL]);
  assert.deepEqual({ Many: n.Many, many: n.many, one: n.one, short: n.short, shorts: n.shorts, site: n.site },
    { Many: "Merge requests", many: "merge requests", one: "merge request", short: "MR", shorts: "MRs", site: "GitLab" });
  assert.equal(pageNoun([GL], ["github"]).site, "GitHub", "a forge the page doesn't list never names it");
  assert.equal(pageNoun([GL, "example/app"]).Many, "Pull requests", "mixed reads GitHub's");
  assert.equal(pageNoun([]).Many, "Pull requests", "before any read: GitHub's words");
  const agent = inboxForAgent({ prs: mrs, logins: ME, seen: {}, sections: { custom: [], prefs: {} }, customKeys: {}, at: NOW, error: null, waitUntil: NOW + H, outcomes: {} }, NOW);
  assert.equal(agent.noun, "Merge requests");
  assert.match(agent.githubWait!, /^GitHub limit low/);
  // A refusal names the change by its own forge.
  const row = buildInbox({ prs: [pr({ number: 42, author: someone, requested: "you", reviewers: [{ login: "kai-dev", state: "waiting" }] })], logins: ME, now: NOW }).rows.get("example/app#42")!;
  assert.equal(refuseWhy("merge", row), "someone else's PR");
  assert.equal(refuseWhy("merge", buildInbox({ prs: mrs, logins: ME, now: NOW }).rows.get(`${GL}#41`)!), "someone else's MR");
  // The page's own copy carries no fixed noun: every one comes from the page's noun (pageNoun).
  const { readFile } = await import("node:fs/promises");
  for (const file of ["client/prs.tsx", "client/prs-entry.tsx"]) {
    const src = await readFile(new URL(`../${file}`, import.meta.url), "utf8");
    const fixed = src.split("\n").map((l, i) => [i + 1, l] as const)
      .filter(([, l]) => !/^\s*(\/\/|\*|\/\*)/.test(l) && /(["`>])[^"`<]*\b(PRs?|MRs?|[Pp]ull requests?|[Mm]erge requests?|GitLab|GitHub)\b/.test(l))
      // Settings name the feature (the settings index reads static labels). The meta line's wait is GitHub's search
      // reserve and its unnamed error GitHub's (a GitLab host's error names its host), so those two name GitHub.
      .filter(([, l]) => !/PRS_NAME = "Pull requests"|SettingsSection title="Pull requests"|`GitHub limit low · |`Couldn't read GitHub: /.test(l));
    assert.deepEqual(fixed, [], `${file} names a change without the page's noun`);
  }
});

test("a PR key's example is a real key: the taught example and the dry run's call both pass validation", async () => {
  const { exampleArgs } = await import("../server/mcp.mjs");
  const { parsePrKey } = await import("../shared/forge");
  const keys = (a: Record<string, unknown> | null) => [a?.key, ...((a?.keys as unknown[]) ?? [])].filter(k => k !== undefined);
  for (const name of ["pr_detail", "pr_batch"]) {
    const ks = keys(exampleArgs(name) as Record<string, unknown> | null);
    assert.ok(ks.length, `${name} takes a PR key`);
    for (const k of ks) assert.ok(typeof k === "string" && parsePrKey(k), `${name}'s example key ${JSON.stringify(k)} is a key`);
  }
});
