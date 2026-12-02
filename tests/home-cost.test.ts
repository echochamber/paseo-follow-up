// Invariant 200's cost (needs-you-chips-read-before-you-pick): Home with 20 question rows, measured with the real
// HomeList (tests/support/home-cost.ts). At 2026-12-02, wide: before (no chip line) 122 texts, 161 views, 0 reads;
// after (chips and Read) 246 texts, 264 views, 0 reads, then one refit when the lines are measured (120 texts, 60
// views, 0 reads); Read on a five-option question drew its whole card in 60 texts and 0 reads (the list carries open
// questions whole). Phone: 122/181/0, 244/263/0, refit 118/78/0 (wrapped lines), Read 60/60/0.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { measureHome } from "./support/home-cost";

test("Home's chips and Read cost no reads, and the row line stays bounded", { timeout: 120_000 }, async () => {
  const root = join(import.meta.dirname, "..");
  for (const layout of ["wide", "touch"] as const) {
    const m = await measureHome(root, `home-cost-test-${layout}`, layout);
    console.log(`home cost, ${layout}: ${JSON.stringify({ before: m.before, after: m.after, fit: m.fit, read: m.read })}`);
    assert.equal(m.rows, 20);
    assert.equal(m.after.rpcs, 0, `${layout}: drawing the chips reads nothing (${JSON.stringify(m.rpcNames)})`);
    assert.ok(m.after.texts - m.before.texts <= 7 * m.rows, `${layout}: the chip lines drew ${m.after.texts - m.before.texts} texts for ${m.rows} rows`);
    assert.equal(m.fit.rpcs, 0, `${layout}: measuring the lines reads nothing`);
    assert.ok(m.fit.texts <= 7 * m.rows, `${layout}: the measured refit redraws only the chip lines (${m.fit.texts} texts)`);
    assert.equal(m.read.rpcs, 0, `${layout}: Read opens the card from the list's own copy`);
    assert.ok(m.read.texts >= 20, `${layout}: Read drew the whole card (${m.read.texts} texts)`);
  }
});
