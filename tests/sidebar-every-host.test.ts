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
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { root: { findAll(f: (n: { type: unknown; props: Record<string, any> }) => boolean): { props: Record<string, any> }[] }; unmount(): void; update(el: unknown): void }; act: (f: () => Promise<void> | void) => Promise<void> };
const stand = await import("./support/native/plugin-client.mjs" as string) as { refHost: { set(v: { hosts: unknown[]; workspaces: unknown[]; titles: Record<string, string> }): void } };
const { FleetList, registerSidebarSection, withVanished, forgetFleetMemory } = await import("../client/sidebar-view");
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

test("a host that stops keeps its rows as last seen, muted, under one line; nothing in the list can stack at height 0", async () => {
  const two = [hosts[0]!, { serverId: "srv-beta", label: "build-box", status: "online" }];
  const refsOf = (withB: boolean) => [...refs.slice(0, 2), ...(withB ? [{ hostId: "srv-beta", id: "wks_b1" }] : [])].map(r => ({ ...r, kind: "workspace", key: `${r.hostId}/${r.id}` }));
  stand.refHost.set({ hosts: two, workspaces: refsOf(true), titles: {} });
  const own = copySources([{ id: "wks_a1", name: "acme checkout" }, { id: "wks_a2", name: "acme search" }]);
  // B's copy: listing its workspace while up; once its daemon stops, Paseo drops its refs and its stores empty.
  let bUp = true;
  const bUpSources = copySources([{ id: "wks_b1", name: "acme payments" }]) as { paseo: { all(): unknown[] } }, bDown = copySources([]) as typeof bUpSources;
  const b = { paseo: { ...bUpSources.paseo, all: () => (bUp ? bUpSources : bDown).paseo.all(), get: (id: string) => (bUp ? bUpSources.paseo.all() as { id: string }[] : []).find(w => w.id === id) },
    live: (bUpSources as never as { live: unknown }).live, inbox: (bUpSources as never as { inbox: unknown }).inbox, extras: (bUpSources as never as { extras: unknown }).extras };
  const fleetOf = (sources: unknown) => ({ sources: sources as never, rpc: (async () => null) as never, paseo: {} as never, openView() {}, dockSide() {} });
  const Body = () => null;
  const offs = [
    registerSidebarSection({ workspaceIds: () => ["wks_a1", "wks_a2"], subscribe: () => () => undefined, knownHost: () => null, Body: Body as never, contract: FLEET_CONTRACT, fleet: fleetOf(own) }),
    registerSidebarSection({ workspaceIds: () => (bUp ? ["wks_b1"] : []), subscribe: () => () => undefined, knownHost: () => null, Body: Body as never, contract: FLEET_CONTRACT, fleet: fleetOf(b) }),
  ];
  const drawn: { rows: { name: string; offline?: boolean }[]; foot: unknown }[] = [];
  const Probe = ({ src, foot }: { src?: { sources: { paseo: { all(): { name: string; offline?: true }[] } } }; foot?: unknown }) => {
    drawn.push({ rows: (src?.sources.paseo.all() ?? []).map(w => ({ name: w.name, offline: w.offline })), foot });
    return createElement(Fragment, null, createElement(Text, null, "list"), foot);
  };
  const colors = new Proxy({}, { get: () => "#888888" });
  const view = { theme: { colors } as never, layout: { compact: false } as never, active: { workspace: null, agent: null }, dismiss() {},
    navigation: { openWorkspace() {}, openAgent() {}, openTerminal() {}, openProject() {} } };
  const session = new Map<string, string>();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = { get length() { return session.size; }, key: (i: number) => [...session.keys()][i] ?? null,
    getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => { session.set(k, v); }, removeItem: (k: string) => { session.delete(k); } };
  let r: ReturnType<typeof create> | undefined;
  try {
    await act(() => { r = create(createElement(FleetList, { view, hosts: two, own, Body: Probe })); });
    assert.deepEqual(drawn.at(-1)!.rows.map(x => x.name).sort(), ["acme checkout", "acme payments", "acme search"]);
    withVanished(two);
    bUp = false;
    // Paseo drops a stopped host from its list altogether: one seen this session with rows stays, offline.
    const down = [...withVanished([two[0]!])];
    assert.deepEqual(down.map(h => [h.serverId, h.status]), [["srv-alpha", "online"], ["srv-beta", "offline"]]);
    assert.equal(withVanished([hosts[0]!, { serverId: "srv-new", label: "new-box", status: "online" }]).length, 3, "a vanished host without rows leaves no trace; srv-beta had rows");
    stand.refHost.set({ hosts: down, workspaces: refsOf(false), titles: {} });
    await act(() => { r!.update(createElement(FleetList, { view, hosts: down, own, Body: Probe })); });
    const last = drawn.at(-1)!;
    assert.deepEqual(last.rows.find(x => x.name === "acme payments"), { name: "acme payments", offline: true }, "B's row stays, muted");
    assert.deepEqual(last.rows.filter(x => x.name !== "acme payments").map(x => x.offline), [undefined, undefined], "A's rows aren't muted");
    const texts = r!.root.findAll(n => n.type === "Text" || n.type === Text).map(n => [n.props.children].flat().join(""));
    assert.equal([...new Set(texts)].filter(t => t.startsWith("Can't reach build-box. Showing what it had at ")).length, 1, `one foot line: ${JSON.stringify(texts)}`);
    assert.ok(!texts.includes("dev-box") && !texts.includes("build-box"), "no host headers");
    // Beta.0's headers stacked because each host section was a flex share of a container with no height. The one
    // list has no per-host block at all: nothing FleetList draws around the list takes a flex share or is positioned,
    // so a container measured at 0 (or with no height) has nothing to collapse onto one line.
    const styled = r!.root.findAll(n => n.type === "View" && n.props.style != null).map(n => [n.props.style].flat(9).reduce((a: object, s: object) => ({ ...a, ...(s ?? {}) }), {})) as Record<string, unknown>[];
    for (const s of styled) {
      assert.ok(!(typeof s.flex === "number" && s.flex > 0) && s.flexGrow == null && s.position !== "absolute", `no flex share or absolute block: ${JSON.stringify(s)}`);
    }
    // A page reload wipes the module's memory, and Paseo no longer lists the stopped host: its last-seen rows come back
    // from sessionStorage (one key per host), still muted under the one foot line.
    await act(() => { r!.unmount(); });
    r = undefined;
    assert.ok(session.has("follow-up:fleet-seen:srv-beta"), "B's last-seen record is kept per host");
    forgetFleetMemory();
    const reloaded = [...withVanished([two[0]!])];
    assert.deepEqual(reloaded.map(h => [h.serverId, h.label, h.status]), [["srv-alpha", "dev-box", "online"], ["srv-beta", "build-box", "offline"]]);
    drawn.length = 0;
    await act(() => { r = create(createElement(FleetList, { view, hosts: reloaded, own, Body: Probe })); });
    assert.deepEqual(drawn.at(-1)!.rows.find(x => x.name === "acme payments"), { name: "acme payments", offline: true }, "after a reload B's row is still there, muted");
    const after = r!.root.findAll(n => n.type === "Text" || n.type === Text).map(n => [n.props.children].flat().join(""));
    assert.equal([...new Set(after)].filter(t => t.startsWith("Can't reach build-box. Showing what it had at ")).length, 1, `one foot line after a reload: ${JSON.stringify(after)}`);
  } finally { await act(() => { r?.unmount(); }); offs.forEach(off => off()); delete (globalThis as { sessionStorage?: unknown }).sessionStorage; }
});

