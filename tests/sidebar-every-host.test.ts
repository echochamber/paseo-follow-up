// one-list-covers-every-host (AGENTS.md invariant 356, was app-wide-surfaces-cover-every-host). Paseo mounts a plugin's sidebar view once, from the first host (in
// serverId order) that has the plugin, and its props name no host. Before 2.7.3 Follow-up's Needs-you view drew only
// that host's model, so with two hosts every other host's workspaces disappeared from the sidebar, and which host it
// showed flipped as hosts went offline and back. Every id and label here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce, Fragment } from "react";
import { assignHostSections } from "../shared/sidebar-hosts";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

const hosts = [
  { serverId: "srv-alpha", label: "dev-box", status: "online" as const },
  { serverId: "srv-beta", label: "build-box", status: "online" as const },
  { serverId: "srv-gamma", label: "spare-box", status: "offline" as const },
];
const refs = [
  { hostId: "srv-alpha", id: "wks_a1" }, { hostId: "srv-alpha", id: "wks_a2" },
  { hostId: "srv-beta", id: "wks_b1" },
  { hostId: "srv-gamma", id: "wks_c1" },
];

test("every host gets exactly one section, in the app's host order, each Follow-up host its own model (B1)", () => {
  const sections = [{ key: "copy-beta", workspaceIds: ["wks_b1"], knownHost: null }, { key: "copy-alpha", workspaceIds: ["wks_a1", "wks_a2"], knownHost: null }];
  const out = assignHostSections(hosts, refs, sections);
  assert.deepEqual(out.map(s => [s.host.serverId, s.section]), [["srv-alpha", "copy-alpha"], ["srv-beta", "copy-beta"], ["srv-gamma", null]],
    "alpha and beta draw their own Follow-up; gamma has none and gets plain rows");
  // Whichever copy Paseo mounted, the same sections in the same order: the view never flips host.
  assert.deepEqual(assignHostSections(hosts, refs, [...sections].reverse()), out);
});

test("a copy whose host has no workspaces yet is placed by the host a surface gave it; a host is never drawn twice", () => {
  const out = assignHostSections(hosts, refs.filter(r => r.hostId !== "srv-beta"), [
    { key: "copy-beta", workspaceIds: [], knownHost: "srv-beta" },
    { key: "copy-alpha", workspaceIds: ["wks_a1"], knownHost: "srv-beta" },
  ]);
  assert.deepEqual(out.map(s => [s.host.serverId, s.section]), [["srv-alpha", "copy-alpha"], ["srv-beta", "copy-beta"], ["srv-gamma", null]]);
});

test("one host: one section, today's view", () => {
  assert.deepEqual(assignHostSections([hosts[0]!], refs.slice(0, 2), [{ key: "copy-alpha", workspaceIds: ["wks_a1"], knownHost: null }]).map(s => s.section), ["copy-alpha"]);
});

register("./support/native/hooks.mjs", import.meta.url);
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { root: { findAll(f: (n: { type: unknown; props: Record<string, any> }) => boolean): { props: Record<string, any> }[] }; unmount(): void }; act: (f: () => Promise<void> | void) => Promise<void> };
const stand = await import("./support/native/plugin-client.mjs" as string) as { refHost: { set(v: { hosts: unknown[]; workspaces: unknown[]; titles: Record<string, string> }): void } };
const { FleetList, registerSidebarSection } = await import("../client/sidebar-view");
const { FLEET_CONTRACT } = await import("../shared/sidebar-hosts");
const { Text } = await import("react-native");

/** One copy's stores, as thin as the merge reads them. */
function copySources(ws: { id: string; name: string }[]) {
  const store = { subscribe: () => () => undefined, version: () => 0 };
  const lites = ws.map(w => ({ ...w, project: null, activityAt: null }));
  return {
    paseo: { ...store, all: () => lites, get: (id: string) => lites.find(w => w.id === id), stop: async () => undefined },
    live: { ...store, all: () => [], archived: () => [], get: () => undefined },
    inbox: { ...store, rows: () => [], subagents: () => ({}) },
    extras: { ...store },
  } as never;
}

