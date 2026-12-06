import test from "node:test";
import assert from "node:assert/strict";
import { violations } from "../shared/status-invariants";
import { questionSchema, type Question } from "../shared/questions";
import type { Pr } from "../shared/model";
import { clock, pr, snapshot, workspace } from "./fixtures";

// Invariant a-check-costs-linear-in-its-workspace. 2026-11-13 (live-sized busy window): one status check of the
// 153-PR / 52-question workspace took 20 ms and allocated 4 MB, the worker's biggest allocator after the tick itself.
// The duplicate-question scan tokenized both sides of every pair (O(Q²) tokenizations) and stack order walked parents
// with a linear find inside the sort's comparator (O(n² log n)). A check now tokenizes each question once and reads
// each PR's parent a constant number of times.

const QUESTIONS = 200;
const PRS = 300;
/**
 * How many times one check may read each PR's `parent`. Measured 2026-11-13: 2.0 (one depth pass for each stack order
 * the check builds), twice that for a surface that adds one. main read it 30,326 times per PR on this fixture.
 */
const PARENT_READS_PER_PR = 4;

const WORDS = ["cache", "rollout", "gate", "budget", "schema", "index", "retry", "queue", "token", "ledger", "banner", "export", "import", "mirror", "replica", "quota", "shard", "cursor", "digest", "beacon", "anchor", "harbor", "lantern", "meadow", "orchard", "pebble", "quarry", "ripple", "summit", "thicket", "upland", "valley"];
/** Distinct text per question (no two are duplicates of each other), synthetic words only. */
const words = (i: number, n: number, salt: number) => Array.from({ length: n }, (_, k) => WORDS[(i * 7 + k * 11 + salt) % WORDS.length]).join(" ") + ` v${i}x${salt}`;

function fixture() {
  const prs: Pr[] = Array.from({ length: PRS }, (_, k) => pr({
    key: `example/app#${k + 1}`, number: k + 1, stack: `Stack ${Math.floor(k / 30)}`,
    // Stacks of 30, each PR on the one before it: the depth walk's worst case.
    parent: k % 30 ? `example/app#${k}` : null,
    snapshot: snapshot({ title: `Change ${k + 1}`, url: `https://github.com/example/app/pull/${k + 1}`, state: k % 3 ? "OPEN" : "MERGED" }),
  }));
  const questions: Question[] = Array.from({ length: QUESTIONS }, (_, i) => questionSchema.parse({
    id: `Q${i + 1}`, title: `Decide the ${words(i, 3, 1)}`, question: `Should the ${words(i, 6, 2)} move first?`,
    options: ["A", "B", "C"].map((letter, n) => ({ letter, label: words(i, 3, 3 + n) })), recommend: "A", big: null,
    background: null, links: [], prKey: null, taskId: null, taskRevision: null, askedBy: "main-agent",
    askedAt: new Date(clock - i * 60_000).toISOString(), mode: "keep-building", answer: null, closed: null, via: "ask",
  }));
  return workspace({ prs, questions });
}

test("a-check-costs-linear-in-its-workspace: one status check tokenizes each question's text at most once", () => {
  const w = fixture();
  const texts = new Set(w.questions.flatMap(q => [q.title, q.question, ...q.options.map(o => o.label)]));
  const counts = new Map<string, number>();
  const lower = String.prototype.toLowerCase;
  String.prototype.toLowerCase = function (this: string) { const s = String(this); if (texts.has(s)) counts.set(s, (counts.get(s) ?? 0) + 1); return lower.call(this); };
  try { violations(w, clock); } finally { String.prototype.toLowerCase = lower; }
  const worst = [...counts].sort((a, b) => b[1] - a[1])[0];
  assert.ok(counts.size > 0, "the check reads the questions");
  assert.ok(!worst || worst[1] <= 1, `"${worst?.[0]}" was tokenized ${worst?.[1]} times in one check (${QUESTIONS} questions)`);
});

test("a-check-costs-linear-in-its-workspace: one status check reads each PR's parent a constant number of times", () => {
  const w = fixture();
  let reads = 0;
  w.prs = w.prs.map(p => new Proxy(p, { get(target, key, receiver) { if (key === "parent") reads++; return Reflect.get(target, key, receiver); } }));
  violations(w, clock);
  assert.ok(reads > 0, "the check orders the stacks");
  assert.ok(reads <= PARENT_READS_PER_PR * PRS, `${reads} parent reads for ${PRS} PRs (${(reads / PRS).toFixed(1)} each, bound ${PARENT_READS_PER_PR})`);
});

test("a-check-costs-linear-in-its-workspace: an edited question is compared on its new text, not cached tokens", async () => {
  const { textSimilarity } = await import("../shared/questions");
  const a = { title: "Archive the dormant workspaces", question: "Archive them now?", options: [{ label: "Archive all" }] };
  const b = { title: "Archive the dormant workspaces", question: "Archive them now?", options: [{ label: "Archive all" }] };
  assert.equal(textSimilarity(a, b), 1);
  b.title = "Rename the billing ledger"; b.question = "Which ledger name ships?";
  assert.ok(textSimilarity(a, b) < 0.2, "the edit is seen");
});

