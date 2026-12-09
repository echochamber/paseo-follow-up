import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  changeNoun, forgeOf, githubRepoOf, gitlabProjectId, isGithubRepo, isRepo, numberOfKey, parsePrKey, parsePrRef, prKeyOf, prKeyUrl, prOfUrl, prRef, prUrl, repoOfKey, repoOfRemote, repoSchema, repoUrl, shortenKeys,
} from "../shared/forge";
import { GitlabHosts, NO_RECHECK_MS, authStatus } from "../server/gitlab-hosts";
import { classifyUrl } from "../shared/about";
import { classifyLink } from "../shared/linked";

// Fictional hosts and paths only (public-code-carries-no-host-identifiers).
const GL = "gitlab.acme.dev/platform/tools/app";

test("a GitHub repository and key read exactly as before", () => {
  assert.equal(forgeOf("example/app"), "github");
  assert.equal(forgeOf("my.org/app"), "github", "two segments are GitHub's even with a dot");
  assert.ok(isRepo("example/app") && isGithubRepo("example/app"));
  assert.deepEqual(parsePrKey("example/app#12"), { repo: "example/app", number: 12 });
  assert.equal(prKeyOf("example/app", 12), "example/app#12");
  assert.equal(prUrl("example/app", 12), "https://github.com/example/app/pull/12");
  assert.equal(repoUrl("example/app"), "https://github.com/example/app");
  assert.equal(prRef("example/app#12"), "#12");
  assert.equal(prRef("plain"), "plain");
  assert.equal(numberOfKey("example/app#12"), "12");
  assert.equal(numberOfKey("plain"), undefined);
  assert.equal(repoOfKey("example/app#12"), "example/app");
  for (const bad of ["example", "example/../x", "./app", "a/b/c", "example/app#"]) assert.equal(isRepo(bad), false, bad);
  assert.equal(repoSchema.safeParse("example/..").success, false);
});

test("a GitLab project is host/path at any depth, keyed the same way", () => {
  assert.equal(forgeOf(GL), "gitlab");
  assert.equal(forgeOf("gitlab.com/acme/app"), "gitlab");
  assert.equal(isGithubRepo(GL), false);
  assert.ok(isRepo(GL) && isRepo("gitlab.acme.dev:8443/acme/app"));
  assert.equal(forgeOf("gitlab.acme.dev/app"), "github", "a GitLab project always has a namespace, so two segments stay GitHub's");
  assert.deepEqual(parsePrKey(`${GL}#18`), { repo: GL, number: 18 });
  assert.equal(repoOfKey(`${GL}#18`), GL);
  assert.equal(prRef(`${GL}#18`), "#18");
  assert.equal(prUrl(GL, 18), "https://gitlab.acme.dev/platform/tools/app/-/merge_requests/18");
  assert.equal(prKeyUrl(`${GL}#18`), "https://gitlab.acme.dev/platform/tools/app/-/merge_requests/18");
  assert.equal(gitlabProjectId(GL), "platform%2Ftools%2Fapp", "encoded once");
  assert.equal(shortenKeys(`Fix checks on ${GL}#18`), "Fix checks");
  assert.equal(shortenKeys(`See ${GL}#18 and example/app#3`), "See #18 and #3");
});

test("PR URLs: GitHub, Graphite and GitLab merge requests", () => {
  assert.deepEqual(prOfUrl("https://github.com/example/app/pull/12/checks"), { repo: "example/app", number: 12, forge: "github" });
  assert.deepEqual(prOfUrl("https://app.graphite.com/github/pr/example/app/12"), { repo: "example/app", number: 12, forge: "github" });
  assert.deepEqual(prOfUrl("https://gitlab.acme.dev/platform/tools/app/-/merge_requests/18/diffs"), { repo: GL, number: 18, forge: "gitlab" });
  assert.equal(prOfUrl("https://gitlab.acme.dev/app/-/merge_requests/18"), null, "no namespace, no project");
  assert.deepEqual(parsePrRef(`${GL}#18`), { repo: GL, number: 18, forge: "gitlab" });
  assert.deepEqual(parsePrRef("https://git.acme.dev/acme/app/pulls/4"), { repo: "acme/app", number: 4, forge: "other" });
  assert.deepEqual(parsePrRef("#7"), { repo: null, number: 7, forge: "github" });
});

