import test from "node:test";
import assert from "node:assert/strict";
import { completionGate, settled, summary } from "../shared/model";
import { orderedStacks, settledForDisplay } from "../shared/presentation";
import { doneFoldWords, headline, stackBar } from "../shared/attention";
import { tasksFor } from "../server/tasks";
import { clock, pr, snapshot, workspace } from "./fixtures";

/**
 * A closed PR is settled everywhere (`closed-prs-are-settled`). 2026-11-29, the developer: "also closed PR should be
 * marked as settled, it doesn't seem like that". `settled()` waited for a disposition, so a closed PR read as pending
 * in the Pull requests card, its counts, the header bar and the Done gate. A disposition is optional context now.
 */
const observed = new Date(clock).toISOString();
const closed = (n: number, stack = "Abandoned approach") => pr({ key: `acme/app#${n}`, repo: "acme/app", number: n, stack, snapshot: snapshot({ state: "CLOSED", observedAt: observed }) });
const merged = (n: number, stack = "Shipped work") => pr({ key: `acme/app#${n}`, repo: "acme/app", number: n, stack, snapshot: snapshot({ state: "MERGED", observedAt: observed }) });
const open = (n: number, stack = "Current work") => pr({ key: `acme/app#${n}`, repo: "acme/app", number: n, stack, snapshot: snapshot({ observedAt: observed }) });

test("a closed PR is settled with or without a disposition", () => {
  for (const p of [closed(1), { ...closed(1), disposition: "Superseded by #2" }]) {
    assert.equal(settled(p), true);
    assert.equal(settledForDisplay(p), true);
  }
  // Even in a repository with a deploy check: a closed PR never deploys, so nothing waits for it.
  const deployRepo = { ...closed(3), snapshot: { ...closed(3).snapshot!, deployment: { state: "unknown" as const, environment: "production", commits: [], evidence: "", observedAt: observed } } };
  assert.equal(settledForDisplay(deployRepo), true);
  assert.equal(settled(open(4)), false);
});

test("an all-closed workspace reads as done in counts, the bar and the stacks order", () => {
  const prs = [closed(1, "Old idea"), closed(2, "Old idea"), open(3), closed(4, "Other idea")];
  assert.deepEqual(orderedStacks(prs).map(s => s.name), ["Current work", "Old idea", "Other idea"], "closed stacks sit with history, after live work");
  const all = workspace({ prs: [closed(1), closed(2), closed(3)] });
  const bar = stackBar(all);
  assert.equal(bar.total, 3); assert.equal(bar.closed, 3); assert.equal(bar.merged, 0);
  assert.deepEqual(headline(all, clock).map(p => p.text)[0], "All 3 PRs closed");
  assert.notEqual(summary(all, clock).status, "waiting", "nothing waits on a closed PR");
});

test("mixed merged, closed and open count each in plain words", () => {
  const w = workspace({ prs: [merged(1, "Work"), merged(2, "Work"), closed(3, "Work"), open(4, "Work")] });
  const bar = stackBar(w);
  assert.deepEqual([bar.merged, bar.closed, bar.total], [2, 1, 4]);
  assert.equal(headline(w, clock)[0]!.text, "2 of 4 PRs merged, 1 closed");
  const done = workspace({ prs: [merged(1, "Work"), closed(2, "Work")] });
  assert.equal(headline(done, clock)[0]!.text, "1 PR merged, 1 closed");
  assert.equal(headline(workspace({ prs: [merged(1, "Work"), merged(2, "Work"), closed(3, "Work")] }), clock)[0]!.text, "2 PRs merged, 1 closed");
});

test("Done never waits for a disposition on a closed PR", () => {
  const w = workspace({ prs: [merged(1), closed(2)] });
  const gate = completionGate(w, clock);
  assert.deepEqual(gate.blockers.filter(b => /acme\/app#2/.test(b.text)), []);
  assert.ok(tasksFor(w, clock).some(t => t.kind === "completion"), "the completion check comes due once the rest is settled");
});

test("a stack's fold of finished PRs names closed apart from merged", () => {
  assert.deepEqual(doneFoldWords(3, 0), { show: "3 more merged", hide: "Hide merged", spoken: "3 merged PRs" });
  assert.deepEqual(doneFoldWords(2, 1), { show: "3 more: 2 merged, 1 closed", hide: "Hide merged and closed", spoken: "3 merged and closed PRs" });
  assert.deepEqual(doneFoldWords(0, 1), { show: "1 more closed", hide: "Hide closed", spoken: "1 closed PR" });
});