test("one list over every host: Follow-up hosts merged, a host without it as plain rows, an older copy and an offline host each one foot line", async () => {
  const fourHosts = [...hosts.slice(0, 2), { serverId: "srv-gamma", label: "spare-box", status: "offline" }, { serverId: "srv-delta", label: "old-box", status: "online" }];
  stand.refHost.set({ hosts: fourHosts,
    workspaces: [...refs, { hostId: "srv-delta", id: "wks_d1" }].map(r => ({ ...r, kind: "workspace", key: `${r.hostId}/${r.id}` })), titles: { wks_c1: "acme sandbox", wks_d1: "acme archive" } });
  const own = copySources([{ id: "wks_a1", name: "acme checkout" }, { id: "wks_a2", name: "acme search" }]);
  const fleetOf = (sources: unknown) => ({ sources: sources as never, rpc: (async () => null) as never, paseo: {} as never, openView() {}, dockSide() {} });
  const Body = () => null;
  const offs = [
    registerSidebarSection({ workspaceIds: () => ["wks_a1", "wks_a2"], subscribe: () => () => undefined, knownHost: () => null, Body: Body as never, contract: FLEET_CONTRACT, fleet: fleetOf(own) }),
    registerSidebarSection({ workspaceIds: () => ["wks_b1"], subscribe: () => () => undefined, knownHost: () => null, Body: Body as never, contract: FLEET_CONTRACT, fleet: fleetOf(copySources([{ id: "wks_b1", name: "acme payments" }])) }),
    // 2.8.0-beta.0 registered without the contract: its host's workspaces draw as plain rows, with one line.
    registerSidebarSection({ workspaceIds: () => ["wks_d1"], subscribe: () => () => undefined, knownHost: () => null, Body: Body as never }),
  ];
  const drawn: { names: string[]; hosts: (string | undefined)[]; foot: unknown }[] = [];
  const Probe = ({ src, foot }: { src?: { sources: { paseo: { all(): { name: string; host?: string }[] } } }; foot?: unknown }) => {
    const all = src?.sources.paseo.all() ?? [];
    drawn.push({ names: all.map(w => w.name), hosts: all.map(w => w.host), foot });
    return createElement(Fragment, null, createElement(Text, null, "list"), foot);
  };
  const colors = new Proxy({}, { get: () => "#888888" });
  const view = { theme: { colors } as never, layout: { compact: false } as never, active: { workspace: null, agent: null }, dismiss() {},
    navigation: { openWorkspace() {}, openAgent() {}, openTerminal() {}, openProject() {} } };
  let r: ReturnType<typeof create> | undefined;
  try {
    await act(() => { r = create(createElement(FleetList, { view, hosts: fourHosts, own, Body: Probe })); });
    const last = drawn.at(-1)!;
    assert.deepEqual([...last.names].sort(), ["acme archive", "acme checkout", "acme payments", "acme sandbox", "acme search"], "one list: every host's workspaces");
    const texts = r!.root.findAll(n => n.type === "Text" || n.type === Text).map(n => [n.props.children].flat().join(""));
    assert.ok(texts.some(t => /^Can't reach spare-box\. Showing what it had at \d\d:\d\d\.$/.test(t)), "the offline host: one foot line");
    assert.ok(texts.includes("old-box runs an older Follow-up; update it to see its asks here."));
    assert.ok(!texts.includes("dev-box") && !texts.includes("build-box"), "no host headers");
  } finally { await act(() => { r?.unmount(); }); offs.forEach(off => off()); }
});

test("a host with nothing adds nothing: no block, no header, no line, whether it is online, down, without Follow-up or older", async () => {
  const quiet = [hosts[0]!, { serverId: "srv-beta", label: "build-box", status: "online" }, { serverId: "srv-gamma", label: "spare-box", status: "offline" }, { serverId: "srv-delta", label: "old-box", status: "online" }, { serverId: "srv-eps", label: "bare-box", status: "online" }];
  // Only dev-box lists workspaces; build-box runs Follow-up with none, spare-box is down with none, old-box runs an
  // older Follow-up with none, bare-box has no Follow-up and no workspaces.
  stand.refHost.set({ hosts: quiet, workspaces: refs.slice(0, 2).map(r => ({ ...r, kind: "workspace", key: `${r.hostId}/${r.id}` })), titles: {} });
  const own = copySources([{ id: "wks_a1", name: "acme checkout" }, { id: "wks_a2", name: "acme search" }]);
  const fleetOf = (sources: unknown) => ({ sources: sources as never, rpc: (async () => null) as never, paseo: {} as never, openView() {}, dockSide() {} });
  const Body = () => null;
  const offs = [
    registerSidebarSection({ workspaceIds: () => ["wks_a1", "wks_a2"], subscribe: () => () => undefined, knownHost: () => null, Body: Body as never, contract: FLEET_CONTRACT, fleet: fleetOf(own) }),
    registerSidebarSection({ workspaceIds: () => [], subscribe: () => () => undefined, knownHost: () => "srv-beta", Body: Body as never, contract: FLEET_CONTRACT, fleet: fleetOf(copySources([])) }),
    registerSidebarSection({ workspaceIds: () => [], subscribe: () => () => undefined, knownHost: () => "srv-delta", Body: Body as never }),
  ];
  const drawn: { names: string[]; foot: unknown }[] = [];
  const Probe = ({ src, foot }: { src?: { sources: { paseo: { all(): { name: string }[] } } }; foot?: unknown }) => {
    drawn.push({ names: (src?.sources.paseo.all() ?? []).map(w => w.name), foot });
    return createElement(Text, null, "list");
  };
  const colors = new Proxy({}, { get: () => "#888888" });
  const view = { theme: { colors } as never, layout: { compact: true } as never, active: { workspace: null, agent: null }, dismiss() {},
    navigation: { openWorkspace() {}, openAgent() {}, openTerminal() {}, openProject() {} } };
  let r: ReturnType<typeof create> | undefined;
  try {
    await act(() => { r = create(createElement(FleetList, { view, hosts: quiet, own, Body: Probe })); });
    const last = drawn.at(-1)!;
    assert.deepEqual([...last.names].sort(), ["acme checkout", "acme search"], "only the host with workspaces shows rows");
    assert.equal(last.foot, null, "no foot line for hosts that show nothing");
    const texts = r!.root.findAll(n => n.type === "Text" || n.type === Text).map(n => [n.props.children].flat().join(""));
    assert.deepEqual([...new Set(texts)], ["list"], "nothing else is drawn: no host name, no empty block, no line");
  } finally { await act(() => { r?.unmount(); }); offs.forEach(off => off()); }
});
