import test from "node:test";
import assert from "node:assert/strict";
import { GENERIC_ALIASES, parseSource, projectAliases, projectsNamed, resolveWhere, type WhereInput, type WhereProject } from "../shared/dispatch";
import { ambiguousNote } from "../shared/new-view";

// the-words-name-the-project (#634): a plain-text task that names a project (its name, folder or repository, as a
// whole alias, any case) gets that project as an editable guess, "From your words". Several named: ask, with them
// first. A manual pick wins, and the guess is a function of the words alone, so it changes only when they do.

const P = (id: string, name: string, repo: string | null, path: string): WhereProject => ({ id, name, repo, worktree: true, path });
const projects = [
  P("web", "Acme Web", "acme/storefront", "/home/user/code/acme-web"),
  P("api", "api-gateway", "example/api-gateway", "/home/user/code/gateway"),
  P("app", "app", "example/app", "/home/user/code/app"),
  P("ops", "Ops", null, "/home/user/ops-tools"),
];
const where = (words: string, over: Partial<WhereInput> = {}) =>
  resolveWhere({ source: parseSource(words), projects, rules: {}, learned: {}, lastProjectId: "ops", noTeam: "last", ...over });

test("a whole alias matches: name, multi-word name, folder basename, repository name or owner/repo, any case", () => {
  const ids = (s: string) => projectsNamed(s, projects).map(m => m.id);
  assert.deepEqual(ids("Fix the checkout banner in acme web"), ["web"], "multi-word name");
  assert.deepEqual(ids("Bump deps in ACME-WEB."), ["web"], "folder basename, any case, before punctuation");
  assert.deepEqual(ids("storefront: the cart total is off"), ["web"], "repository name");
  assert.deepEqual(ids("see example/api-gateway for the retry bug"), ["api"], "owner/repo");
  assert.deepEqual(ids("api-gateway returns 502 on retries"), ["api"], "hyphenated name");
  assert.deepEqual(ids("Clean up ops-tools scripts"), ["ops"]);
});

test("only whole aliases: parts of a hyphenated word or a longer word never match", () => {
  const ids = (s: string) => projectsNamed(s, projects).map(m => m.id);
  assert.deepEqual(ids("the gateway-v2 rollout"), [], "gateway is the api folder, but gateway-v2 is another word");
  assert.deepEqual(ids("rewrite the application shell"), [], "app inside application");
  assert.deepEqual(ids("the acme web-socket layer"), [], "acme web followed by -socket isn't the whole alias");
  assert.deepEqual(ids("webhooks for opsgenie"), []);
});

test("several aliases of one project count as one match", () => {
  const m = projectsNamed("Acme Web (acme-web, acme/storefront) needs a new banner", projects);
  assert.deepEqual(m.map(x => x.id), ["web"]);
  assert.equal(m[0].alias, "Acme Web", "the first alias that matched in the words");
});

test("with The project you used last: one named project is an editable guess From your words", () => {
  const w = where("The api-gateway times out on long uploads");
  assert.equal(w.projectId, "api");
  assert.equal(w.how, "words");
  assert.equal(w.guess, true, "drawn as a guess, one tap to change");
  assert.equal(w.reason, "From your words: api-gateway");
});

test("several named projects ask which one, matches first, the whole picker still there", () => {
  const w = where("Move the retry helper from example/app into api-gateway");
  assert.equal(w.projectId, null);
  assert.equal(w.how, "ambiguous");
  assert.deepEqual(w.candidates.slice(0, 2).map(c => c.id).sort(), ["api", "app"]);
  assert.ok(w.candidates.slice(0, 2).every(c => c.named), "matches are marked");
  assert.equal(w.candidates.length, projects.length, "every project stays pickable");
  assert.match(w.reason, /^Which project\? Your words name /);
  assert.equal(ambiguousNote(null, w.reason).ask, "Which project?");
});

test("with Ask which project: one match is still asked, but listed first", () => {
  const w = where("Clean up ops-tools scripts", { noTeam: "ask", lastProjectId: "app" });
  assert.equal(w.how, "ambiguous");
  assert.equal(w.candidates[0].id, "ops"); assert.equal(w.candidates[0].named, true);
  assert.equal(w.candidates[1].id, "app", "then the last used, as before");
});

test("no match keeps today's behaviour", () => {
  const w = where("Fix the flaky login test");
  assert.equal(w.how, "last"); assert.equal(w.projectId, "ops"); assert.equal(w.reason, "Guess: last used project");
  assert.equal(where("Fix the flaky login test", { noTeam: "ask" }).how, "ambiguous");
});

test("a manual pick always wins, and only plain text is read for project names", () => {
  assert.equal(where("The api-gateway times out", { picked: "app" }).projectId, "app");
  // A link names its own repository (a-source-names-its-own-repo-and-holder); its words aren't searched.
  const link = resolveWhere({ source: parseSource("https://github.com/example/app/issues/7"), projects, rules: {}, learned: {}, lastProjectId: "ops", noTeam: "last" });
  assert.equal(link.how, "link");
});

test("the guess changes only when the words do", () => {
  const a = where("The api-gateway times out on long uploads");
  const b = where("The api-gateway times out on long uploads");
  assert.deepEqual(a, b);
  assert.equal(where("The api-gateway times out on long uploads, again", { lastProjectId: "app" }).projectId, "api", "the last used project doesn't move it");
});

test("a generic single word never drives the guess: under 4 letters or a common tech word", () => {
  const ids = (s: string) => projectsNamed(s, projects).map(m => m.id);
  assert.deepEqual(ids("the app crashes on launch"), [], "app is the app project's name, folder and repo name, all generic");
  assert.deepEqual(ids("Ops asked for a new dashboard"), [], "Ops is under 4 letters");
  assert.deepEqual(ids("fix the crash in example/app"), ["app"], "a generic project is still named by its owner/repo");
  assert.ok(!projectAliases({ name: "app", repo: "example/app", path: "/home/user/code/app" }).includes("app"));
  const generic = [P("w", "web", "example/web", "/home/user/web"), P("s", "Server", "example/server", "/home/user/server")];
  for (const word of ["web", "Server", "server"]) assert.deepEqual(projectsNamed(`the ${word} is slow`, generic), [], word);
  assert.deepEqual(projectsNamed("see example/web for it", generic).map(m => m.id), ["w"]);
  for (const word of ["app", "web", "api", "server", "client", "core", "docs", "site", "ui", "backend", "frontend", "mobile", "infra", "tools", "utils", "common", "shared", "main"])
    assert.ok(GENERIC_ALIASES.has(word), word);
});

test("hyphenated, multi-word and distinctive single-word aliases still match", () => {
  const ids = (s: string) => projectsNamed(s, projects).map(m => m.id);
  assert.deepEqual(ids("storefront: the cart total is off"), ["web"], "a distinctive single word");
  assert.deepEqual(ids("api-gateway returns 502"), ["api"], "hyphenated, though api alone is generic");
  assert.deepEqual(ids("the acme web banner"), ["web"], "multi-word, though web alone is generic");
  const mw = [P("m", "web app", null, "/home/user/x")];
  assert.deepEqual(projectsNamed("the web app login", mw).map(m => m.id), ["m"], "a multi-word alias of generic words");
});

test("with The project you used last: a generic word keeps the last used guess", () => {
  const w = where("the app crashes on launch", { lastProjectId: "web" });
  assert.equal(w.how, "last"); assert.equal(w.projectId, "web");
});
