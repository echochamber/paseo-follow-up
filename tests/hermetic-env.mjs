// Loaded before every test file (npm test): a run from inside a live Paseo agent session must match CI, so the
// session's Follow-up and Paseo variables (FOLLOW_UP_CLI, PASEO_AGENT_ID, PASEO_HOME…) never leak into tests or
// the hooks and bridges they spawn. Tests that need one set it themselves.
for (const key of Object.keys(process.env)) if (/^(FOLLOW_UP_|FOLLOW_UP_|PASEO_)/.test(key)) delete process.env[key];
// Every Store write is also validated whole and compared with the per-workspace validation it uses in the worker.
process.env.FOLLOW_UP_STORE_FULL_VALIDATION = "1";
// A file's run ends when its tests end (docs/testing.md, tests/test-run-ends.test.ts). 2026-12-06: three render tests
// failed before their unmount and the views they left mounted kept their timers, so their files never exited and CI's
// verify sat for 4 h 20 min. Once every test in the file has finished, anything still keeping it alive past a grace
// is a leak: say so and exit failed. The grace is 2 min: some files (rpc-ack, rpc-cached) wind down for over a minute
// on main, and still end on their own. Node's --test-force-exit was tried and dropped: it cancels markdown.test.ts's
// async tests. The timer is unref'd, so a file that exits on its own never waits for it.
export const LEAK_GRACE_MS = Number(process.env.TEST_LEAK_GRACE_MS ?? 120_000);
if (process.env.NODE_TEST_CONTEXT?.startsWith("child")) {
  const { after } = await import("node:test");
  after(() => {
    setTimeout(() => {
      process.stderr.write(`[tests] every test in this file finished ${LEAK_GRACE_MS / 1000} s ago, but something still keeps it running (a view left mounted, a timer, a socket): failing instead of hanging. Unmount in a finally.\n`);
      process.exit(1);
    }, LEAK_GRACE_MS).unref();
  });
}
