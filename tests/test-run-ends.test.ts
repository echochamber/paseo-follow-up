import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./support/store-temp-dir";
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

// Invariant 296, a-test-run-never-outlives-its-launcher. 2026-12-06: systemd-oomd killed all of Paseo with ~260 tsx
// processes alive (one esbuild each). A launcher killed by a signal no handler sees (an agent's tool timeout, the OOM
// killer) left node's test runner running: it went on through every remaining file, an orphan nobody waited for.
test("a test run whose launcher is SIGKILLed ends within seconds, runner and test files alike", { timeout: 60_000 }, async t => {
  const dir = await tempDir(t, "follow-run-ends-");
  const pidsFile = join(dir, "pids");
  const { NODE_TEST_CONTEXT: _ours, ...env } = process.env;
  const launcher = spawn(process.execPath, [join(root, "node_modules/tsx/dist/cli.mjs"), "--test", "--import", "./tests/hermetic-env.mjs", "tests/fixtures/waits-for-a-kill.mjs"],
    { cwd: root, env: { ...env, TEST_PIDS_FILE: pidsFile }, stdio: "ignore" });
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  let pids: number[] = [];
  try {
    for (const end = Date.now() + 30_000; !pids.length; await new Promise(r => setTimeout(r, 100))) {
      try { pids = readFileSync(pidsFile, "utf8").split(" ").map(Number); } catch { assert.ok(Date.now() < end, "the test file started"); }
    }
    launcher.kill("SIGKILL");
    const killedAt = Date.now();
    while (pids.some(alive) && Date.now() - killedAt < 20_000) await new Promise(r => setTimeout(r, 100));
    assert.deepEqual(pids.filter(alive), [], `the test file and its runner outlived the launcher by ${Date.now() - killedAt} ms`);
  } finally {
    for (const pid of pids) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
  }
});

test("npm test gives every test a timeout, so one that never settles fails", () => {
  const script = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> }).scripts.test;
  const timeout = Number(/--test-timeout=(\d+)/.exec(script)?.[1]);
  assert.ok(timeout > 0 && timeout <= 300_000, `a test without its own timeout fails after ${timeout || "no"} ms`);
  assert.doesNotMatch(script, /--test-force-exit/, "not --test-force-exit: it cancels markdown.test.ts's async tests");
  assert.match(script, /--import \.\/tests\/hermetic-env\.mjs/, "every file loads the leak guard");
});
