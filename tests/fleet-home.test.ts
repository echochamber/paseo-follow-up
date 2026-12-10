// home-covers-every-host (invariant 401), one-needs-you-number-fleet-wide (402), the-detail-header-names-the-host (403).
// Stage 1a merged every host into the sidebar view's one list, but Home, Catch up and the sidebar rows' counts still
// read the mounted copy's own sources: with two hosts the renders showed Home's Needs you at 1 while the sidebar said 2.
// Every id, label and title here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createElement as ce } from "react";
import { buildHome } from "../shared/home";
import { FLEET_CONTRACT } from "../shared/sidebar-hosts";
import type { InboxRow } from "../shared/inbox";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { unmount(): void }; act: (f: () => Promise<void> | void) => Promise<void> };
const stand = await import("./support/native/plugin-client.mjs" as string) as { refHost: { set(v: { hosts: unknown[]; workspaces: unknown[]; titles: Record<string, string> }): void } };
const { createFleetSources, fleetNavigation, ownerRpcFor, setFleetRouter } = await import("../client/fleet");
const { WithFleet, registerSidebarSection } = await import("../client/fleet-view");

const NOW = Date.parse("2026-12-10T10:00:00.000Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const flagged = (agentId: string, workspaceId: string): InboxRow => ({
  agentId, workspaceId, title: "Main", workspaceTitle: `Workspace ${workspaceId}`, multiRoot: false, status: "idle", delegatedFrom: null, resumesAt: null,
  lastActivityAt: at(5), snooze: null, signedOffAt: null, undoable: false, seq: 1, muteTurn: false, enable_finish_flags: true, brief: null,
  needs: { reasons: [{ reason: "permission", at: at(3), detail: "permission detail", dedupeKey: "permission" }], since: at(3) },
}) as InboxRow;

type Lite = { id: string; name: string; project: string | null; activityAt: string | null };
const lite = (id: string, name: string): Lite => ({ id, name, project: "acme", activityAt: at(30) });

/** One copy's stores: the workspaces its host lists, its flagged rows, its Your-questions requests. */
function fakeCopy(key: string, hostId: string, label: string, ws: Lite[], rows: InboxRow[], context: { id: string; workspaceId: string }[] = []) {
  const listeners = new Set<() => void>();
  const store = { subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }, version: () => 0 };
  const calls: string[] = [];
  const sources = {
    paseo: { ...store, all: () => ws, get: (id: string) => ws.find(w => w.id === id), stop: async () => undefined },
    live: { ...store, all: () => [], archived: () => [], get: () => undefined, refresh() {}, nudge() {}, resync() {}, revisionOf: () => undefined },
    inbox: { ...store, enabled: () => true, rows: () => rows, subagents: () => ({}), overseer: () => null },
    extras: { ...store, context: () => context, agentActivity: () => null,
      questionAction: async (input: { id: string }) => { calls.push(`questionAction:${input.id}`); return { request: context.find(r => r.id === input.id) }; },
      askContext: async (input: { workspaceId: string }) => { calls.push(`askContext:${input.workspaceId}`); return { request: {} }; } },
  };
  const copy = { key, contract: FLEET_CONTRACT, hostId, label, online: true, sources: sources as never,
    rpc: (async () => ({ ok: key })) as never, paseo: {} as never, openView() {}, dockSide() {} };
  return { copy, calls };
}

const hosts = [
  { serverId: "srv-alpha", label: "dev-box", status: "online" },
  { serverId: "srv-beta", label: "build-box", status: "online" },
  { serverId: "srv-gamma", label: "spare-box", status: "online" },
];
const alpha = fakeCopy("copy-alpha", "srv-alpha", "dev-box", [lite("wks_a1", "acme checkout"), lite("wks_a2", "acme search")], [flagged("agt_a1", "wks_a1")],
  [{ id: "ctx_a1", workspaceId: "wks_a1" }]);
const beta = fakeCopy("copy-beta", "srv-beta", "build-box", [lite("wks_b1", "acme ledger")], [flagged("agt_b1", "wks_b1")], [{ id: "ctx_b1", workspaceId: "wks_b1" }]);
const plain = [{ hostId: "srv-gamma", workspace: lite("wks_c1", "acme sandbox") }];

test("402: Needs you is one number over every host (the renders' Home said 1 while the sidebar said 2)", () => {
  const fleet = createFleetSources(alpha.copy as never, [alpha.copy, beta.copy] as never, hosts, plain);
  const model = buildHome({ rows: fleet.inbox.rows(), tracked: fleet.live.all(), paseo: fleet.paseo.all() as never, now: NOW });
  assert.equal(model.needs, 2, "each host's flagged agent counts once");
  // Your questions are per workspace: another host's unread answers count in the same model.
  assert.deepEqual(fleet.extras.context().map(r => r.id).sort(), ["ctx_a1", "ctx_b1"]);
  assert.equal(fleet.extras.context(), fleet.extras.context(), "memoised: readers compare by identity");
});

