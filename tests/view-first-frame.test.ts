// Invariant the-view-draws-before-its-read (client/workspace-data.ts, shared/list.ts provisionalWorkspace).
// 2026-11-29: in a big workspace the workspace view took a couple of seconds to show anything. follow.get itself is
// fast on the worker, but every surface held the whole view behind it: one generic skeleton block until the reply
// crossed the wire, was parsed and drawn, while the client already held the list copy, most of what the view draws. The view now draws the list copy
// at once, in full shape, and only the spots that show a detail the list leaves out (a task's note, the next
// message's text, the PR and question sheets) wait, as skeleton rows that fill in place.
import test from "node:test";
import assert from "node:assert/strict";
import { workspace, pr, snapshot, clock } from "./fixtures";
import { listEntry, provisionalWorkspace, type ListWorkspace } from "../shared/list";
import { boundHistory } from "../shared/history";
import { workspaceSchema, summary, type Workspace } from "../shared/model";
import { liveLine, needsYou } from "../shared/attention";
import { taskViewRows } from "../shared/task-view";
import { messageStrip, repairRows } from "../shared/task-rows";
import { liveSizedWorkspace } from "./support/live-seed";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createElement } from "react";
import * as React from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { testQueryClient } from "./support/query-client";
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => unknown; act: (f: () => Promise<void> | void) => Promise<void> };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { bigHistory } from "./support/big-history";

const now = clock + 60 * 60_000;
const first = (w: Workspace) => provisionalWorkspace(listEntry(w) as ListWorkspace);
const strip = <T>(v: T): T => JSON.parse(JSON.stringify(v));

for (const [name, make] of [["the live-sized workspace", liveSizedWorkspace], ["a long history", () => bigHistory()], ["a small one", () => workspace({ obligations: [] })]] as const) {
  test(`the-view-draws-before-its-read: ${name}'s first frame is a valid workspace that draws what the read draws`, () => {
    const full = boundHistory(make());
    const shown = first(full);
    const parsed = workspaceSchema.safeParse(shown);
    assert.ok(parsed.success, `the first frame parses as a workspace: ${parsed.success ? "" : parsed.error.issues.slice(0, 3).map(i => i.path.join(".") + " " + i.message).join("; ")}`);
    // The sections that move the layout read the same from the list copy as from the full read, so nothing jumps.
    assert.deepEqual(strip(needsYou(shown, now)), strip(needsYou(full, now)), "Needs you");
    assert.deepEqual(liveLine(shown, now), liveLine(full, now), "the header's live line");
    assert.deepEqual(summary(shown, now), summary(full, now), "the status");
    assert.deepEqual(strip(repairRows(shown, 20, now)), strip(repairRows(full, 20, now)), "the repairs");
    assert.deepEqual(strip(messageStrip(shown, now)), strip(messageStrip(full, now)), "the message strip");
    assert.deepEqual(taskViewRows(shown, shown.taskAgents ?? {}, now).map(r => [r.o.id, r.kind, r.meta]), taskViewRows(full, full.taskAgents ?? {}, now).map(r => [r.o.id, r.kind, r.meta]), "the task rows (their notes wait for the read)");
    assert.equal(shown.prs.length, full.prs.length);
  });
}

test("the-view-draws-before-its-read: a dropped field draws nothing false, and a kept one is the list's own", () => {
  const w = workspace({
    prs: [pr({ snapshot: snapshot({ state: "MERGED", deployment: { state: "deployed", environment: "prod", commits: ["abc"], evidence: "rolled out", observedAt: new Date(clock).toISOString() } }) })],
    obligations: [{ id: "t1", title: "Check the rollout", status: "open", afterPrs: [], evidence: "will check after deploy", createdAt: new Date(clock).toISOString(), updatedAt: new Date(clock).toISOString() } as never],
    nextMessage: "Follow-up update\n- fix checks",
  });
  const shown = first(w);
  assert.equal(shown.nextMessage, undefined, "no message text: the card shows its lines as loading, never an empty message");
  assert.equal(shown.obligations[0]!.evidence, "", "no note yet, read as unknown while partial");
  assert.equal(shown.prs[0]!.snapshot!.deployment!.state, "deployed", "the deploy state is the list's");
  assert.deepEqual(shown.prs[0]!.snapshot!.deployment!.commits, []);
  assert.equal(shown.prs[0]!.snapshot!.title, w.prs[0]!.snapshot!.title);
});

