import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./support/store-temp-dir";
import { until } from "./support/until";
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
    await until(() => { try { pids = readFileSync(pidsFile, "utf8").split(" ").map(Number); return true; } catch { return false; } }, "the test file started", 30_000);
    launcher.kill("SIGKILL");
    await until(() => !pids.some(alive), "the test file and its runner exit after their launcher is killed", 20_000);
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

test("without /proc, a ps probe that fails is no news: the run goes on; one that answers without the launcher stops it", { timeout: 60_000 }, async t => {
  // macOS has no /proc, so the launcher watch asks `ps` once a second. A ps that failed (a timeout, a spawn error) once
  // read as an empty answer, every launcher "gone", and stopped a healthy run. A fake ps passes calls through to the real
  // one until the test flips it: to fail, or to answer with nobody.
  const dir = await tempDir(t, "probe-");
  const { writeFile, chmod } = await import("node:fs/promises");
  const { execFileSync } = await import("node:child_process");
  const real = execFileSync("sh", ["-c", "command -v ps"], { encoding: "utf8" }).trim();
  const mode = join(dir, "mode");
  await writeFile(join(dir, "ps"), `#!/bin/sh\ncase "$(cat '${mode}' 2>/dev/null)" in\n  fail) echo "ps: cannot run" >&2; exit 2 ;;\n  nobody) exit 1 ;;\nesac\nexec '${real}' "$@"\n`);
  await chmod(join(dir, "ps"), 0o755);
  const { NODE_TEST_CONTEXT: _ours, ...env } = process.env;
  const run = async (flip: "fail" | "nobody") => {
    await writeFile(mode, "");
    const child = spawn(process.execPath, ["--import", "./tests/hermetic-env.mjs", "tests/fixtures/outlives-a-probe.mjs"],
      { cwd: root, env: { ...env, HERMETIC_PROBE: "ps", PATH: `${dir}:${env.PATH}` }, stdio: ["ignore", "pipe", "pipe"] });
    let out = ""; child.stdout.on("data", d => { out += d; }); child.stderr.on("data", d => { out += d; });
    const exit = new Promise<{ code: number | null; signal: string | null }>(res => child.on("exit", (code, signal) => res({ code, signal })));
    await until(() => out.includes("ready"), "the fixture started");
    await writeFile(mode, flip);
    return { ...await exit, out };
  };
  const failed = await run("fail");
  assert.deepEqual([failed.code, /is gone/.test(failed.out), /survived/.test(failed.out)], [0, false, true], failed.out);
  const nobody = await run("nobody");
  assert.match(nobody.out, /is gone, so this run was killed/, "a probe that answers without the launcher still stops the run");
  assert.doesNotMatch(nobody.out, /survived/);
});