test("version handoff: an older mounted copy draws the newest copy's view, and falls back when it leaves or throws", async () => {
  const { SidebarHandoff } = await import("../client/sidebar-view");
  const two = [hosts[0]!, { serverId: "srv-beta", label: "build-box", status: "online" }];
  stand.refHost.set({ hosts: two, workspaces: [...refs.slice(0, 2), { hostId: "srv-beta", id: "wks_b1" }].map(r => ({ ...r, kind: "workspace", key: `${r.hostId}/${r.id}` })), titles: {} });
  const Self = () => createElement(Text, null, "own view");
  const Mounted = (v: never) => createElement(SidebarHandoff, { view: v, self: Mounted as never, Self: Self as never });
  const Newer = () => createElement(Text, null, "newer view");
  const Broken = (): never => { throw new Error("boom"); };
  const entry = (ids: string[], version: string | undefined, View: unknown) => ({ workspaceIds: () => ids, subscribe: () => () => undefined, knownHost: () => null,
    Body: (() => null) as never, contract: FLEET_CONTRACT, version, View: View as never });
  const view = { theme: { colors: new Proxy({}, { get: () => "#888888" }) } as never, layout: { compact: false } as never, active: { workspace: null, agent: null }, dismiss() {},
    navigation: { openWorkspace() {}, openAgent() {}, openTerminal() {}, openProject() {} } };
  const offSelf = registerSidebarSection(entry(["wks_a1", "wks_a2"], "2.8.0-beta.1", Mounted));
  let offNewer = registerSidebarSection(entry(["wks_b1"], "2.8.0", Newer));
  let r: ReturnType<typeof create> | undefined;
  const texts = () => [...new Set(r!.root.findAll(n => n.type === "Text" || n.type === Text).map(n => [n.props.children].flat().join("")))];
  const warn = console.warn; console.warn = () => undefined;
  const error = console.error; console.error = () => undefined;
  try {
    await act(() => { r = create(createElement(Mounted as never, view)); });
    assert.deepEqual(texts(), ["newer view"], "the older mounted copy draws the newer copy's view");
    // The newest copy's host leaves the page: its copy unregisters, and the mounted copy draws itself again.
    await act(() => { offNewer(); });
    assert.deepEqual(texts(), ["own view"]);
    // A copy that registered but whose host isn't on the page (none of its workspaces listed) never draws.
    offNewer = registerSidebarSection(entry(["wks_z9"], "3.0.0", Newer));
    await act(() => { r!.update(createElement(Mounted as never, view)); });
    assert.deepEqual(texts(), ["own view"], "a copy whose host left the page doesn't draw");
    offNewer();
    // The newest view throws: the mounted copy draws itself, inside the boundary.
    offNewer = registerSidebarSection(entry(["wks_b1"], "2.8.0", Broken));
    await act(() => { r!.update(createElement(Mounted as never, view)); });
    assert.deepEqual(texts(), ["own view"], "a newest view that throws falls back to the mounted copy");
    offNewer();
    // Equal versions: the mounted copy draws itself (no handoff, no loop); a missing or unparsable version never wins.
    offNewer = registerSidebarSection(entry(["wks_b1"], "2.8.0-beta.1", Newer));
    const offBad = registerSidebarSection(entry(["wks_b1"], "latest", Newer));
    await act(() => { r!.update(createElement(Mounted as never, view)); });
    assert.deepEqual(texts(), ["own view"]);
    offNewer(); offBad();
  } finally { console.warn = warn; console.error = error; await act(() => { r?.unmount(); }); offSelf(); }
});

