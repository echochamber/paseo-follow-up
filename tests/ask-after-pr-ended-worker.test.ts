import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fakeServer, hangingHost, type Registered } from "./support/hanging-host";
import { until } from "./support/until";

/**
 * Invariant 210, `pr-linked-asks-expire`, on the real worker: contribute() from index.server.ts, its own needs_you
 * handler, turn events, GitHub reads over HTTP, its merge action and the inbox loop. Only Paseo, GitHub and `gh` are
 * fakes. A linked ask closes when a PR that read open at the call ended after it by GitHub's time, never because the PR
 * had already ended when the agent asked, and never on Follow-up's own clock.
 *
 * Everything server-side is imported after hangingHost(): index.server.ts and server/daemon.ts read PASEO_HOME at import.
 */
const WORKSPACE = "workspace";
const AGENT = "main-agent";
type Pull = { state: "OPEN" | "MERGED" | "CLOSED"; at: string | null };

/** GitHub's GraphQL for these PRs. A merge or close time goes out only when the query asks for that field. */
async function github(pulls: Map<number, Pull>) {
  let held: { number: number; reached: boolean; released: Promise<void> } | null = null;
  const server = createServer(async (req, res) => {
    let raw = ""; for await (const chunk of req) raw += chunk;
    const send = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url !== "/graphql") return send(404, { message: "Not Found" });
    const { query } = JSON.parse(raw) as { query: string };
    // A probe (the change-first read) gets nothing it can compare, so every read is a full one.
    if (/r0:repository/.test(query)) return send(200, { data: {} });
    if (held && query.includes(`pullRequest(number:${held.number})`)) { held.reached = true; await held.released; }
    const rules = { pageInfo: { hasNextPage: false }, nodes: [] };
    const repository: Record<string, unknown> = { defaultBranchRef: { name: "main", branchProtectionRule: null, rules } };
    for (const [, alias, number] of query.matchAll(/(p\d+):pullRequest\(number:(\d+)\)/g)) {
      const p = pulls.get(Number(number))!;
      repository[alias!] = {
        number: Number(number), title: "Add backoff", url: `https://github.com/example/app/pull/${number}`, state: p.state, updatedAt: new Date().toISOString(),
        headRefOid: "abc1234", headRefName: `backoff-${number}`, baseRefName: "main", isDraft: false, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: "APPROVED",
        isInMergeQueue: false, autoMergeRequest: null, mergeCommit: null, author: { login: "alice" },
        ...(/\bmergedAt\b/.test(query) ? { mergedAt: p.state === "MERGED" ? p.at : null } : {}),
        ...(/\bclosedAt\b/.test(query) ? { closedAt: p.state === "OPEN" ? null : p.at } : {}),
        reviewRequests: { pageInfo: { hasNextPage: false }, nodes: [] }, latestReviews: { pageInfo: { hasNextPage: false }, nodes: [] },
        baseRef: { branchProtectionRule: null, rules, associatedPullRequests: { nodes: [] } }, reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] },
        commits: { nodes: [{ commit: { oid: "abc1234", statusCheckRollup: null } }] },
      };
    }
    send(200, { data: { rateLimit: { cost: 1, remaining: 4000, resetAt: "2099-01-01T00:00:00Z", limit: 5000 }, repository } });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  /** Leaves every read of this PR unanswered until released; the answer then says what GitHub says by then. */
  const hold = (number: number) => {
    let open!: () => void;
    const read = { number, reached: false, released: new Promise<void>(resolve => { open = resolve; }) };
    held = read;
    return { reached: () => read.reached, release: () => { held = null; open(); } };
  };
  return { hold, url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }) };
}

