// tests/test-run-ends.test.ts runs this as a test file under `tsx --test`, then SIGKILLs the tsx launcher: it records
// its own pid and the runner's, then waits far longer than the check. Not matched by npm test's tests/*.test.ts.
import test from "node:test";
import { writeFileSync } from "node:fs";
test("waits", async () => {
  writeFileSync(process.env.TEST_PIDS_FILE, `${process.pid} ${process.ppid}`);
  await new Promise(resolve => setTimeout(resolve, 120_000));
});
