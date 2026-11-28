import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { TREE_GIT_TIMEOUT_MS, runStat, treeFingerprint, type TurnPrint } from "../../shared/turn-checks.mjs";

/**
 * A turn's print for a provider without the hook (server/turn-end.ts): the outside run file's size and mtime and the
 * working tree's fingerprint, the same facts the Stop hook takes (shared/turn-checks.mjs bookkeepingTurn). One stat
 * and one `git status` per turn start and end, only for an agent whose workspace has (or could start) an outside run.
 */
export async function turnPrint(file: string | null, cwd: string | null): Promise<TurnPrint | null> {
  if (!file) return null;
  const run = await runStat(file, stat);
  const tree = await treeFingerprint(cwd, {
    exists: path => stat(path).then(() => true, () => false), dirname, join, hash: text => createHash("sha256").update(text).digest("hex").slice(0, 24),
    stat: path => stat(path).then(s => ({ size: s.size, mtimeMs: s.mtimeMs }), () => null),
    git: top => new Promise(ok => execFile("git", ["status", "--porcelain=v2", "--branch"], { cwd: top, timeout: TREE_GIT_TIMEOUT_MS, maxBuffer: 4_000_000, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } }, (error, stdout) => ok(error ? null : String(stdout)))),
  });
  return { run, tree };
}
