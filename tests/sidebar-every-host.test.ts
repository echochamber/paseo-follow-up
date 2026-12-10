// app-wide-surfaces-cover-every-host (AGENTS.md). Paseo mounts a plugin's sidebar view once, from the first host (in
// serverId order) that has the plugin, and its props name no host. Before 2.7.3 Follow-up's Needs-you view drew only
// that host's model, so with two hosts every other host's workspaces disappeared from the sidebar, and which host it
// showed flipped as hosts went offline and back. Every id and label here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";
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
const { HostSections, registerSidebarSection } = await import("../client/sidebar-view");
const { Text } = await import("react-native");

test("the mounted view draws each host's section: Follow-up hosts their own list, the rest plain rows that open on their host (B1)", async () => {
  stand.refHost.set({ hosts: hosts.slice(0, 2), workspaces: refs.slice(0, 3).map(r => ({ ...r, kind: "workspace", key: `${r.hostId}/${r.id}` })), titles: { wks_b1: "acme payments" } });
  const opened: unknown[] = [];
  const Body = ({ hostId }: { hostId: string | null }) => createElement(Text, null, `follow-up list for ${hostId}`);
  const off = registerSidebarSection({ workspaceIds: () => ["wks_a1", "wks_a2"], subscribe: () => () => undefined, knownHost: () => null, Body: Body as never });
  const colors = new Proxy({}, { get: () => "#888888" });
  const view = { theme: { colors } as never, layout: { compact: false } as never, active: { workspace: null, agent: null }, dismiss() {},
    navigation: { openWorkspace: (r: unknown) => opened.push(r), openAgent() {}, openTerminal() {}, openProject() {} } };
  let r: ReturnType<typeof create> | undefined;
  try {
    await act(() => { r = create(createElement(HostSections, view)); });
    const texts = r!.root.findAll(n => n.type === "Text" || n.type === Text).map(n => [n.props.children].flat().join(""));
    assert.ok(texts.includes("dev-box") && texts.includes("build-box"), "each host is named");
    assert.ok(texts.includes("follow-up list for srv-alpha"), "alpha draws its own Follow-up list, bound to alpha");
    assert.ok(texts.includes("acme payments"), "beta, without Follow-up, keeps its workspaces in the sidebar");
    const row = r!.root.findAll(n => typeof n.props.onPress === "function" && n.props.accessibilityLabel === "acme payments")[0]!;
    await act(() => { row.props.onPress(); });
    assert.deepEqual(opened, [{ hostId: "srv-beta", id: "wks_b1", kind: "workspace", key: "srv-beta/wks_b1" }], "a plain row opens its workspace on its own host");
  } finally { await act(() => { r?.unmount(); }); off(); }
});

test("an unreachable host's section never says it has no workspaces; only an online, loaded, empty one does", async () => {
  const { hostListNote, HOST_EMPTY, HOST_UNREACHABLE, LIST_SETTLE_MS } = await import("../shared/sidebar-hosts");
  for (const status of ["offline", "connecting", "error", "idle"]) assert.equal(hostListNote(status, 0, 60_000), HOST_UNREACHABLE, status);
  assert.equal(hostListNote("online", 0, 0), HOST_UNREACHABLE, "just online: its list may not have arrived");
  assert.equal(hostListNote("online", 0, LIST_SETTLE_MS), HOST_EMPTY, "online long enough and still empty: empty");
  assert.equal(hostListNote("online", 2, 0), null, "rows: no line");
  assert.equal(hostListNote("offline", 2, 0), null, "rows it still knows: drawn, no line");

  stand.refHost.set({ hosts: [hosts[0]!, { serverId: "srv-gamma", label: "spare-box", status: "offline" }], workspaces: [], titles: {} });
  const Body = ({ hostId }: { hostId: string | null }) => createElement(Text, null, `follow-up list for ${hostId}`);
  const off = registerSidebarSection({ workspaceIds: () => [], subscribe: () => () => undefined, knownHost: () => "srv-alpha", Body: Body as never });
  const colors = new Proxy({}, { get: () => "#888888" });
  const view = { theme: { colors } as never, layout: { compact: false } as never, active: { workspace: null, agent: null }, dismiss() {},
    navigation: { openWorkspace() {}, openAgent() {}, openTerminal() {}, openProject() {} } };
  let r: ReturnType<typeof create> | undefined;
  try {
    await act(() => { r = create(createElement(HostSections, view)); });
    const texts = r!.root.findAll(n => n.type === "Text" || n.type === Text).map(n => [n.props.children].flat().join(""));
    assert.ok(texts.includes("Can't reach this host right now."), `the offline host says it can't be reached: ${texts.join(" | ")}`);
    assert.ok(!texts.includes("No workspaces on this host."), "never that it has none");
  } finally { await act(() => { r?.unmount(); }); off(); }
});
