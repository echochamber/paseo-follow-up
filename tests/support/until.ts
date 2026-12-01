/**
 * Waits for an event, never for a fixed time (tests/fixed-waits.test.ts): polls `check` until it holds, and fails
 * with `label` only after `ms`. The budget is a hang guard sized for a loaded CI runner, not the expected wait, so a
 * slow machine only makes the test slower, never red (2026-12-01: a fixed 20 ms wait for a save flaked on CI).
 */
export async function until(check: () => boolean | Promise<boolean>, label = "the awaited event", ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!await check()) {
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${label}`);
    await new Promise(r => setTimeout(r, 5));
  }
}