test("remotes: GitHub always, another host only when it is a known GitLab", () => {
  const gitlab = (host: string) => host === "gitlab.acme.dev";
  for (const r of ["https://github.com/Example/App.git", "git@github.com:example/app.git", "remote:github.com/example/app"]) assert.equal(repoOfRemote(r, gitlab), "example/app", r);
  for (const r of ["https://gitlab.acme.dev/Platform/tools/app.git", "git@gitlab.acme.dev:platform/tools/app.git", "ssh://git@gitlab.acme.dev:2222/platform/tools/app.git", "remote:gitlab.acme.dev/platform/tools/app"]) assert.equal(repoOfRemote(r, gitlab), GL, r);
  assert.equal(repoOfRemote("https://git.other.dev/acme/app.git", gitlab), null, "an unknown host has no repository");
  assert.equal(repoOfRemote("/home/user/app", gitlab), null);
  assert.equal(githubRepoOf("https://gitlab.acme.dev/acme/app.git"), null);
});

test("a GitLab host with a port keeps it end to end: the URL and the remote give one key", () => {
  const hosts = new GitlabHosts({ env: { GITLAB_HOST: "https://git.acme.dev:8443/" }, run: async () => false });
  const key = "git.acme.dev:8443/platform/app";
  assert.equal(prOfUrl("https://git.acme.dev:8443/platform/app/-/merge_requests/7")?.repo, key);
  for (const r of ["https://git.acme.dev:8443/platform/app.git", "remote:git.acme.dev:8443/platform/app", "git@git.acme.dev:platform/app.git", "ssh://git@git.acme.dev:2222/platform/app.git"])
    assert.equal(repoOfRemote(r, h => hosts.is(h), h => hosts.webHost(h)), key, r);
  assert.equal(prUrl(key, 7), "https://git.acme.dev:8443/platform/app/-/merge_requests/7", "reads and links go to the port");
  const plain = (h: string) => h === "gitlab.acme.dev";
  assert.equal(repoOfRemote("https://gitlab.acme.dev:443/platform/tools/app.git", plain), GL, "https's own port is no port, as in a URL");
  assert.equal(repoOfRemote("http://gitlab.acme.dev:80/platform/tools/app.git", plain), GL);
  assert.equal(repoOfRemote("ssh://git@gitlab.acme.dev:2222/platform/tools/app.git", plain), GL, "an ssh port is not the web host's");
});

test("a GitLab host starts with a letter or digit", () => {
  for (const repo of ["-acme.dev/platform/app", "-.acme.dev/platform/app"]) assert.equal(isRepo(repo), false, repo);
  assert.equal(repoOfRemote("https://-acme.dev/platform/app.git", () => true), null);
  assert.equal(prOfUrl("https://-acme.dev/platform/app/-/merge_requests/3"), null);
  assert.equal(isRepo("9acme.dev/platform/app"), true);
});

test("gitlab-host-check-is-lazy: nothing asked before start-up, never for github.com, once per host", async () => {
  const asked: string[][] = [];
  let now = 0;
  const hosts = new GitlabHosts({ env: { GITLAB_HOST: "https://gl.acme.dev" }, now: () => now, run: async (bin, args) => { asked.push([bin, ...args]); return args.at(-1) === "gitlab.acme.dev"; } });
  assert.equal(hosts.is("github.com"), false);
  assert.equal(hosts.is("gitlab.com"), true);
  assert.equal(hosts.is("gl.acme.dev"), true, "GITLAB_HOST is known without asking");
  assert.equal(hosts.is("gitlab.acme.dev"), false, "unknown until asked");
  assert.equal(hosts.is("git.other.dev"), false);
  await hosts.settled();
  assert.equal(asked.length, 0, "the cold start asks nothing");
  hosts.start();
  await hosts.settled();
  assert.deepEqual(asked, [["glab", "auth", "status", "--hostname", "gitlab.acme.dev"], ["glab", "auth", "status", "--hostname", "git.other.dev"]]);
  assert.equal(hosts.is("gitlab.acme.dev"), true);
  assert.equal(hosts.is("git.other.dev"), false);
  await hosts.settled();
  assert.equal(asked.length, 2, "answers are cached");
  now += NO_RECHECK_MS;
  hosts.is("git.other.dev"); hosts.is("gitlab.acme.dev");
  await hosts.settled();
  assert.equal(asked.length, 3, "a no is asked again after an hour, a yes never");
  const fake = new GitlabHosts({ env: { FOLLOW_UP_GLAB_BIN: "/opt/fake-glab" }, run: async (bin: string, args: string[]) => { asked.push([bin, ...args]); return false; } });
  fake.start(); fake.is("gitlab.acme.dev"); await fake.settled();
  assert.equal(asked.at(-1)![0], "/opt/fake-glab");
});

