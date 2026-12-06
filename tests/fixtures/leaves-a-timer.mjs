// tests/test-run-ends.test.ts runs this as a test file: a test that fails before its cleanup and leaves a timer behind,
// the way a render test left a mounted view. Not matched by npm test's tests/*.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
test("fails before its cleanup", () => {
  const timer = setInterval(() => {}, 1000);
  assert.equal(1, 2, "fails here");
  clearInterval(timer);
});
