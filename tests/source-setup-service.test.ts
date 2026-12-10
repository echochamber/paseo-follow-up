import test from "node:test";
import assert from "node:assert/strict";
import { tempDir, testStore } from "./support/store-temp-dir";
import { SourceSetup, SourceSetupStore, type LoginProcess } from "../server/source-setup";
import type { BriefSource, SourcesView } from "../shared/brief-sources";
import { CONNECTORS_URL, INVITE_KEY } from "../shared/source-setup";

// Setup by conversation's worker side. Every server, URL, port and count is invented.

const src = (o: Partial<BriefSource> & Pick<BriefSource, "id">): BriefSource => ({ kind: "skipped", recipe: null, label: o.id.slice(4), server: o.id.slice(4), via: "claude", adds: "", cost: null, on: false, canToggle: true,
  health: "off", detail: null, command: null, readAt: null, readTools: 0, ...o });

async function harness(t: import("node:test").TestContext, opts: { sources?: BriefSource[]; servers?: { name: string; host: "claude" | "codex"; state: string; connector: boolean }[]; login?: string; exitCode?: number } = {}) {
  const dir = await tempDir(t, "source-setup-");
  const store = testStore(SourceSetupStore, dir);
  const runs: { command: string; args: string[] }[] = [];
  const reads: { server: string; tool: string; args: Record<string, unknown> }[] = [];
  const spawned: { command: string; args: string[]; written: string[]; killed: boolean }[] = [];
  const sources = opts.sources ?? [
    src({ id: "mcp:acme-issues", label: "Linear", kind: "recipe", recipe: "linear", health: "off" }),
    src({ id: "mcp:acme-cal", health: "off" }),
    src({ id: "mcp:claude.ai Acme Chat", health: "sign-in" }),
    src({ id: "mcp:acme-auth", health: "sign-in" }),
    src({ id: "gh", kind: "builtin", server: null, via: null, on: true, health: "ok", label: "GitHub" }),
  ];
  const view: SourcesView = { sources, host: "agent", checkedAt: null, error: null, line: { tone: "muted", text: "" }, checking: false, retrying: [], previewing: [] };
  let listings = 0;
  const setup = new SourceSetup({
    store,
    tools: {
      host: () => "agent",
      cached: () => ({ at: 0, host: "agent", matched: [{ server: "acme-issues", recipe: "linear", roles: { list_issues: "list_issues" }, readTools: 2 }],
        tools: [{ server: "acme-issues", name: "list_issues", description: "", props: ["assignee", "limit"], required: [] }] }),
      discover: async () => { throw new Error("not used"); },
      callTool: async (server: string, tool: string, args: Record<string, unknown>) => { reads.push({ server, tool, args }); return JSON.stringify({ issues: [{}, {}, {}] }); },
    } as never,
    sources: { view: async () => view, check: async () => undefined, set: async () => view, settled: async () => undefined },
    reader: () => ({
      servers: async () => opts.servers ?? [
        { name: "acme-issues", host: "claude", state: "connected", connector: false }, { name: "acme-cal", host: "claude", state: "connected", connector: false },
        { name: "claude.ai Acme Chat", host: "claude", state: "sign-in", connector: true }, { name: "acme-auth", host: "claude", state: "sign-in", connector: false },
      ],
      listServers: async () => { listings++; },
    }) as never,
    run: async (command, args) => { runs.push({ command, args }); return ""; },
    spawnLogin: (command, args) => {
      const rec = { command, args, written: [] as string[], killed: false };
      spawned.push(rec);
      let exit!: (code: number | null) => void;
      const exited = new Promise<number | null>(r => { exit = r; });
      const p: LoginProcess = {
        onOutput: cb => { setTimeout(() => cb(opts.login ?? "Visit https://auth.example.com/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A41873%2Fcallback&state=s1\n"), 5); },
        write: text => { rec.written.push(text); setTimeout(() => exit(opts.exitCode ?? 0), 5); },
        exited, kill: () => { rec.killed = true; exit(null); },
      };
      return p;
    },
    now: () => Date.parse("2026-03-04T09:00:00Z"),
  });
  return { setup, runs, reads, spawned, store, listings: () => listings };
}

test("scan reads the CLIs' lists only: no listing turn, no read", async t => {
  const h = await harness(t);
  const card = await h.setup.scan();
  assert.equal(h.reads.length, 0);
  assert.equal(h.listings(), 0);
  assert.deepEqual(card.found.map(r => [r.label, r.state]), [["acme-issues", "Connected"], ["acme-cal", "Connected"], ["Acme Chat", "Needs sign-in"], ["acme-auth", "Needs sign-in"]]);
  assert.equal(card.found[2].via, "claude.ai connector");
  assert.equal(card.found[0].kind, "Linear");
});

