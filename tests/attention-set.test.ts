import test from "node:test";
import assert from "node:assert/strict";
import { testStore, tempDir } from "./support/store-temp-dir";
import { Alerts, type AlertsStore, type CallPluginFn } from "../server/alerts";
import { ALERT_TTL, alertRowWords, applySet, attentionSetInput, type AttentionSetInput } from "../shared/alerts";
import { needsYou } from "../shared/attention";
import { workspaceHeadline } from "../shared/headline";
import { dismissItem } from "../server/dismiss";
import { violations } from "../shared/status-invariants";
import type { Workspace } from "../shared/model";
import { clock, workspace } from "./fixtures";

// another-plugin-s-ask-is-one-needs-you-row (invariant 262, 2026-12-05): another plugin hands Follow-up what only a
// person can fix through follow.attention-set; each item is one Needs-you row with at most one button that runs the
// plugin's own RPC. Every string and number here is invented.

const SOURCE = "disk-watch";
const set = (patch: Partial<AttentionSetInput> = {}): AttentionSetInput => attentionSetInput.parse({
  source: SOURCE,
  items: [{ key: "disk", workspaceId: "ws-tracked", title: "Disk at 97%", detail: "3 GB left on /data", severity: "critical", action: { label: "Clear cache", plugin: SOURCE, rpc: "cache.clear", input: { volume: "/data" } } }],
  ...patch,
});

/** A store over plain workspaces: counts each workspace write, as the worker's Store would make it. */
function fakeStore(list: Workspace[]): AlertsStore & { workspaces: Workspace[]; writes: string[] } {
  const s = {
    workspaces: list, writes: [] as string[],
    async snapshot() { return { workspaces: s.workspaces }; },
    async mutateWorkspace<T>(id: string, work: (w: Workspace) => T | Promise<T>): Promise<T> {
      const i = s.workspaces.findIndex(w => w.id === id);
      if (i < 0) throw new Error("no workspace");
      const draft = structuredClone(s.workspaces[i]!);
      const value = await work(draft);
      if (JSON.stringify(draft) !== JSON.stringify(s.workspaces[i])) { s.workspaces = s.workspaces.with(i, draft); s.writes.push(id); }
      return value;
    },
  };
  return s;
}

async function setup(t: { after(fn: () => Promise<void> | void): void }, call: CallPluginFn = async () => ({ status: "ok", value: {} })) {
  const dir = await tempDir(t, "attention-set-");
  let now = clock;
  const store = fakeStore([workspace({ id: "ws-tracked", title: "acme-web" }), workspace({ id: "ws-quiet", title: "acme-docs" }), workspace({ id: "ws-off", title: "acme-old", enable_tracking: false })]);
  const calls: { plugin: string; method: string; input: unknown }[] = [];
  const alerts = testStore(Alerts, dir, store, (async (plugin, method, input, opts) => { calls.push({ plugin, method, input }); return call(plugin, method, input, opts); }) as CallPluginFn, () => now);
  const ws = (id: string) => store.workspaces.find(w => w.id === id)!;
  return { alerts, store, calls, ws, dir, tick: (ms: number) => { now += ms; }, now: () => now };
}

test("the contract refuses a button that calls another plugin, duplicate keys, a TTL out of range and a big input", () => {
  const item = { key: "k", title: "RAM at 96%", severity: "warning" as const };
  assert.equal(attentionSetInput.safeParse({ source: SOURCE, items: [{ ...item, action: { label: "Free memory", plugin: "someone-else", rpc: "x" } }] }).success, false);
  assert.equal(attentionSetInput.safeParse({ source: SOURCE, items: [item, item] }).success, false);
  assert.equal(attentionSetInput.safeParse({ source: SOURCE, ttlMs: 1_000, items: [] }).success, false);
  assert.equal(attentionSetInput.safeParse({ source: SOURCE, ttlMs: ALERT_TTL.max + 1, items: [] }).success, false);
  assert.equal(attentionSetInput.safeParse({ source: "Not An Id", items: [] }).success, false);
  assert.equal(attentionSetInput.safeParse({ source: SOURCE, items: [{ ...item, action: { label: "Go", plugin: SOURCE, rpc: "x", input: { blob: "x".repeat(5000) } } }] }).success, false);
  assert.equal(attentionSetInput.safeParse({ source: SOURCE, items: Array.from({ length: 21 }, (_, i) => ({ ...item, key: `k${i}` })) }).success, false);
  // The contract's own example parses as written.
  assert.equal(attentionSetInput.safeParse({ source: "ram-watch", ttlMs: 900_000, items: [{ key: "ram", title: "RAM at 96%", severity: "critical", action: { label: "Free memory", plugin: "ram-watch", rpc: "ram.free", input: {} } }] }).success, true);
});

