import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, mkdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";
import { writeFileAtomic } from "../server/atomic-write";
import { UpdatesStore } from "../server/updates";
import { rm } from "./support/store-temp-dir";

// Invariant 351 (one-atomic-write-helper): Follow-up's own files are replaced through server/atomic-write.ts, whose temp
// name is unique per write. A `<file>.<pid>.tmp` name is shared by every write in one process: two concurrent writes
// rename the same temp file and all but one reject with ENOENT.

const big = (tag: string) => JSON.stringify({ tag, fill: tag.repeat(200_000) });

test("concurrent atomic writes to one file all land, the last one whole, no temp file left", async () => {
  const dir = await mkdtemp(join(tmpdir(), "follow-atomic-"));
  try {
    const file = join(dir, "state.json");
    const tags = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const results = await Promise.allSettled(tags.map(tag => writeFileAtomic(file, big(tag))));
    assert.deepEqual(results.filter(r => r.status === "rejected").map(r => String((r as PromiseRejectedResult).reason)), []);
    const written = JSON.parse(await readFile(file, "utf8")) as { tag: string; fill: string };
    assert.ok(tags.includes(written.tag)); assert.equal(written.fill, written.tag.repeat(200_000), "never a torn file");
    await writeFileAtomic(file, big("last"));
    assert.equal(JSON.parse(await readFile(file, "utf8")).tag, "last", "the last write wins");
    assert.deepEqual(await readdir(dir), ["state.json"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a store's concurrent writes (updates.json) both land without ENOENT", async () => {
  const dir = await mkdtemp(join(tmpdir(), "follow-atomic-"));
  try {
    const store = new UpdatesStore(dir);
    const results = await Promise.allSettled([store.write({ mode: "auto", dismissed: ["x".repeat(500_000)] }), store.write({ mode: "notify", dismissed: ["y".repeat(500_000)] })]);
    assert.deepEqual(results.filter(r => r.status === "rejected").map(r => String((r as PromiseRejectedResult).reason)), []);
    const saved = JSON.parse(await readFile(join(dir, "updates.json"), "utf8"));
    assert.ok(saved.mode === "auto" ? saved.dismissed[0][0] === "x" : saved.dismissed[0][0] === "y", "one write, whole");
    assert.deepEqual(await readdir(dir), ["updates.json"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a failed write removes its temp file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "follow-atomic-"));
  try {
    await mkdir(join(dir, "taken"));
    await assert.rejects(writeFileAtomic(join(dir, "taken"), "x"));
    assert.deepEqual(await readdir(dir), ["taken"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// A temp name built from process.pid alone (`${path}.${process.pid}.tmp`) is the bug above; a unique part (randomUUID,
// a counter) beside it is fine. Shipped code and scripts both: scripts run beside a live install.
test("no hand-rolled pid-only temp file name anywhere in the repo", async () => {
  const offenders: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if ([".git", "node_modules", "dist", "build"].includes(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { await walk(path); continue; }
      if (!/\.(ts|tsx|mts|js|mjs|cjs)$/.test(entry.name) || path === join("tests", "atomic-write.test.ts")) continue;
      (await readFile(path, "utf8")).split("\n").forEach((line, i) => {
        if (/\$\{process\.pid\}[^`]*\.tmp\b/.test(line) && !/randomUUID|\$\{\+\+/.test(line)) offenders.push(`${relative(".", path)}:${i + 1}`);
      });
    }
  };
  await walk(".");
  assert.deepEqual(offenders, []);
});
