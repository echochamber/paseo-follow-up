import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { bundleStores, fakeHost, settle } from "./client-stores";
import { listEntry } from "../shared/list";
import { workspace as fixture } from "./fixtures";
import { decodeLastKnown, encodeLastKnown, lastKnownAllowed, LAST_KNOWN_MAX_AGE_MS } from "../shared/last-known";

/**
 * a-client-restart-never-blanks-follow-up (invariant 213). Paseo stops and starts a plugin's client on a plugin reload
 * and, on Paseo 0.19's web app, on every popstate navigation. The new client's stores draw what the last one kept on
 * their first read, before any feed answers. The harness covers it end to end (`scripts/screenshots.mjs --only restart`).
 */

const NOW = Date.parse("2026-11-20T09:00:00Z");

test("a kept record round-trips, and is refused when too large, too old, from the future, another format or another shape", () => {
  const schema = z.object({ name: z.string() });
  const text = encodeLastKnown({ name: "Lantern" }, NOW)!;
  assert.deepEqual(decodeLastKnown(text, schema, NOW + 1_000), { name: "Lantern" });
  assert.equal(encodeLastKnown({ name: "x".repeat(200) }, NOW, 100), null, "too large keeps nothing");
  assert.equal(encodeLastKnown(null, NOW), null, "nothing held keeps nothing");
  assert.equal(decodeLastKnown(text, schema, NOW + LAST_KNOWN_MAX_AGE_MS + 1), null, "too old");
  assert.equal(decodeLastKnown(text, schema, NOW - 120_000), null, "kept in the future (a clock moved)");
  assert.equal(decodeLastKnown(text.replace('"format":1', '"format":0'), schema, NOW), null, "another format");
  assert.equal(decodeLastKnown(text, z.object({ name: z.number() }), NOW), null, "a shape an update changed");
  assert.equal(decodeLastKnown("{not json", schema, NOW), null);
  assert.equal(lastKnownAllowed(1), true);
  assert.equal(lastKnownAllowed(2), false, "two hosts on one page keep nothing");
});

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; }, key: i => [...m.keys()][i] ?? null, getItem: k => m.get(k) ?? null,
    setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); }, clear: () => m.clear(),
  };
}

const workspace = (id: string, title: string) => listEntry(fixture({ id, title, prs: [] }));
const lite = (id: string, title: string) => ({ id, title, name: title, projectDisplayName: "Orchard", activityAt: null });
type Paseo = { entries: unknown[]; gate: Promise<void> };
/** The fake host with Paseo's workspace list, answered when `gate` resolves (a slow host). */
const withPaseo = (host: ReturnType<typeof fakeHost>, paseo: Paseo) => ({ ...host.client, paseo: { ...(host.client.paseo as object), workspaces: {
  subscribe: () => () => undefined,
  list: async () => { await paseo.gate; return { entries: paseo.entries, pageInfo: { nextCursor: null }, subscription: { release: async () => undefined } }; },
} } });

async function start(stores: Awaited<ReturnType<typeof bundleStores>>, paseo: Paseo) {
  const host = fakeHost(true);
  const end = stores.startLastKnownClient();
  const client = withPaseo(host, paseo) as never;
  const buttons = new Set<string>();
  const live = stores.createLiveStore(client);
  const inbox = stores.createInboxStore(client) as unknown as { stop(): void; rows(): { agentId: string }[] };
  const extras = stores.createHomeExtras(client);
  const display = stores.contributeDisplay(client, {} as never);
  const workspaces = stores.createPaseoWorkspaces(client, { onAdd: id => buttons.add(id), onRemove: id => buttons.delete(id) });
  const stop = async () => { stores.keepLastKnown(); live.stop(); inbox.stop(); await extras.stop(); display(); await workspaces.stop(); end(); };
  return { host, live, inbox, extras, workspaces, buttons, stop };
}