test("each call replaces the source's set: a resend keeps the first time and the failure while the item reads the same", () => {
  const now = clock;
  const first = applySet([], set(), now);
  const failed = first.map(a => ({ ...a, failed: { at: new Date(now).toISOString(), text: "disk-watch didn't answer in time." } }));
  const resent = applySet(failed, set(), now + 60_000);
  assert.equal(resent[0]!.since, first[0]!.since);
  assert.ok(resent[0]!.failed, "the same item keeps its button's failure");
  assert.equal(Date.parse(resent[0]!.expiresAt), now + 60_000 + ALERT_TTL.default);
  const changed = applySet(failed, set({ items: [{ key: "disk", title: "Disk at 99%", severity: "critical" }] }), now + 60_000);
  assert.equal(changed[0]!.failed, null, "a new title is a new fact");
  const other = applySet(first, attentionSetInput.parse({ source: "ram-watch", items: [] }), now);
  assert.equal(other.length, 1, "another source's call never touches this source's items");
  assert.deepEqual(applySet(first, set({ items: [] }), now), []);
});

test("an item about a tracked workspace is one of its Needs-you items, ranked by severity, headlined in the plugin's words", async t => {
  const { alerts, ws, store } = await setup(t);
  const reply = await alerts.set(set());
  assert.equal(reply.accepted, 1);
  const w = { ...ws("ws-tracked"), hold: "The developer paused Follow-up" };
  const items = needsYou(w, clock);
  assert.deepEqual(items.map(i => i.kind), ["alert", "hold"], "a critical item comes before the hold");
  const head = workspaceHeadline(items)!;
  assert.equal(head.word, "Urgent");
  assert.equal(head.line, "Disk at 97%", "the row's line is the plugin's own title");
  assert.deepEqual(store.writes, ["ws-tracked"], "only the workspace it is about is written");
  assert.deepEqual(await alerts.homeRows(), [], "nothing goes to Home");
  assert.deepEqual(violations(ws("ws-tracked"), clock), []);
  // A warning sits after the hold.
  await alerts.set(set({ items: [{ key: "disk", workspaceId: "ws-tracked", title: "Disk at 91%", severity: "warning" }] }));
  assert.deepEqual(needsYou({ ...ws("ws-tracked"), hold: "paused" }, clock).map(i => i.kind), ["hold", "alert"]);
  assert.equal(workspaceHeadline(needsYou(ws("ws-tracked"), clock))!.key, "action");
  // say-it-once holds without a detail too.
  await alerts.set(set({ items: [{ key: "disk", workspaceId: "ws-tracked", title: "RAM at 96%", severity: "warning" }] }));
  assert.deepEqual(violations(ws("ws-tracked"), clock), []);
});

test("no workspace, or one Follow-up doesn't track, is a Home-level row; never a made-up workspace", async t => {
  const { alerts, store } = await setup(t);
  await alerts.set(set({ items: [
    { key: "ram", title: "RAM at 96%", severity: "warning" },
    { key: "old", workspaceId: "ws-off", title: "Transfer stopped", severity: "critical" },
    { key: "gone", workspaceId: "ws-nowhere", title: "Send failed", severity: "warning" },
  ] }));
  const rows = await alerts.homeRows();
  assert.deepEqual(rows.map(a => a.key), ["old", "gone", "ram"], "critical first, then the oldest (ties by id)");
  assert.deepEqual(store.writes, [], "no workspace written");
  assert.equal(store.workspaces.some(w => w.alerts?.length), false);
  assert.equal(alertRowWords(rows[0]!, "acme-old").line, "In acme-old");
  assert.match(alertRowWords(rows[1]!).label, /From the disk-watch plugin$/);
});