test("pr-linked-asks-expire: the real worker keeps an ask filed after its PR ended, and closes one the PR outlived", { timeout: 180_000 }, async t => {
  const host = await hangingHost();
  t.after(() => host.close());
  const pulls = new Map<number, Pull>();
  const hub = await github(pulls);
  t.after(() => hub.close());
  process.env.FOLLOW_UP_GITHUB_API = hub.url;
  process.env.GH_TOKEN = "fixture-token";
  await writeFile(join(host.root, "bin", "gt"), "#!/bin/sh\nexit 1\n");
  // `gh pr merge` says it started, then holds its acknowledgment until the test releases it.
  const merging = join(host.root, "merge-started"); const release = join(host.root, "merge-release");
  await writeFile(join(host.root, "bin", "gh"), `#!/bin/sh\n[ "$1 $2" = "pr merge" ] || exit 0\n: > '${merging}'\nwhile [ ! -f '${release}' ]; do sleep 0.05; done\nrm -f '${merging}' '${release}'\n`);

  // Paseo: one idle main agent, whose every turn ends with a plain reply.
  const agent = { id: AGENT, provider: "pi", cwd: "/fixture", title: "Main", createdAt: new Date().toISOString(), workspaceId: WORKSPACE, status: "idle", archivedAt: null, labels: {}, parentAgentId: null, lastUserMessageAt: null, pendingPermissions: [], activeTurn: null };
  const page = <T>(entries: T[]) => async () => ({ entries, pageInfo: { hasMore: false, nextCursor: null } });
  const daemon: Record<string, unknown> = {
    connectionState: { status: "connected" },
    fetchAgents: page([{ agent }]), fetchWorkspaces: page([{ id: WORKSPACE, name: "Billing retries" }]),
    listProjects: async () => ({ projects: [] }), fetchAgent: async () => ({ agent }), listProviderSubagents: async () => ({ subagents: [] }),
    fetchAgentTimeline: async () => ({ entries: [{ item: { type: "assistant_message", text: "Asked." }, seqStart: 1, seqEnd: 1 }], startCursor: { epoch: "e", seq: 1 }, endCursor: { epoch: "e", seq: 1 }, epoch: "e", reset: false, hasOlder: false, hasNewer: false, error: null, gap: false, staleCursor: false }),
    getLastServerInfoMessage: () => ({ version: "0.15.2", features: {} }), listPlugins: async () => [],
  };
  class FakeDaemon { constructor() { return new Proxy(daemon, { get: (target, key) => key === "then" ? undefined : target[key as string] ?? (async () => ({})) }) as never; } }
  const scope = globalThis as unknown as { require: NodeJS.Require };
  const real = scope.require;
  scope.require = Object.assign((id: string) => id === "@getpaseo/client/internal/daemon-client" ? { DaemonClient: FakeDaemon } : real(id), real) as NodeJS.Require;
  t.after(() => { scope.require = real; });

  // The inbox loop is the worker's 15 s timer: run it sooner, and count its finished passes.
  const timer = globalThis.setTimeout;
  let passes = 0;
  globalThis.setTimeout = ((run: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
    const loop = ms === 15_000 && String(run).includes("inboxLoop");
    if (loop) passes++;
    return timer(run, loop ? 100 : ms, ...rest);
  }) as typeof setTimeout;
  t.after(() => { globalThis.setTimeout = timer; });

  const { stateSchema } = await import("../shared/model");
  const { emptyInbox } = await import("../shared/inbox");
  const { workspace } = await import("./fixtures");
  const now = new Date().toISOString();
  await writeFile(join(host.directory, "state.json"), JSON.stringify(stateSchema.parse({ version: 1, workspaces: [workspace({ id: WORKSPACE, mainAgentId: AGENT, title: "Billing retries", prs: [], updatedAt: now })] })));
  await writeFile(join(host.directory, "inbox.json"), JSON.stringify({ ...emptyInbox(), importedAt: now, primedAt: now, notifiedAt: now }));

  const { default: contribute } = await import("../index.server");
  const { server, handlers } = fakeServer();
  const events = new Map<string, ((event: unknown, context: unknown) => unknown)[]>();
  (server as { on: unknown }).on = (name: string, handler: (event: unknown, context: unknown) => unknown) => { events.set(name, [...events.get(name) ?? [], handler]); return () => undefined; };
  const stop = contribute(server as never) as unknown as () => Promise<void>;
  t.after(() => stop());
  const paseo = { agents: { ref: () => ({ refresh: async () => ({ agent }), timeline: { append: async () => undefined } }) } };
  const call = async <T = unknown>(name: string, input: unknown) => { const h = handlers.get(name) as Registered; return await h.run(await h.input.parseAsync(input), { paseo }) as T; };
  const emit = (name: string, event: object) => { for (const handler of events.get(name) ?? []) void (async () => handler(event, { paseo }))().catch(() => undefined); };

  type Brief = { turnId: string | null; state: string; outcome: string | null };
  const brief = async () => (await call<{ brief: Brief | null }>("follow.inbox-brief", { agentId: AGENT })).brief;
  const row = async () => (await call<{ rows: { agentId: string; turnStartedAt?: string | null; needs?: { reasons: { reason: string }[] } | null }[] }>("follow.inbox-list", {})).rows.find(r => r.agentId === AGENT);
  const asking = async () => !!(await row())?.needs?.reasons.some(r => r.reason === "finished");
  const stored = async (number: number) => (await call<{ workspace: { prs: { number: number; snapshot: { state: string } | null }[] } }>("follow.get", { workspaceId: WORKSPACE })).workspace.prs.find(p => p.number === number)?.snapshot?.state;
  /** GitHub changes, and Follow-up reads it (the developer's Refresh). */
  const read = async (number: number, pull: Pull) => {
    pulls.set(number, pull);
    await until(async () => { await call("follow.refresh", { workspaceId: WORKSPACE }); return await stored(number) === pull.state; }, `#${number} read as ${pull.state}`, 30_000);
  };
  const register = async (number: number, pull: Pull) => {
    pulls.set(number, pull);
    await call("follow.register-pr", { agentId: AGENT, repo: "example/app", number, stack: `Backoff ${number}` });
    await read(number, pull);
  };
  /** Two more passes of the inbox loop: at least one began after everything above. */
  const observed = async () => { const from = passes; await until(() => passes >= from + 2, "two more inbox passes", 30_000); };
  const turn = async (turnId: string, ask: string, kind: "action" | "review", pr: number, during?: () => Promise<void>) => {
    emit("agent.turn_started", { agent, turnId });
    // The hook runs in the background: a call made before the inbox has the turn would not count as this turn's.
    await until(async () => !!(await row())?.turnStartedAt, `the start of ${turnId}`, 30_000);
    await call("follow.needs-you", { agentId: AGENT, ask, kind, links: [{ label: "PR", pr: `#${pr}` }] });
    await during?.();
    emit("agent.turn_ended", { agent, turnId, outcome: { kind: "completed" } });
    await until(async () => (await brief())?.turnId === turnId, `the brief of ${turnId}`, 30_000);
  };
  const earlier = () => new Date(Date.now() - 3_600_000).toISOString();
  /** GitHub reports whole seconds, so a transition after a call is at least in the next one. */
  const later = async () => { const next = (Math.floor(Date.now() / 1000) + 1) * 1000; await until(() => Date.now() >= next, "GitHub's next whole second"); return new Date(next).toISOString().replace(".000Z", "Z"); };
  await call("follow.list", {});
  // Each case has its own PRs and turns on the one worker; a failing case leaves the others to run.

  type Snapshot = { state: string; mergedAt?: string | null; endedAt?: string | null };
  const snapshot = async (number: number) => (await call<{ workspace: { prs: { number: number; snapshot: Snapshot | null }[] } }>("follow.get", { workspaceId: WORKSPACE })).workspace.prs.find(p => p.number === number)!.snapshot!;
  const record = async () => JSON.parse(await readFile(join(host.directory, "hook-state", `needs-you-${AGENT}.json`), "utf8")) as { at: number; openPrs: string[] };
  const second = () => new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
  /**
   * Parks Follow-up's refresh inside a read of this PR. Refreshes run one at a time, so until the read is released no
   * other can start or save: what happens meanwhile reaches the saved PR only through Follow-up's merge action.
   */
  const parkReads = async (number: number) => {
    const read = hub.hold(number);
    await until(async () => { await call("follow.refresh", { workspaceId: WORKSPACE }); return read.reached(); }, `a read of #${number} held`, 30_000);
    return read.release;
  };
  /** The developer's Merge in Follow-up, up to `gh pr merge` waiting to acknowledge. */
  const startMerge = async (number: number) => {
    const plan = await call<{ id: string }>("follow.prepare-pr-action", { workspaceId: WORKSPACE, prKey: `example/app#${number}`, kind: "merge" });
    const done = call<{ state: string; merge?: string }>("follow.confirm-pr-action", { planId: plan.id, scope: "target" });
    await until(() => readFile(merging).then(() => true, () => false), "gh pr merge started", 30_000);
    return async () => { await writeFile(release, ""); assert.deepEqual([(await done).state, (await done).merge], ["submitted", "merged"]); };
  };

  await t.test("an ask filed after its PR merged or closed stays in Needs you", async () => {
    await register(12, { state: "MERGED", at: earlier() });
    await turn("t1", "Check production after #12", "action", 12);
    await observed();
    assert.deepEqual([(await brief())?.state, await asking()], ["open", true], "an Action filed after the merge stays in Needs you");
    await register(13, { state: "CLOSED", at: earlier() });
    await turn("t2", "Review why #13 was closed", "review", 13);
    await observed();
    assert.deepEqual([(await brief())?.state, await asking()], ["open", true], "a Review filed after the close stays in Needs you");
  });
  await t.test("a merge between the call and the turn end closes the ask, and the ask repeated afterwards stays", async () => {
    await register(14, { state: "OPEN", at: null });
    await turn("t3", "Merge #14", "action", 14, async () => read(14, { state: "MERGED", at: await later() }));
    await until(async () => (await brief())?.state === "superseded", "the moot ask closed", 30_000);
    assert.equal((await brief())?.outcome, "No longer needed · the PR moved on");
    assert.equal(await asking(), false);

    // The later call is the one that carries the ask now.
    await turn("t4", "Merge #14", "action", 14);
    await observed();
    assert.deepEqual([(await brief())?.state, await asking()], ["open", true], "the same ask repeated after the merge stays");
  });
  await t.test("a PR closed after the turn closes its review", async () => {
    await register(15, { state: "OPEN", at: null });
    await turn("t5", "Review #15", "review", 15);
    await observed();
    assert.equal((await brief())?.state, "open");
    await read(15, { state: "CLOSED", at: await later() });
    await until(async () => (await brief())?.state === "superseded", "the moot ask closed", 30_000);
    assert.equal(await asking(), false);
  });
  await t.test("Follow-up's own merge time, written when gh acknowledges, never closes an ask made after GitHub merged", async () => {
    await register(17, { state: "OPEN", at: null });
    const acknowledge = await startMerge(17);
    const release = await parkReads(17);
    try {
      const mergedBefore = second();
      pulls.set(17, { state: "MERGED", at: mergedBefore });
      await turn("t6", "Check production after #17", "action", 17, async () => {
        try { assert.equal((await snapshot(17)).state, "OPEN", "Follow-up hasn't read the merge when the agent asks"); }
        finally { await acknowledge(); }
      });
      const own = await snapshot(17);
      assert.ok(Date.parse(own.mergedAt!) >= (await record()).at, "the saved merge time is after the call");
      assert.equal(own.endedAt, undefined, "and it is Follow-up's, not GitHub's");
      await observed();
      assert.deepEqual([(await brief())?.state, await asking()], ["open", true], "Follow-up's own merge time never closes an ask");
      release();
      await until(async () => { await call("follow.refresh", { workspaceId: WORKSPACE }); return (await snapshot(17)).endedAt === mergedBefore; }, "GitHub's time for #17", 30_000);
      await observed();
      assert.deepEqual([(await brief())?.state, await asking()], ["open", true], "GitHub's time is before the call");
    } finally { release(); }
  });
  await t.test("an ask made before the developer merges in Follow-up closes once GitHub has been read", async () => {
    await register(18, { state: "OPEN", at: null });
    await turn("t7", "Merge #18", "action", 18);
    const finish = await startMerge(18);
    const release = await parkReads(18);
    try {
      pulls.set(18, { state: "MERGED", at: await later() });
      await finish();
      await observed();
      assert.equal((await brief())?.state, "open", "no time from GitHub yet");
      release();
      await until(async () => { await call("follow.refresh", { workspaceId: WORKSPACE }); return (await brief())?.state === "superseded"; }, "the ask closed after GitHub's read", 30_000);
      assert.equal(await asking(), false);
    } finally { release(); }
  });
  await t.test("a PR read merged at the call is no later transition, even with GitHub's clock ahead", async () => {
    await register(19, { state: "MERGED", at: new Date(Date.now() + 60_000).toISOString() });
    await turn("t8", "Check production after #19", "action", 19);
    await observed();
    assert.deepEqual([(await brief())?.state, await asking()], ["open", true], "a PR read ended at the call is no later transition");
  });
  await t.test("an incomplete timestamp is an unknown time", async () => {
    await register(20, { state: "OPEN", at: null });
    await turn("t9", "Merge #20", "action", 20);
    await read(20, { state: "MERGED", at: "2027" });
    await observed();
    assert.deepEqual([(await brief())?.state, await asking()], ["open", true], "an incomplete time is unknown");
  });
});