test("402: an answer's Read and a More context ask go to the host that owns the question", async () => {
  const fleet = createFleetSources(alpha.copy as never, [alpha.copy, beta.copy] as never, hosts, plain);
  await fleet.extras.questionAction({ id: "ctx_b1", action: "read" } as never);
  await fleet.extras.askContext({ workspaceId: "wks_b1", agentId: "agt_b1", cardKey: "k", card: "c", ask: "why?" } as never);
  assert.deepEqual(beta.calls, ["questionAction:ctx_b1", "askContext:wks_b1"]);
  assert.ok(!alpha.calls.length, "nothing reached the mounted copy");
});

test("403: the detail pane names every row's host, the main host's too; navigation opens on the row's host", () => {
  const fleet = createFleetSources(alpha.copy as never, [alpha.copy, beta.copy] as never, hosts, plain);
  assert.equal(fleet.hostLabelOf("wks_a1"), "dev-box", "the main host is named in the header, though its rows carry no label");
  assert.equal(fleet.hostLabelOf("wks_b1"), "build-box");
  assert.equal(fleet.hostLabelOf("wks_c1"), "spare-box", "a host without Follow-up");
  assert.equal(fleet.hostLabelOf("wks_none"), null);
  const opened: unknown[] = [];
  const nav = { openAgent: (i: unknown) => { opened.push(["agent", i]); }, openWorkspace: (i: unknown) => { opened.push(["workspace", i]); } };
  const routed = fleetNavigation(nav, fleet);
  routed.openAgent({ agentId: "agt_b1" });
  routed.openAgent({ agentId: "agt_a1" });
  routed.openWorkspace({ workspaceId: "wks_c1" });
  assert.deepEqual(opened, [["agent", { agentId: "agt_b1", serverId: "srv-beta" }], ["agent", { agentId: "agt_a1" }], ["workspace", { workspaceId: "wks_c1", serverId: "srv-gamma" }]]);
  assert.equal(fleetNavigation(nav, null), nav, "no fleet: Paseo's navigation unchanged");
});

test("the router follows every list on screen: Home closing leaves the sidebar's fleet routing", () => {
  const a = createFleetSources(alpha.copy as never, [alpha.copy, beta.copy] as never, hosts, plain);
  const b = createFleetSources(alpha.copy as never, [alpha.copy, beta.copy] as never, hosts, plain);
  const offSidebar = setFleetRouter(a);
  const offHome = setFleetRouter(b);
  offHome();
  assert.equal(ownerRpcFor({ workspaceId: "wks_b1" }), beta.copy.rpc, "the sidebar's fleet still routes");
  offSidebar();
  assert.equal(ownerRpcFor({ workspaceId: "wks_b1" }), null);
});

test("401: one host, Home gets its own copy's sources, the same object; two hosts, every host's rows", async () => {
  const seen: { sources: unknown; fleet: unknown }[] = [];
  const Probe = (f: { sources: unknown; fleet: unknown }) => { seen.push(f); return null; };
  const own = alpha.copy.sources;
  const refs = [["srv-alpha", "wks_a1"], ["srv-alpha", "wks_a2"], ["srv-beta", "wks_b1"], ["srv-gamma", "wks_c1"]].map(([hostId, id]) => ({ hostId, id, kind: "workspace", key: `${hostId}/${id}` }));
  stand.refHost.set({ hosts: [hosts[0]], workspaces: refs.slice(0, 2), titles: {} });
  let r: { unmount(): void } | undefined;
  await act(() => { r = create(createElement(WithFleet, { own, openView() {}, dockSide() {} }, Probe)); });
  assert.equal(seen.at(-1)!.sources, own, "one host: exactly today's sources");
  assert.equal(seen.at(-1)!.fleet, null);
  await act(() => { r?.unmount(); });
  const offs = [
    registerSidebarSection({ workspaceIds: () => ["wks_a1", "wks_a2"], subscribe: () => () => undefined, knownHost: () => null, Body: (() => null) as never, contract: FLEET_CONTRACT, fleet: alpha.copy as never }),
    registerSidebarSection({ workspaceIds: () => ["wks_b1"], subscribe: () => () => undefined, knownHost: () => null, Body: (() => null) as never, contract: FLEET_CONTRACT, fleet: beta.copy as never }),
  ];
  stand.refHost.set({ hosts, workspaces: refs, titles: { wks_c1: "acme sandbox" } });
  try {
    await act(() => { r = create(createElement(WithFleet, { own, openView() {}, dockSide() {} }, Probe)); });
    const last = seen.at(-1)! as { sources: { paseo: { all(): { id: string }[] } }; fleet: unknown };
    assert.ok(last.fleet, "two hosts: the fleet");
    assert.deepEqual(last.sources.paseo.all().map(w => w.id).sort(), ["wks_a1", "wks_a2", "wks_b1", "wks_c1"]);
  } finally { await act(() => { r?.unmount(); }); offs.forEach(off => off()); }
});

test("401: Home, Catch up and every sidebar count draw through the fleet gate", async () => {
  const read = (f: string) => readFile(join(import.meta.dirname, "..", f), "utf8");
  assert.match(await read("client/home.tsx"), /<WithFleet\b/, "Home (and the Catch up it draws) reads the fleet");
  assert.match(await read("client/live.tsx"), /<WithFleet\b/, "the Follow-up row's badge");
  assert.match(await read("client/sidebar-rows.tsx"), /<WithFleet\b/, "the Catch up row's badge");
  assert.match(await read("client/catch-up.tsx"), /useRoutedRpc/, "Catch up's reads go to the owning host");
});