test("a collapsed frame (height 0) still draws the rows, at a real height of their own; a frame with room keeps its flex share", async () => {
  const { FrameGuard } = await import("../client/sidebar-view");
  const { frameFloor, FRAME_MIN, FRAME_FLOOR_MIN } = await import("../shared/sidebar-hosts");
  // The rule: no room → a height from the window (under Paseo's footer when it sits over the frame); room → null.
  assert.equal(frameFloor({ frame: 600, top: 226, windowHeight: 1000 }), null);
  assert.deepEqual(frameFloor({ frame: 0, top: 226, windowHeight: 1000 }), { height: 766, marginTop: 0 });
  assert.deepEqual(frameFloor({ frame: 1, top: 226, windowHeight: 1000, footerBottom: 270 }), { height: 722, marginTop: 44 });
  assert.equal(frameFloor({ frame: 0, top: 990, windowHeight: 1000 })!.height, FRAME_FLOOR_MIN, "never less than the floor");
  assert.ok(frameFloor({ frame: 766, top: 226, windowHeight: 1000, floored: 766 }), "a frame that only grew to hold the list stays floored");
  assert.ok(FRAME_MIN > 0);
  // The component: the probe reports a 0-high frame; the rows are still there, in a box with a real height.
  const rows = ["acme checkout", "acme payments", "acme search"].map(t => createElement(Text, { key: t }, t));
  let r: ReturnType<typeof create> | undefined;
  await act(() => { r = create(createElement(FrameGuard, null, rows)); });
  const frame = () => r!.root.findAll(n => n.props.testID === "follow-up-frame")[0]!;
  const list = () => r!.root.findAll(n => n.props.testID === "follow-up-frame-list")[0]!;
  const flat = (st: unknown) => ([st].flat(9) as object[]).reduce((a: object, x: object) => ({ ...a, ...(x ?? {}) }), {}) as Record<string, unknown>;
  assert.equal(flat(list().props.style).flex, 1, "before any layout: the flex share, as before");
  await act(() => { frame().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 0 } } }); });
  const st = flat(list().props.style);
  assert.ok(typeof st.height === "number" && st.height >= FRAME_FLOOR_MIN && st.flex == null, `a real height: ${JSON.stringify(st)}`);
  const texts = r!.root.findAll(n => n.type === "Text" || n.type === Text).map(n => [n.props.children].flat().join(""));
  for (const t of ["acme checkout", "acme payments", "acme search"]) assert.ok(texts.includes(t), `row ${t} drawn`);
  // An indefinite parent grows the frame to exactly what the list was given: it stays floored, never flipping back.
  await act(() => { frame().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: st.height as number } } }); });
  assert.equal(flat(list().props.style).height, st.height, "a frame that only holds the floored list stays floored");
  await act(() => { frame().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: (st.height as number) + 200 } } }); });
  assert.equal(flat(list().props.style).flex, 1, "a frame with room again: the flex share");
  await act(() => { r!.unmount(); });
  // The sidebar body draws inside the guard, one host or many.
  const src = (await import("node:fs")).readFileSync(new URL("../client/sidebar-view.tsx", import.meta.url), "utf8");
  assert.match(src, /return <FrameGuard>\s*<PeekHost where="panel"/);
});