// 2026-11-22 (a 65-PR stack, tests/pr-scale.test.ts): with every PR in one ready stack, Needs you's Merge check walked
// each PR's downstack with a find per step (cubic), then one downstack per Merge to fold them (quadratic): 2.5 s of
// one Home build at 520 PRs. Now one memoised pass (`downstackScan`) and one covering walk.
const READY_STACK = 300;
/** Measured 2026-11-22: 18.0 per PR at 300 and at 900 PRs (violations plus one Home build: each Needs-you pass reads it a few times). */
const READY_PARENT_READS_PER_PR = 24;
test("a-check-costs-linear-in-its-workspace: an all-ready stack's Merge check reads each PR's parent a constant number of times", async () => {
  const { buildHome } = await import("../shared/home");
  const prs = Array.from({ length: READY_STACK }, (_, i) => pr({ key: `example/app#${i + 1}`, number: i + 1, parent: i ? `example/app#${i}` : null,
    snapshot: snapshot({ head: `h${i}`, headBranch: `b${i}`, base: i ? `b${i - 1}` : "main", reviewDecision: "APPROVED", graphiteMergeStatus: i ? "READY_TO_MERGE_AS_STACK" : "READY_TO_MERGE" }) }));
  let reads = 0;
  const w = workspace({ prs: prs.map(p => new Proxy(p, { get(target, key, receiver) { if (key === "parent") reads++; return Reflect.get(target, key, receiver); } })) });
  violations(w, clock);
  buildHome({ rows: [], tracked: [w], paseo: [], now: clock });
  assert.ok(reads > 0);
  assert.ok(reads <= READY_PARENT_READS_PER_PR * READY_STACK, `${reads} parent reads for ${READY_STACK} PRs (${(reads / READY_STACK).toFixed(1)} each, bound ${READY_PARENT_READS_PER_PR})`);
});

// 2026-12-06 (test:scale's judged peak at the budget's edge on main): a-change-sends-only-what-changed sliced only four
// of the entry's lists and compared entries by a key-sorted stringify, so one check of a workspace with 300 excluded
// stacks stringified 242 MB, and the cold-start tick's checks of 140 workspaces allocated ~190 MB more than beta.0's.
// Its JSON work now depends only on its sample (CHANGE_SAMPLE items of every list), never on the workspace's size.
test("a-check-costs-linear-in-its-workspace: the change-patch check stringifies the same bytes for any workspace size", async () => {
  const { INVARIANTS, CHANGE_SAMPLE } = await import("../shared/status-invariants");
  const inv = INVARIANTS.find(i => i.id === "a-change-sends-only-what-changed")!;
  const note = "Synthetic review note for the cost check. ".repeat(100);
  const sized = (n: number) => workspace({
    title: "Billing retries",
    prs: Array.from({ length: n }, (_, i) => pr({ key: `example/app#${i + 1}`, number: i + 1, snapshot: snapshot({ title: `Step ${i + 1}` }) })),
    obligations: Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `Check ${i}`, status: "waiting", afterPrs: [], evidence: note, enable_follow_up: false, revision: 1 })) as never,
    excludedStacks: Array.from({ length: n }, (_, i) => ({ name: `Stack ${i}`, reason: note, excludedAt: new Date(clock).toISOString(), prs: [], obligations: [] })),
  });
  const stringified = (w: ReturnType<typeof workspace>) => {
    const original = JSON.stringify; let bytes = 0;
    JSON.stringify = function (this: JSON, ...args: Parameters<typeof JSON.stringify>) { const s = original.apply(this, args); bytes += s?.length ?? 0; return s; } as typeof JSON.stringify;
    try { assert.equal(inv.check(w as never, clock), null); } finally { JSON.stringify = original; }
    return bytes;
  };
  const small = stringified(sized(CHANGE_SAMPLE)), big = stringified(sized(300));
  assert.ok(small > 0, "the check diffs its sample");
  assert.equal(big, small, `a 300-item workspace stringified ${big} bytes against ${small} for ${CHANGE_SAMPLE} items`);
});

test("sameJson: JSON equality with key order ignored, as the change-patch check compares entries", async () => {
  const { sameJson } = await import("../shared/list");
  const pairs: [unknown, unknown][] = [
    [{ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 }],
    [{ a: 1, gone: undefined }, { a: 1 }],
    [[1, undefined], [1, null]],
    [{ a: [] }, { a: [] }],
    [{ a: 1 }, { a: 2 }], [{ a: 1 }, { a: 1, b: 0 }], [[1, 2], [2, 1]], [{ a: null }, { a: undefined }], [[], {}], ["1", 1], [{ a: {} }, { a: null }],
  ];
  for (const [a, b] of pairs) assert.equal(sameJson(a, b), JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b)), `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
});
const sortKeys = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x));
