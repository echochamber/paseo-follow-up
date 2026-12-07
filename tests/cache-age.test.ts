import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { cacheAge } from "../shared/cache-age";

// Invariant 309 (a-clock-stepping-back-never-freezes-a-cache): every cached reading's age in server/ goes through
// cacheAge, so a reading stamped after now (the wall clock stepped back) is stale, not fresh until the clock catches up.
const ROOT = join(import.meta.dirname, "..");

test("cacheAge: a reading from the future is infinitely old", () => {
  assert.equal(cacheAge(10_000, 4_000), 6_000);
  assert.equal(cacheAge(4_000, 4_000), 0);
  assert.equal(cacheAge(4_000, 10_000), Infinity);
  assert.ok(!(cacheAge(4_000, 10_000) < 3_000), "never fresh");
  assert.ok(cacheAge(4_000, 10_000) > 3_000, "always stale");
});

test("no cache age in server/ is a bare `now - x.at` compared with a limit", async () => {
  const files: string[] = [];
  const walk = async (dir: string) => {
    for (const e of await readdir(join(ROOT, dir), { withFileTypes: true })) {
      const rel = join(dir, e.name);
      if (e.isDirectory()) await walk(rel);
      else if (/\.(ts|mjs)$/.test(e.name) && !/-source\.ts$/.test(e.name)) files.push(rel);
    }
  };
  await walk("server");
  // `now`, `now()`, `this.now()` or `Date.now()` minus a field named `at`, then a comparison: a TTL check.
  const bare = /\b(?:this\.now\(\)|Date\.now\(\)|now\(\)|now)\s*-\s*[\w.]+\.at\b(?:\s*\*\s*\d+)?\s*[<>]=?/;
  const hits: string[] = [];
  for (const f of files) (await readFile(join(ROOT, f), "utf8")).split("\n").forEach((line, i) => { if (bare.test(line)) hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 140)}`); });
  // The browser bridge's sweep drops a client not heard from in a minute: a clock stepping back only keeps it a while
  // longer (its own heartbeat restamps it), and dropping a live client on a step back would be worse. The updater's
  // "Updated to X" line is a display window over a recorded event, not a cache: a step back shows it a while longer.
  // server/report-issue/ imports nothing from the host (it can move into its own package), so it guards inline.
  const allowed = [/server\/report-issue\/github\.ts:.*hit\.at <= now && now - hit\.at </, /server\/browser-bridge\.ts:.*Date\.now\(\) - client\.at > 60_000/, /server\/updater\.ts:.*now - terminal\.at < UPDATED_SHOWN_MS/];
  assert.deepEqual(hits.filter(h => !allowed.some(a => a.test(h))), [], "use cacheAge(now, x.at) (shared/cache-age.ts)");
});