const root = join(import.meta.dirname, "..");
type Host = { calls: string[]; answers: Record<string, unknown> };
type ViewModule = { PanelBody: (p: Record<string, unknown>) => unknown; TasksCard: (p: Record<string, unknown>) => unknown; NotNeededSheet: (p: Record<string, unknown>) => unknown; DetailPending: { Provider: unknown }; writeOpen: (id: string, open: boolean) => void; PANEL_FOLDS: Record<string, string> };
/** The panel's own pieces bundled for Node: React Native's views draw their children, and every RPC is counted. */
async function bundle(): Promise<ViewModule> {
  const dir = join(root, "node_modules", ".cache", "follow-view-first-frame");
  await mkdir(dir, { recursive: true });
  const stub = join(dir, "stub.cjs");
  const names = new Set<string>();
  for (const f of (await readdir(join(root, "client"))).filter(f => /\.tsx?$/.test(f))) {
    const src = await readFile(join(root, "client", f), "utf8");
    for (const m of src.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"(react-native|@getpaseo\/plugin\/client(?:\/ui)?)"/g)) for (const n of m[1]!.split(",")) { const name = n.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]; if (name) names.add(name); }
  }
  (globalThis as { __firstFrameReact?: unknown }).__firstFrameReact = React;
  await writeFile(stub, `const R = globalThis.__firstFrameReact;
const host = () => globalThis.__firstFrameHost;
const pass = p => R.createElement(R.Fragment, null, typeof p.children === "function" ? p.children({}) : p.children ?? null);
const statics = new Set(["prototype", "$$typeof", "defaultProps", "displayName", "contextType", "contextTypes", "childContextTypes", "getDerivedStateFromProps", "propTypes", "compare", "render", "type", "then"]);
const deep = new Proxy(function Stub() {}, { get: (_t, k) => typeof k === "symbol" || statics.has(k) ? undefined : deep, construct: () => deep,
  apply: (_t, _self, args) => args[0] && typeof args[0] === "object" && !Array.isArray(args[0]) && args.length <= 2 ? pass(args[0]) : deep });
const View = R.forwardRef((p, _ref) => pass(p));
const FlatList = p => R.createElement(R.Fragment, null, ...(p.data ?? []).map((item, index) => R.createElement(R.Fragment, { key: p.keyExtractor ? p.keyExtractor(item, index) : index }, p.renderItem({ item, index }))));
const special = { View, FlatList, useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }), Platform: { OS: "web", select: o => o.web ?? o.default }, StyleSheet: { create: s => s, hairlineWidth: 1, flatten: s => s }, AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) }, AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove() {} }) },
  useRpc: c => async () => { host().calls.push(c.name); const a = host().answers[c.name]; return typeof a === "function" ? a() : a ?? {}; }, useToast: () => ({ show() {}, error() {} }), useTabState: (_k, _schema, init) => R.useState(init), useAgent: () => null, useSubscription: () => undefined };
for (const name of ${JSON.stringify([...names])}) exports[name] = special[name] ?? deep;`);
  const out = join(dir, "panel.mjs");
  await build({
    stdin: { contents: `export { PanelBody } from "./client/panel"; export { TasksCard, NotNeededSheet } from "./client/tasks"; export { DetailPending } from "./client/workspace-data"; export { writeOpen, PANEL_FOLDS } from "./shared/settings-nav";`, resolveDir: root, loader: "ts" },
    bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent", jsx: "automatic",
    alias: { "react-native": stub, "@getpaseo/plugin/client/ui": stub, "@getpaseo/plugin/client": stub },
    external: ["react", "react/*", "zod", "@tanstack/*", "@getpaseo/plugin", "lucide-react-native"],
  });
  return import(`${pathToFileURL(out).href}?t=${Date.now()}`) as Promise<ViewModule>;
}


