import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, readdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { realpathNearest } from "../server/write-through";
import { tempDir } from "./support/store-temp-dir";

// 359 paths-compare-resolved: a path Follow-up compares with one another process or Node resolved (import.meta.url, a
// hook's own directory, a temp dir) is resolved on both sides, symlinks and all, so a symlinked Paseo home, data dir or
// checkout (macOS: /var is /private/var) names the same place. 2026-12-09, an outside contributor on macOS: the update
// watchdog never ran from a symlinked home, and the workspace text was said again at every session start.
const root = fileURLToPath(new URL("..", import.meta.url));

test("realpathNearest resolves the deepest folder that exists and keeps the rest as written", async t => {
  const dir = await tempDir(t, "nearest-");
  await mkdir(join(dir, "real/deep"), { recursive: true });
  await symlink(join(dir, "real"), join(dir, "link"));
  assert.equal(realpathNearest(join(dir, "link/deep")), join(dir, "real/deep"), "an existing path");
  assert.equal(realpathNearest(join(dir, "link/not/made/yet.json")), join(dir, "real/not/made/yet.json"), "a path not made yet, under a link");
  assert.equal(realpathNearest(join(dir, "link/../real/deep/x")), join(dir, "real/deep/x"), "dot segments");
});

test("the update watchdog runs as a script when it is started through a symlinked folder", async t => {
  // With no job in its environment the watchdog exits 2; a module that didn't see itself as the entry exits 0.
  const dir = await tempDir(t, "watchdog-link-");
  await symlink(join(root, "server"), join(dir, "server"));
  const { FOLLOW_UP_UPDATE_JOB: _none, ...env } = process.env;
  const r = spawnSync(process.execPath, [join(dir, "server/update-watchdog.mjs")], { env, encoding: "utf8", timeout: 30_000 });
  assert.equal(r.status, 2, `ran as a script: ${r.stderr}`);
});

test("every entry check resolves argv[1], so a script started through a symlink runs", async () => {
  const offenders: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const e of await readdir(join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!["node_modules", ".git", "docs", "assets", "locales"].includes(e.name)) await walk(rel); continue; }
      if (!/\.(m?js|ts)$/.test(e.name) || rel === "tests/symlinked-paths.test.ts") continue;
      const src = await readFile(join(root, rel), "utf8");
      // An entry check: import.meta.url compared with process.argv[1], on one line.
      for (const line of src.split("\n")) if (/import\.meta\.url/.test(line) && /process\.argv\[1\]/.test(line) && !/realpathSync\(process\.argv\[1\]\)/.test(line)) offenders.push(`${rel}: ${line.trim().slice(0, 90)}`);
    }
  };
  await walk("");
  assert.deepEqual(offenders, [], "compare realpathSync(process.argv[1]) with fileURLToPath(import.meta.url)");
});
