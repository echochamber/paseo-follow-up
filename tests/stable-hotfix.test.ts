// Invariant 156, stable-hotfix-from-the-last-stable-tag: a stable hotfix ships from release/vX.Y.Z, cut from the last
// stable tag, without the beta line on main. The publish workflow accepts a tag on main, or a stable vX.Y.Z on its
// own release/vX.Y.Z branch, and nothing else; a stable publishes to `latest` only and leaves `beta` where it is.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { publishPackage } from "../scripts/publish-npm.mjs";

const STEP = "Require the tagged commit to be on main or its release branch";

/** The shell the workflow runs for the tag check, read from the workflow file itself. */
async function tagCheck() {
  const lines = (await readFile(".github/workflows/publish-npm.yml", "utf8")).split("\n");
  const at = lines.findIndex(l => l.trim() === `- name: ${STEP}`);
  assert.ok(at >= 0, `the publish workflow has the "${STEP}" step`);
  const run = lines.findIndex((l, i) => i > at && l.trim() === "run: |");
  const indent = /^\s*/.exec(lines[run + 1])![0].length;
  const body: string[] = [];
  for (let i = run + 1; i < lines.length && (!lines[i].trim() || /^\s*/.exec(lines[i])![0].length >= indent); i++) body.push(lines[i].slice(indent));
  return body.join("\n");
}

/** A clone after actions/checkout: main, a release branch and a stray branch as origin/*, with tags on each. */
async function repo(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await mkdtemp(join(tmpdir(), "fu-hotfix-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } }).trim();
  const commit = (msg: string) => { git("commit", "-q", "--allow-empty", "-m", msg); return git("rev-parse", "HEAD"); };
  git("init", "-q", "-b", "main");
  const stable = commit("chore: release v2.5.0");
  git("tag", "v2.5.0");
  commit("feat: beta work");
  const beta = commit("chore: release v2.6.0-beta.7");
  git("tag", "v2.6.0-beta.7");
  git("update-ref", "refs/remotes/origin/main", beta);
  git("checkout", "-q", "-b", "release/v2.5.1", stable);
  commit("fix: cherry-picked");
  const hotfix = commit("chore: release v2.5.1");
  git("tag", "v2.5.1"); git("tag", "v2.5.1-beta.0"); git("tag", "v2.5.2");
  git("update-ref", "refs/remotes/origin/release/v2.5.1", hotfix);
  git("checkout", "-q", "-b", "stray", stable);
  git("tag", "v2.5.3", commit("chore: release v2.5.3"));
  git("update-ref", "refs/remotes/origin/stray", "HEAD");
  const script = await tagCheck();
  /** Runs the step with HEAD at `ref` for RELEASE_TAG=`tag`, as actions/checkout leaves it. */
  return (tag: string, ref = tag) => {
    git("checkout", "-q", "--detach", ref);
    const r = spawnSync("bash", ["-e", "-c", script], { cwd: dir, encoding: "utf8", env: { ...process.env, RELEASE_TAG: tag } });
    return { ok: r.status === 0, out: `${r.stdout}${r.stderr}` };
  };
}

test("invariant 156: the publish workflow takes a tag on main or a stable hotfix on its own release branch, nothing else", async t => {
  const check = await repo(t);
  assert.ok(check("v2.6.0-beta.7").ok, "a beta on main");
  assert.ok(check("v2.5.0").ok, "a stable on main");
  const hotfix = check("v2.5.1");
  assert.ok(hotfix.ok, hotfix.out);
  assert.match(hotfix.out, /ships from release\/v2\.5\.1/);
  assert.match(check("v2.5.1-beta.0").out, /Only a stable vX\.Y\.Z can ship from a release branch/, "prereleases stay main-only");
  assert.match(check("v2.5.2").out, /no release\/v2\.5\.2 branch/, "the branch must name the tag's own version");
  assert.match(check("v2.5.3").out, /no release\/v2\.5\.3 branch/, "a tag on any other branch is refused");
  assert.equal(check("v2.5.1", "v2.5.0").ok, false, "the checked-out commit must be the tag's");
});

test("invariant 156: a stable hotfix on an older line publishes to latest only and leaves beta on the newer beta", async () => {
  const pkg = { name: "acme-example", version: "2.5.1" };
  const calls: string[][] = [];
  await publishPackage(pkg, {
    now: () => 0, sleep: async () => undefined, log: () => undefined, output: () => undefined,
    npm: (args: string[]) => { calls.push(args); return args[0] === "pack" ? { status: 0, stdout: JSON.stringify([{ integrity: "sha512-x" }]) } : { status: 0, stdout: `+ ${pkg.name}@${pkg.version}\n` }; },
    read: async (path: string) => {
      if (path.endsWith("/dist-tags")) return { latest: "2.5.1", beta: "2.6.0-beta.7" };
      return calls.some(a => a[0] === "publish") ? { dist: { integrity: "sha512-x" } } : null;
    },
  });
  const npmCommands = calls.map(a => a[0]);
  assert.deepEqual(npmCommands, ["pack", "publish"], "no dist-tag command: beta is never moved");
  const publish = calls.find(a => a[0] === "publish")!;
  assert.equal(publish[publish.indexOf("--tag") + 1], "latest");
});

test("invariant 156: CI runs on a release branch's push, so a hotfix is checked before its tag", async () => {
  const ci = await readFile(".github/workflows/ci.yml", "utf8");
  assert.match(ci, /push:\s*\n(?:\s*#.*\n)*\s+branches: \[main, "release\/\*\*"\]/);
});