type Node = { type: unknown; props: Record<string, unknown>; children: unknown[] };
type Rendered = { root: { findAll(f: (n: Node) => boolean): Node[] }; toJSON(): unknown; unmount(): void };
const words = (r: Rendered) => JSON.stringify(r.toJSON());
const labelled = (r: Rendered, label: string) => r.root.findAll(n => typeof n.type !== "string" && n.props.accessibilityLabel === label).length;
const wait = (ms: number) => new Promise(res => setTimeout(res, ms));
function liveStore(entry: ReturnType<typeof listEntry>) {
  return { subscribe: () => () => {}, get: (id: string) => id === entry.id ? entry : undefined, refresh() {} };
}
const theme = { colors: new Proxy({}, { get: () => "#000" }) };

test("the-view-draws-before-its-read: the panel draws the list copy before follow.get answers, then fills in place", { timeout: 60_000 }, async () => {
  const full = workspace({ id: "w1", title: "Acme invoice retries", prs: [pr({ snapshot: snapshot({ title: "Retry failed invoices" }) })] });
  let answer!: () => void;
  const answered = new Promise<{ workspace: Workspace; error: null }>(res => { answer = () => res({ workspace: full, error: null }); });
  const host: Host = { calls: [], answers: { "follow.get": () => answered, "follow.refresh": { ok: true }, "follow.browser-status": { ready: false }, "follow.updates": { version: "9.9.9", phase: { kind: "idle" } } } };
  (globalThis as { __firstFrameHost?: Host }).__firstFrameHost = host;
  const { PanelBody } = await bundle();
  const client = testQueryClient({ defaultOptions: { queries: { retry: false } } });
  let r!: Rendered;
  const props = { theme, layout: { compact: false }, workspaceId: "w1", live: liveStore(listEntry(full)), openSettings: () => undefined, openOverview: () => undefined, place: "panel", tab: {} };
  await act(() => { r = create(createElement(QueryClientProvider, { client }, createElement(PanelBody as never, props as never))) as Rendered; });
  await act(async () => { await wait(30); });
  assert.equal(host.calls.filter(c => c === "follow.get").length, 1, "the view asked for the full read");
  assert.equal(labelled(r, "Loading this workspace"), 0, "no whole-view skeleton while the list holds a copy");
  assert.match(words(r), /Acme invoice retries/, "the workspace's title is drawn before the read answers");
  assert.match(words(r), /Retry failed invoices/, "and its PR");
  await act(async () => { answer(); await wait(30); });
  assert.match(words(r), /Retry failed invoices/, "the read fills the same view");
  assert.equal(host.calls.filter(c => c === "follow.get").length, 1);
  await act(() => { r.unmount(); });
  client.clear();
});

test("the-view-draws-before-its-read: with no list copy the panel draws the view's shape in skeleton rows", { timeout: 60_000 }, async () => {
  let release!: () => void; const never = new Promise(res => { release = () => res({ workspace: null, error: null }); });
  const host: Host = { calls: [], answers: { "follow.get": () => never } };
  (globalThis as { __firstFrameHost?: Host }).__firstFrameHost = host;
  const { PanelBody } = await bundle();
  const client = testQueryClient({ defaultOptions: { queries: { retry: false } } });
  let r!: Rendered;
  const props = { theme, layout: { compact: true }, workspaceId: "w1", live: { subscribe: () => () => {}, get: () => undefined, refresh() {} }, openSettings: () => undefined, openOverview: () => undefined, place: "panel", tab: {} };
  await act(() => { r = create(createElement(QueryClientProvider, { client }, createElement(PanelBody as never, props as never))) as Rendered; });
  assert.equal(labelled(r, "Loading this workspace"), 1);
  await act(() => { r.unmount(); release(); });
  client.clear();
});

