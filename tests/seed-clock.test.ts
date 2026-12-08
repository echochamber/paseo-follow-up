// seed-clock-only-moves-forward (scripts/seed-order.mjs, docs/testing.md). 2026-12-07: the Catch up set seeded ny-action
// (minute 186), ny-person (180), then pn-one (176). The worker ages its inbox's copy of Paseo's agents on the daemon's
// clock (`now - cache.at`), so the clock moved back froze that copy, pn-one's new agent never got a row and the seed timed
// out waiting for its flag.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const load = async () => await import("../scripts/seed-order.mjs" as string) as {
  seedOrder<T extends { minute: number }>(specs: T[]): T[];
  seedClock(set: (ms: number) => Promise<void>, log?: (line: string) => void): { at: number; set(ms: number, what: string): Promise<void> };
};

test("the seed creates its workspaces in clock order, listed order on a tie", async () => {
  const { seedOrder } = await load();
  // The Catch up set's tail on main: the needs-you states, then the pick-notes cards.
  const specs = [{ key: "ny-tasks", minute: 174 }, { key: "ny-action", minute: 186 }, { key: "ny-person", minute: 180 }, { key: "pn-one", minute: 176 }, { key: "db-next", minute: 176 }];
  assert.deepEqual(seedOrder(specs).map(s => s.key), ["ny-tasks", "pn-one", "db-next", "ny-person", "ny-action"]);
});

test("the seed clock never moves back, and says when it holds", async () => {
  const { seedClock } = await load();
  const set: number[] = [], said: string[] = [];
  const clock = seedClock(async ms => { set.push(ms); }, line => said.push(line));
  await clock.set(176 * 60_000, "pn-one");
  await clock.set(177 * 60_000 + 1_000, "pn-one settling");
  await clock.set(176 * 60_000, "db-next");
  await clock.set(178 * 60_000, "pn-two");
  assert.deepEqual(set, [176 * 60_000, 177 * 60_000 + 1_000, 177 * 60_000 + 1_000, 178 * 60_000]);
  assert.equal(said.length, 1);
  assert.match(said[0]!, /db-next keeps the clock/);
});

test("the screenshot seed orders its specs and sets the clock only through the seed clock", () => {
  const source = readFileSync("scripts/screenshots.mjs", "utf8");
  const seed = source.slice(source.indexOf("async function seed({ call, home })"), source.indexOf("\nasync function ", source.indexOf("async function seed({ call, home })") + 10));
  assert.match(seed, /specs\.splice\(0, specs\.length, \.\.\.seedOrder\(specs\)\)/, "seed() creates its specs in seedOrder");
  assert.deepEqual([...seed.matchAll(/setDaemonClock\(at\(/g)].length, 0, "seed() moves the clock with clock.set, never setDaemonClock directly");
});
