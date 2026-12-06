import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// 2026-12-06: #554 made the new workspace view the default. Three render tests still assumed the previous view, failed
// an assertion before their unmount, and the view they left mounted kept its timers: `npm test` never exited, and CI's
// verify sat for 4 h 20 min instead of failing. The run ends when the tests end, and a test that never settles fails.
test("npm test ends when its tests end: a test that leaves a timer behind fails, it never hangs the run", () => {
  const script = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> }).scripts.test;
  assert.match(script, /--test-force-exit\b/, "the run exits once every test has finished, whatever is still scheduled");
  const timeout = Number(/--test-timeout=(\d+)/.exec(script)?.[1]);
  assert.ok(timeout > 0 && timeout <= 300_000, `a test without its own timeout fails after ${timeout || "no"} ms`);
});