test("the-view-draws-before-its-read: a due task's note is a skeleton line while partial, never \"No note yet\"", { timeout: 60_000 }, async () => {
  (globalThis as { __firstFrameHost?: Host }).__firstFrameHost = { calls: [], answers: {} };
  const { TasksCard, DetailPending, writeOpen, PANEL_FOLDS } = await bundle();
  writeOpen(PANEL_FOLDS.tasks!, true);
  const t = new Date(clock).toISOString();
  const full = workspace({ obligations: [{ id: "t1", title: "Check the rollout", status: "open", afterPrs: [], evidence: "Will read the dashboard after deploy", recheckAt: t, createdAt: t, updatedAt: t } as never] });
  const draw = (w: Workspace, partial: boolean) => createElement(DetailPending.Provider as never, { value: partial } as never, createElement(TasksCard as never, { workspace: w, theme, compact: false, open: () => false, toggle: () => undefined, now: clock + 86_400_000 } as never));
  let r!: Rendered;
  await act(() => { r = create(draw(provisionalWorkspace(listEntry(full) as ListWorkspace), true)) as Rendered; });
  assert.ok(labelled(r, "Loading the agent's note") >= 1, "the note reads as loading");
  assert.doesNotMatch(words(r), /No note yet/);
  await act(() => { (r as unknown as { update(el: unknown): void }).update(draw(full, false)); });
  assert.equal(labelled(r, "Loading the agent's note"), 0);
  assert.match(words(r), /Will read the dashboard after deploy/, "the read's note fills the same place");
  await act(() => { r.unmount(); });
});

test("#633 review: a task row that waits in Needs you still has Not needed, under the row it opens Needs you from", { timeout: 60_000 }, async () => {
  (globalThis as { __firstFrameHost?: Host }).__firstFrameHost = { calls: [], answers: {} };
  const { TasksCard, writeOpen, PANEL_FOLDS } = await bundle();
  writeOpen(PANEL_FOLDS.tasks!, true);
  const t = new Date(clock).toISOString();
  const w = workspace({ obligations: [{ id: "t2", title: "Pick the kiln firing schedule", status: "blocked", ask: "Which firing schedule should the kiln use?", afterPrs: [], evidence: "", createdAt: t, updatedAt: t } as never] });
  let r!: Rendered;
  await act(() => { r = create(createElement(TasksCard as never, { workspace: w, theme, compact: false, open: () => false, toggle: () => undefined, now: clock } as never)) as Rendered; });
  assert.ok(labelled(r, "Mark Pick the kiln firing schedule not needed") >= 1, "the needs-you row offers Not needed without opening details");
  await act(() => { r.unmount(); });
});

test("#649 review: a refresh that brings the task's next revision keeps the typed Not needed reason, and says the task changed", { timeout: 60_000 }, async () => {
  (globalThis as { __firstFrameHost?: Host }).__firstFrameHost = { calls: [], answers: {} };
  const { NotNeededSheet } = await bundle();
  const t = new Date(clock).toISOString();
  const task = (revision: number, patch: Record<string, unknown> = {}) => ({ id: "t3", title: "Re-glaze the sample tiles", status: "waiting", afterPrs: [], evidence: "", revision, createdAt: t, updatedAt: t, ...patch });
  const w = workspace({ obligations: [task(1) as never] });
  const client = testQueryClient({ defaultOptions: { queries: { retry: false } } });
  const sheet = (o: unknown) => createElement(QueryClientProvider, { client }, createElement(NotNeededSheet as never, { o, w, theme, compact: false, onClose: () => undefined } as never));
  const field = (r: Rendered) => r.root.findAll(n => typeof n.type !== "string" && n.props.accessibilityLabel === "Why Re-glaze the sample tiles isn't needed")[0]!;
  let r!: Rendered;
  await act(() => { r = create(sheet(task(1))) as Rendered; });
  await act(() => { (field(r).props.onChangeText as (v: string) => void)("The tiles come pre-glazed now."); });
  assert.doesNotMatch(words(r), /updated this task while this was open/);
  // The agent edits the task while the sheet is open; the next read brings revision 2.
  await act(() => { (r as unknown as { update(e: unknown): void }).update(sheet(task(2, { evidence: "Two tiles left." }))); });
  assert.equal(field(r).props.value, "The tiles come pre-glazed now.", "the typed reason survives the new revision");
  assert.match(words(r), /updated this task while this was open/, "and the sheet says the task changed under it");
  // Finished meanwhile: nothing to mark, and the reason is still there.
  await act(() => { (r as unknown as { update(e: unknown): void }).update(sheet(task(3, { status: "done" }))); });
  assert.equal(field(r).props.value, "The tiles come pre-glazed now.");
  assert.match(words(r), /was done while this was open/);
  await act(() => { r.unmount(); });
});