test("a restarted client draws the last client's list, Needs you, Home and header buttons before any feed answers", { timeout: 60_000 }, async () => {
  const stores = await bundleStores();
  const g = globalThis as { sessionStorage?: Storage };
  const before = g.sessionStorage; g.sessionStorage = memoryStorage();
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  try {
    stores.clearLastKnown();
    const first = await start(stores, { entries: [lite("w1", "Lantern repair"), lite("w2", "Harbor map")], gate: Promise.resolve() });
    await settle();
    first.host.push("follow.workspaces-feed", { revision: 4, full: true, workspaces: [workspace("w1", "Lantern repair")], removed: [], error: null });
    first.host.push("follow.inbox-feed", { etag: "e7", enabled: true, rows: [{ agentId: "a1", workspaceId: "w1", title: "Check the lantern", workspaceTitle: "Lantern repair", multiRoot: false, status: "idle", delegatedFrom: null, resumesAt: null, lastActivityAt: null, needs: null, snooze: null, signedOffAt: null, undoable: false, seq: 1, muteTurn: false, enable_finish_flags: true }], unsorted: null, firstRun: false, batchUndo: null, signOffs: 0, error: null, overseer: null });
    first.host.push("follow.home-feed", { priorities: [{ workspaceId: "w1", score: 80, reason: "Ship the harbor map first", sources: [], at: "2026-11-20T08:00:00Z" }], rank: { enabled: true, running: false, lastRunAt: null, healthLine: "", error: null, costUsd: null, notStarted: 0, last: null }, overseer: { enabled: false, agentId: null, workspaceId: null, startedAt: null, generation: 0, error: null, model: null, restartWith: null, configured: null }, usage: null, usageLive: true, queue: { needs: [], timeZone: "UTC", revision: "q3" } });
    mock.timers.tick(100); await settle();
    assert.deepEqual(first.live.all().map(w => w.title), ["Lantern repair"]);
    await first.stop();

    // The next client: its worker hasn't answered anything yet, and Paseo's own list is slow.
    let answer!: () => void;
    const second = await start(stores, { entries: [lite("w2", "Harbor map")], gate: new Promise<void>(r => { answer = r; }) });
    try {
      assert.deepEqual(second.live.all().map(w => w.title), ["Lantern repair"], "the tracked list draws on the first read");
      assert.equal(second.inbox.rows().length, 1, "Needs you draws on the first read");
      assert.deepEqual(second.extras.priorities().map(p => (p as unknown as { workspaceId: string }).workspaceId), ["w1"], "Home's priorities draw on the first read");
      assert.equal(second.extras.queue().revision, "q3");
      assert.deepEqual([...second.buttons].sort(), ["w1", "w2"], "the header buttons register at once");
      assert.deepEqual(second.workspaces.all().map(w => w.name).sort(), ["Harbor map", "Lantern repair"]);

      // The feeds and Paseo's list then replace what was kept.
      second.host.push("follow.workspaces-feed", { revision: 5, full: true, workspaces: [workspace("w3", "Kiln schedule")], removed: [], error: null });
      answer(); mock.timers.tick(100); await settle();
      assert.deepEqual(second.live.all().map(w => w.title), ["Kiln schedule"], "the feed's first event replaces the kept list");
      assert.deepEqual(second.workspaces.all().map(w => w.name), ["Harbor map"], "a kept Paseo row the listing doesn't name is removed");
      assert.deepEqual([...second.buttons], ["w2"], "and its header button with it");
    } finally { await second.stop(); }

    // Two hosts on one page: nothing is drawn from what was kept.
    const other = stores.startLastKnownClient();
    const third = await start(stores, { entries: [], gate: new Promise<void>(() => undefined) });
    try { assert.deepEqual(third.live.all(), [], "with two clients alive nothing kept is drawn"); }
    finally { await third.stop(); other(); }
  } finally { mock.timers.reset(); g.sessionStorage = before; }
});
