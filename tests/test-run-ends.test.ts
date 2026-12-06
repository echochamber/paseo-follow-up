import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// 2026-12-06: #554 made the new workspace view the default. Three render tests still assumed the previous view, failed
// an assertion before their unmount, and the view they left mounted kept its timers: their files never exited and CI's
// verify sat for 4 h 20 min instead of failing. tests/hermetic-env.mjs ends a file that outlives its tests.
const root = fileURLToPath(new URL("..", import.meta.url));

test("a test file that leaves a timer behind fails within seconds, it never hangs the run", { timeout: 60_000 }, async () => {
  const started = Date.now();
  // A run of its own (no NODE_TEST_CONTEXT): without the guard this file never exits.
  const { NODE_TEST_CONTEXT: _ours, ...env } = process.env;
  const child = spawn(process.execPath, ["--import", "tsx", "--test", "--import", "./tests/hermetic-env.mjs", "tests/fixtures/leaves-a-timer.mjs"],
    { cwd: root, env: { ...env, TEST_LEAK_GRACE_MS: "1000" }, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; child.stdout.on("data", d => { out += d; }); child.stderr.on("data", d => { out += d; });
  const killer = setTimeout(() => child.kill("SIGKILL"), 45_000);
  const code = await new Promise<number | null>(res => child.on("exit", c => res(c)));
  clearTimeout(killer);
  assert.notEqual(code, null, `the file hung (killed after ${Date.now() - started} ms)`);
  assert.notEqual(code, 0, "and failed");
  assert.ok(Date.now() - started < 40_000, `it ended in ${Date.now() - started} ms`);
  assert.match(out, /fails here/, "its own failure is reported");
});

test("npm test gives every test a timeout, so one that never settles fails", () => {
  const script = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> }).scripts.test;
  const timeout = Number(/--test-timeout=(\d+)/.exec(script)?.[1]);
  assert.ok(timeout > 0 && timeout <= 300_000, `a test without its own timeout fails after ${timeout || "no"} ms`);
  assert.doesNotMatch(script, /--test-force-exit/, "not --test-force-exit: it cancels markdown.test.ts's async tests");
  assert.match(script, /--import \.\/tests\/hermetic-env\.mjs/, "every file loads the leak guard");
});