test("an item that names only its agent goes to the workspace Follow-up knows holds that agent, from its own data", async t => {
  const { alerts, store, ws } = await setup(t);
  store.workspaces = store.workspaces.map(w => w.id === "ws-tracked" ? { ...w, mainAgentId: "agent-lead" } : w.id === "ws-quiet" ? { ...w, mainAgentId: "agent-docs", contributorAgentIds: ["agent-helper"] } : { ...w, mainAgentId: "agent-off" });
  await alerts.set(set({ items: [
    { key: "m1", agentId: "agent-lead", title: "Message not sent", severity: "warning" },
    { key: "m2", agentId: "agent-helper", title: "Message not sent", severity: "warning" },
    { key: "m3", agentId: "agent-off", title: "Message not sent", severity: "warning" },
    { key: "m4", agentId: "agent-unknown", title: "Message not sent", severity: "warning" },
  ] }));
  assert.deepEqual(ws("ws-tracked").alerts?.map(a => a.key), ["m1"], "the main agent's workspace");
  assert.deepEqual(ws("ws-quiet").alerts?.map(a => a.key), ["m2"], "a contributor's workspace");
  assert.deepEqual(needsYou(ws("ws-quiet"), clock).map(i => i.kind), ["alert"]);
  assert.deepEqual((await alerts.homeRows()).map(a => a.key).sort(), ["m3", "m4"], "an untracked or unknown agent stays Home-level");
  assert.deepEqual([...store.writes].sort(), ["ws-quiet", "ws-tracked"]);
  // The agent moves on: the resend follows Follow-up's data, and the old workspace is cleared.
  store.workspaces = store.workspaces.map(w => w.id === "ws-tracked" ? { ...w, mainAgentId: "agent-next" } : w);
  await alerts.set(set({ items: [{ key: "m1", agentId: "agent-lead", title: "Message not sent", severity: "warning" }] }));
  assert.equal(ws("ws-tracked").alerts, undefined);
  assert.deepEqual((await alerts.homeRows()).map(a => a.key), ["m1"]);
});

test("[] clears the set everywhere, and only the workspaces that held it are written", async t => {
  const { alerts, store, ws } = await setup(t);
  await alerts.set(set({ items: [...set().items, { key: "ram", title: "RAM at 96%", severity: "warning" }] }));
  store.writes.length = 0;
  await alerts.set(set({ items: [] }));
  assert.equal(ws("ws-tracked").alerts, undefined);
  assert.deepEqual(await alerts.homeRows(), []);
  assert.deepEqual(store.writes, ["ws-tracked"]);
});

test("items expire unless resent: no row reads them, and the tick prunes them without a timer of its own", async t => {
  const { alerts, ws, tick, now } = await setup(t);
  await alerts.set(set({ ttlMs: 60_000, items: [...set().items, { key: "ram", title: "RAM at 96%", severity: "warning" }] }));
  tick(61_000);
  assert.deepEqual(needsYou(ws("ws-tracked"), now()).filter(i => i.kind === "alert"), [], "expired: gone from Needs you before the prune");
  assert.deepEqual(violations(ws("ws-tracked"), now()), []);
  assert.deepEqual(await alerts.homeRows(), []);
  await alerts.prune();
  assert.equal(ws("ws-tracked").alerts, undefined);
});