test("test: one read of that server, fitted to its tool, kept as a count; a server needing sign-in isn't read", async t => {
  const h = await harness(t);
  const r = await h.setup.test("acme-issues");
  assert.equal(r.line, "Read 3 issues");
  assert.deepEqual(h.reads, [{ server: "acme-issues", tool: "list_issues", args: { assignee: "me", limit: 25 } }]);
  assert.equal((await h.store.read()).tested["acme-issues"]?.line, "Read 3 issues");
  const s = await h.setup.test("claude.ai Acme Chat");
  assert.equal(s.line, "Sign in first");
  assert.equal(h.reads.length, 1);
  // A found server no turn has looked at gets its one listing turn first (the developer's explicit test).
  await h.setup.test("acme-cal");
  assert.equal(h.listings(), 1);
  await assert.rejects(h.setup.test("nope"), /isn't one of the servers/);
});

test("connect (invariant 340): the dry run runs nothing; apply runs exactly the argv it showed, once per call", async t => {
  const h = await harness(t);
  const input = { name: "acme-calendar", url: "https://cal.example.com/mcp" };
  const plan = await h.setup.plan(input);
  assert.equal(plan.command, "claude mcp add --transport http --scope user acme-calendar https://cal.example.com/mcp");
  assert.equal(h.runs.length, 0);
  assert.equal(h.setup.applied, 0);
  const done = await h.setup.apply(input);
  assert.deepEqual(h.runs, [{ command: "claude", args: ["mcp", "add", "--transport", "http", "--scope", "user", "acme-calendar", "https://cal.example.com/mcp"] }]);
  assert.equal(done.command, plan.command);
  // A name already listed is refused at the dry run and at the apply; a bad address never runs.
  await assert.rejects(h.setup.plan({ name: "acme-cal", url: "https://cal.example.com/mcp" }), /already connected/);
  await assert.rejects(h.setup.apply({ name: "acme-cal", url: "https://cal.example.com/mcp" }), /already connected/);
  await assert.rejects(h.setup.apply({ name: "acme-x", url: "http://cal.example.com/mcp" }), /https/);
  assert.equal(h.runs.length, 1);
});

test("sign-in: a connector gets claude.ai's link and no login; a CLI login runs headless, its link handed over", async t => {
  const h = await harness(t);
  const c = await h.setup.signIn("claude.ai Acme Chat");
  assert.deepEqual([c.url, c.paste, c.connector], [CONNECTORS_URL, false, true]);
  assert.equal(h.spawned.length, 0);
  const l = await h.setup.signIn("acme-auth");
  assert.deepEqual(h.spawned[0].args, ["mcp", "login", "--no-browser", "acme-auth"]);
  assert.equal(h.spawned[0].command, "claude");
  assert.equal(l.paste, true);
  assert.match(l.url, /^https:\/\/auth\.example\.com\/authorize/);
});

test("sign-in callback (invariant 341): refused for another host or port; the right one goes to the login's input once, never again", async t => {
  const h = await harness(t);
  await h.setup.signIn("acme-auth");
  await assert.rejects(h.setup.signIn("acme-auth", "http://evil.example.com:41873/callback?code=x"), /localhost/);
  await assert.rejects(h.setup.signIn("acme-auth", "http://localhost:41874/callback?code=x"), /port/);
  assert.deepEqual(h.spawned[0].written, []);
  const ok = "http://localhost:41873/callback?code=x&state=s1";
  const done = await h.setup.signIn("acme-auth", ok);
  assert.equal(done.done, true);
  assert.deepEqual(h.spawned[0].written, [`${ok}\n`]);
  // Reused: a new login for the same server, the same port, the same address: refused before anything is written.
  await h.setup.signIn("acme-auth");
  await assert.rejects(h.setup.signIn("acme-auth", ok), /already used/);
  assert.deepEqual(h.spawned[1].written, []);
  // No login running: refused.
  h.setup.close();
  await assert.rejects(h.setup.signIn("acme-auth", "http://localhost:41873/callback?code=y"), /isn't running/);
});

test("the invite: shown until a source is on or it's removed; Remove is recorded and Undo brings it back", async t => {
  const h = await harness(t);
  const ctx = { hasData: true, anyOn: false, defaultsOn: false, setupOn: true };
  assert.equal((await h.setup.invite(ctx))?.key, INVITE_KEY);
  await h.setup.removeInvite();
  assert.equal(await h.setup.invite(ctx), null);
  await assert.rejects(h.setup.removeInvite(), /already removed/);
  await h.setup.removeInvite(true);
  assert.ok(await h.setup.invite(ctx));
  await h.setup.noteOn();
  assert.equal(await h.setup.invite(ctx), null, "a source turned on once: never again, even if turned off later");
});

test("the invite's age is from when it first showed, never a fixed date (2026-12-09: a new host read 62d)", async t => {
  const h = await harness(t);
  const ctx = { hasData: true, anyOn: false, defaultsOn: false, setupOn: true };
  const first = await h.setup.invite(ctx);
  assert.equal(first?.since, "2026-03-04T09:00:00.000Z");
  assert.equal((await h.setup.invite(ctx))?.since, first?.since, "the same row keeps its time");
});