test("changeNoun: merge request only when every repository is on GitLab", () => {
  const pr = { one: "pull request", many: "pull requests", One: "Pull request", Many: "Pull requests" };
  const mr = { one: "merge request", many: "merge requests", One: "Merge request", Many: "Merge requests" };
  assert.deepEqual(changeNoun(["example/app", "example/web"]), pr, "all GitHub");
  assert.deepEqual(changeNoun([GL, "gitlab.com/acme/site"]), mr, "all GitLab");
  assert.deepEqual(changeNoun([GL, "example/app"]), pr, "mixed");
  assert.deepEqual(changeNoun([]), pr, "none");
});

test("glab's host check: no update check, a port goes in GITLAB_HOST, run outside any checkout", async () => {
  const plain = authStatus("gitlab.acme.dev", { PATH: "/usr/bin", GITLAB_HOST: "gl.acme.dev" });
  assert.deepEqual(plain.args, ["auth", "status", "--hostname", "gitlab.acme.dev"]);
  assert.equal(plain.env.GLAB_CHECK_UPDATE, "false");
  assert.equal(plain.env.GLAB_SEND_TELEMETRY, "false", "no usage event to the host");
  assert.equal(plain.env.PATH, "/usr/bin");
  const port = authStatus("gitlab.acme.dev:8443", {});
  assert.deepEqual(port.args, ["auth", "status"], "glab's --hostname refuses host:port");
  assert.equal(port.env.GITLAB_HOST, "gitlab.acme.dev:8443");
  assert.equal(port.env.GLAB_CHECK_UPDATE, "false");
  assert.equal(port.env.GLAB_SEND_TELEMETRY, "false");
  const seen: NodeJS.ProcessEnv[] = [];
  const hosts = new GitlabHosts({ env: {}, run: async (_bin, _args, env) => { seen.push(env); return true; } });
  hosts.start(); hosts.is("gitlab.acme.dev:8443"); await hosts.settled();
  assert.equal(seen[0]?.GITLAB_HOST, "gitlab.acme.dev:8443");
  assert.equal(hosts.is("gitlab.acme.dev:8443"), true);
  const { readFile } = await import("node:fs/promises");
  assert.match(await readFile(join(import.meta.dirname, "../server/gitlab-hosts.ts"), "utf8"), /cwd: tmpdir\(\)/, "glab runs outside any git checkout");
});