test("the button calls the plugin that sent it, and a failure stays on the row until the plugin says something new", async t => {
  let answer: Awaited<ReturnType<CallPluginFn>> = { status: "unknown", reason: "timeout", message: "disk-watch.cache.clear took longer than 10000 ms" };
  const { alerts, calls, ws } = await setup(t, async () => answer);
  await alerts.set(set());
  const out = await alerts.act(SOURCE, "disk");
  assert.equal(out.ok, false);
  assert.deepEqual(calls, [{ plugin: SOURCE, method: "cache.clear", input: { volume: "/data" } }]);
  const item = needsYou(ws("ws-tracked"), clock).find(i => i.kind === "alert")!;
  assert.equal(item.kind === "alert" && item.failed, "Didn't work: disk-watch didn't answer in time.");
  // Resent unchanged: the failure stays. Absent: says why in plain words.
  await alerts.set(set());
  answer = { status: "absent", reason: "no-method" };
  assert.match((await alerts.act(SOURCE, "disk")).text, /too old for this button/);
  answer = { status: "ok", value: {} };
  assert.equal((await alerts.act(SOURCE, "disk")).ok, true);
  assert.equal(ws("ws-tracked").alerts![0]!.failed, null);
  assert.equal(ws("ws-tracked").alerts!.length, 1, "the row stays until the plugin clears it");
  // A press on a row already gone answers `gone` and runs nothing (a-delta-feed-heals-itself, invariant 290).
  const gone = await alerts.act(SOURCE, "missing");
  assert.deepEqual([gone.ok, gone.gone], [false, true]);
  await assert.rejects(alerts.plan(SOURCE, "missing"), /no longer in Needs you/, "an agent's dry run still says it's gone");
  await alerts.set(set({ items: [{ key: "plain", title: "Check the backup", severity: "warning" }] }));
  await assert.rejects(alerts.act(SOURCE, "plain"), /has no button/);
});

test("Remove: a workspace's item like any other, a Home-level row by its id; both come back when the plugin says something new", async t => {
  const { alerts, store } = await setup(t);
  await alerts.set(set({ items: [...set().items, { key: "ram", title: "RAM at 96%", severity: "warning" }] }));
  // The workspace's item, through the one dismiss path.
  await store.mutateWorkspace("ws-tracked", w => { dismissItem(w, `alert:${SOURCE}/disk`, { kind: "developer" } as never, clock); });
  const w = store.workspaces.find(w => w.id === "ws-tracked")!;
  assert.deepEqual(needsYou(w, clock).filter(i => i.kind === "alert"), []);
  assert.deepEqual(violations(w, clock), []);
  await alerts.set(set({ items: [{ ...set().items[0]!, title: "Disk at 99%" }, { key: "ram", title: "RAM at 96%", severity: "warning" }] }));
  assert.equal(needsYou(store.workspaces.find(w => w.id === "ws-tracked")!, clock).filter(i => i.kind === "alert").length, 1, "a new title brings it back");
  // The Home-level row.
  await alerts.dismissHome(SOURCE, "ram");
  assert.deepEqual(await alerts.homeRows(), []);
  await alerts.dismissHome(SOURCE, "ram", true);
  assert.equal((await alerts.homeRows()).length, 1, "Undo brings it back");
  await alerts.dismissHome(SOURCE, "ram");
  await alerts.set(set({ items: [{ key: "ram", title: "RAM at 99%", severity: "critical" }] }));
  assert.equal((await alerts.homeRows()).length, 1);
});

test("Home-level rows survive a worker restart; the dismissals with them", async t => {
  const { alerts, dir, store } = await setup(t);
  await alerts.set(set({ items: [{ key: "ram", title: "RAM at 96%", severity: "warning" }, { key: "swap", title: "Swap full", severity: "critical" }] }));
  await alerts.dismissHome(SOURCE, "swap");
  await alerts.flush();
  const again = testStore(Alerts, dir, store, (async () => ({ status: "ok", value: {} })) as CallPluginFn, () => clock + 1_000);
  assert.deepEqual((await again.homeRows()).map(a => a.key), ["ram"]);
});

test("the status invariant catches a button that calls another plugin and an expired item still shown", () => {
  const live = applySet([], set(), clock);
  const w = workspace({ id: "ws-tracked", alerts: [{ ...live[0]!, action: { ...live[0]!.action!, plugin: "someone-else" } }] });
  assert.ok(violations(w, clock).some(v => v.id === "another-plugin-s-ask-is-one-needs-you-row"));
  assert.deepEqual(violations(workspace({ id: "ws-tracked", alerts: live }), clock).filter(v => v.id === "another-plugin-s-ask-is-one-needs-you-row"), []);
});

test("two calls from one source never interleave: the later set is what stays", async t => {
  const { alerts, ws } = await setup(t);
  await Promise.all([alerts.set(set()), alerts.set(set({ items: [{ key: "disk", workspaceId: "ws-quiet", title: "Disk at 99%", severity: "critical" }] }))]);
  assert.equal(ws("ws-tracked").alerts, undefined);
  assert.deepEqual(ws("ws-quiet").alerts!.map(a => a.title), ["Disk at 99%"]);
});