// one-forge-module (invariant 334): repositories and PR keys are parsed and PR URLs built only in shared/forge.ts.
const SCAN = ["index.server.ts", "index.client.tsx", "server", "shared", "client"];
/** Vendored or about Follow-up's own GitHub repository, never a tracked PR's. */
const SKIP = [/-source\.ts$/, /^server\/report-issue\//, /^server\/call-plugin\//, /^shared\/forge\.ts$/];
/** Files that may keep their own GitHub-only parse, with why. Each must still need it. */
const EXEMPT: Record<string, string> = {
  "shared/changelog.ts": "reads the plugin's own package.json repository field, which names Follow-up's GitHub repository",
};
const RULES: [string, RegExp][] = [
  ["an owner/name regex", /\[\\w\.-\][+*]\)?\\\/\(?\[\\w\.-\]/],
  ["a \"#\" split of a PR key", /\.(?:split|lastIndexOf|indexOf)\("#"\)/],
  ["a PR URL built by hand", /github\.com\/\$\{|\/pull\/\$\{|merge_requests\/\$\{/],
];
async function files(root: string, dir: string): Promise<string[]> {
  const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => null);
  if (!entries) return [dir];
  return (await Promise.all(entries.map(e => e.isDirectory() ? files(root, join(dir, e.name)) : [join(dir, e.name)]))).flat();
}
test("one-forge-module: no owner/name regex, key split or PR URL outside shared/forge.ts", async () => {
  const root = join(import.meta.dirname, "..");
  const all = (await Promise.all(SCAN.map(d => files(root, d)))).flat().map(f => relative(root, join(root, f)))
    .filter(f => /\.(?:ts|tsx|mjs)$/.test(f) && !SKIP.some(s => s.test(f)));
  assert.ok(all.length > 100, "the sweep sees the source");
  const found: string[] = [];
  const exemptHit = new Set<string>();
  for (const file of all) {
    const text = await readFile(join(root, file), "utf8");
    for (const [what, rule] of RULES) if (rule.test(text)) { if (EXEMPT[file]) exemptHit.add(file); else found.push(`${file}: ${what}`); }
  }
  assert.deepEqual(found, [], "parse or build through shared/forge.ts");
  assert.deepEqual([...exemptHit].sort(), Object.keys(EXEMPT).sort(), "every exemption still needs its own parse");
});

test("gitlab-host-check-is-lazy: a host met again while its check is in flight is asked once, and a yes stands", async () => {
  const asked: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const hosts = new GitlabHosts({ env: {}, run: async (_bin, args) => { asked.push(args.at(-1)!); if (asked.length === 1) { await gate; return true; } return false; } });
  hosts.start();
  hosts.is("gitlab.acme.dev");
  await new Promise(r => setImmediate(r));
  hosts.is("gitlab.acme.dev"); hosts.is("gitlab.acme.dev");
  release();
  await hosts.settled();
  assert.deepEqual(asked, ["gitlab.acme.dev"], "one check per host while it runs");
  assert.equal(hosts.is("gitlab.acme.dev"), true, "a late duplicate never overwrites the yes");
});

test("an explicit http(s) remote keeps its own port; only an ssh remote (or Paseo's key) takes GITLAB_HOST's", () => {
  const hosts = new GitlabHosts({ env: { GITLAB_HOST: "git.acme.dev:8443" }, run: async () => false });
  const gl = (r: string) => repoOfRemote(r, h => h === "git.acme.dev" || hosts.is(h), h => hosts.webHost(h));
  assert.equal(gl("https://git.acme.dev/platform/app.git"), "git.acme.dev/platform/app", "https on its own port stays as written, like its URL");
  assert.equal(gl("https://git.acme.dev:443/platform/app.git"), "git.acme.dev/platform/app", "443 is https's own port");
  assert.equal(prOfUrl("https://git.acme.dev/platform/app/-/merge_requests/3")?.repo, gl("https://git.acme.dev/platform/app.git"), "one key with the URL");
  assert.equal(gl("git@git.acme.dev:platform/app.git"), "git.acme.dev:8443/platform/app");
  assert.equal(gl("ssh://git@git.acme.dev:2222/platform/app.git"), "git.acme.dev:8443/platform/app");
});

test("a merge request URL without /-/ (glab on some self-managed GitLab) reads as the same key; links still use /-/", () => {
  const key = "gitlab.acme.dev/platform/tools/app#12";
  for (const url of ["https://gitlab.acme.dev/platform/tools/app/-/merge_requests/12", "https://gitlab.acme.dev/platform/tools/app/merge_requests/12",
    "https://gitlab.acme.dev/platform/tools/app/merge_requests/12/diffs", "https://gitlab.acme.dev/platform/tools/app/merge_requests/12#note_3"]) {
    const pr = prOfUrl(url);
    assert.equal(pr && prKeyOf(pr.repo, pr.number), key, url);
    assert.equal(parsePrRef(url)?.forge, "gitlab", url);
    assert.equal(classifyUrl(url)?.key, key, url);
    assert.equal(classifyUrl(url)?.url, "https://gitlab.acme.dev/platform/tools/app/-/merge_requests/12", "the link is the /-/ form");
    assert.equal(classifyLink(url)?.key, key, url);
  }
  assert.equal(prOfUrl("https://gitlab.acme.dev:8443/platform/app/merge_requests/5")?.repo, "gitlab.acme.dev:8443/platform/app");
  assert.equal(prOfUrl("https://gitlab.acme.dev/app/merge_requests/5"), null, "a project needs a namespace");
  assert.equal(prUrl("gitlab.acme.dev/platform/tools/app", 12), "https://gitlab.acme.dev/platform/tools/app/-/merge_requests/12");
});
