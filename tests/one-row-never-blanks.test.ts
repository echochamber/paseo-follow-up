// one-row-never-blanks-the-view (invariant 266). 2026-12-05, the developer on 2.7.0-beta.8 in the Paseo phone app:
// after answering a question, the workspace's Follow-up tab showed only Paseo's "Plugin failed: Cannot read property
// 'length' of undefined". The new workspace view (client/view-r.tsx) had no boundary of its own, so one throw while
// drawing it blanked the whole tab. These render the tab's phone path with the new view on, under the strict native
// stand-in, with one item its code can't draw, and check the rest still draws. Every name is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";
import { testQueryClient } from "./support/query-client";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, unknown>; children?: unknown[] };
type Root = { root: { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Root; act: (f: () => Promise<void>) => Promise<void> };
const native = await import("./support/native/plugin-client.mjs" as string) as { rpc: { reply: (name: string, input: unknown) => unknown }; paseoHost: { set(api: unknown): void } };
const handle = { status: "idle", current: () => null, refresh: async () => null, timeline: { refetch: async () => ({ entries: [] }) } };
native.paseoHost.set({ agents: { ref: () => handle, get: () => null, subscribe: () => () => {}, list: () => [] } });
const { QueryClientProvider } = await import("@tanstack/react-query");
const { PanelWorkspace } = await import("../client/panel");
const { publishDisplay } = await import("../client/display-store");
const { workspace, pr, snapshot } = await import("./fixtures");
const { setDropSender, resetDropReports } = await import("../client/drop-report");
const { recordDrop, DROPS_KEPT } = await import("../server/client-drops");
const { clientDropSchema } = await import("../shared/contracts");
const { mkdtemp, readFile } = await import("node:fs/promises");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");
const reports: unknown[] = [];
setDropSender(async d => { reports.push(d); return { ok: true }; });

const colors = new Proxy({}, { get: () => "#888888" });
const theme = new Proxy({ colors }, { get: (t, k) => (k in t ? t[k as keyof typeof t] : colors) }) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const at = "2026-01-01T12:00:00Z";
const question = (id: string, title: string) => ({ id, title, question: `${title} Which way should the acme export go?`, options: [{ letter: "A", label: "Resume from the cursor" }, { letter: "B", label: "Start over" }],
  recommend: "A", big: null, background: null, links: [], prKey: "example/app#731", taskId: null, taskRevision: null, askedBy: "main-agent", askedAt: at, mode: "decision", answer: null, closed: null, via: "ask" });
const task = (id: string, title: string, patch: Record<string, unknown> = {}) => ({ id, title, status: "waiting", afterPrs: ["example/app#731"], evidence: "", createdAt: at, updatedAt: at, ...patch });

async function renderTab(w: unknown) {
  resetDropReports(); reports.length = 0;
  publishDisplay({ enable_workspace_view_beta: true } as never);
  native.rpc.reply = () => null;
  const props = { workspaceId: "acme-ws", workspace: w, theme, layout: { compact: true, platform: "android" }, host: { id: "h", label: "h" }, place: "tab", tab: "t",
    openView: () => {}, openOverview: () => {}, openSettings: () => {}, dockSide: () => {}, navigation: { openAgent: () => {}, openWorkspace: () => {} } };
  let r: Root | undefined; let error: unknown = null; const warned: string[] = [];
  const err = console.error; const warn = console.warn; console.error = () => {}; console.warn = (...a: unknown[]) => { warned.push(a.map(String).join(" ")); };
  try {
    await act(async () => { r = create(createElement(QueryClientProvider, { client: testQueryClient() }, createElement(PanelWorkspace, props))); });
    await act(async () => { await new Promise(res => setTimeout(res, 20)); });
  } catch (e) { error = e; } finally { console.error = err; console.warn = warn; }
  return { r, error, warned };
}
const texts = (r: Root) => r.root.findAll(n => n.type === "Text").flatMap(n => (n.children ?? []).filter(c => typeof c === "string")).join(" ");

const base = (patch: Record<string, unknown>) => workspace({ id: "acme-ws", title: "acme-ledger-export", goal: "Resumable ledger export",
  prs: [pr({ key: "example/app#731", number: 731, snapshot: snapshot({ title: "Ledger export: write a cursor" }) })],
  questions: [question("Q1", "Resume from the cursor?") as never], obligations: [task("t1", "Backfill the cursor table") as never], ...patch });

test("one-row-never-blanks-the-view: a task the view can't draw drops only its own rows; Needs you, the header and the question still draw on a phone", async () => {
  // A task in a status this client doesn't know (a newer worker's): the task rows' words for it are undefined.
  const { r, error, warned } = await renderTab(base({ obligations: [task("t1", "Backfill the cursor table", { afterPrs: [42] }) as never] }));
  assert.equal(error, null, `the whole tab failed on a phone: ${(error as Error)?.stack}`);
  const shown = texts(r!);
  assert.match(shown, /Resume from the cursor\?/, "the question's Needs-you row still draws");
  assert.match(shown, /acme-ledger-export/, "the header still draws");
  assert.ok(warned.some(w => /couldn't be (drawn|made)/.test(w)), `the dropped part is logged: ${warned.join(" | ")}`);
  // And reported to the daemon, code-side facts only: the part, its section, the error. Never a title.
  const tasks = reports.filter(x => (x as { section?: string }).section === "tasks");
  assert.ok(tasks.length >= 1, `the task part's drop is reported: ${JSON.stringify(reports)}`);
  for (const x of reports) { assert.ok(clientDropSchema.safeParse(x).success, `a report fits the contract: ${JSON.stringify(x)}`); assert.doesNotMatch(JSON.stringify(x), /Backfill|cursor table|acme-ledger/, "no developer or agent text"); }
  await act(async () => { r!.unmount(); });
});

test("one-row-never-blanks-the-view: a Needs-you item the view can't draw drops only itself", async () => {
  // A question whose options never arrived: its row's chips read them.
  const { r, error } = await renderTab(base({ questions: [question("Q1", "Resume from the cursor?") as never, { ...question("Q2", "Keep the old export?"), options: undefined } as never] }));
  assert.equal(error, null, `the whole tab failed on a phone: ${(error as Error)?.stack}`);
  assert.match(texts(r!), /acme-ledger-export/, "the header still draws");
  await act(async () => { r!.unmount(); });
});

test("one-row-never-blanks-the-view: the daemon keeps the last DROPS_KEPT drop reports, each with the version", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "fu-drops-")), "client-drops.jsonl");
  for (let i = 0; i < DROPS_KEPT + 5; i++) await recordDrop(file, { part: "row", section: "tasks", message: `boom ${i}`, stack: ["at TaskRow"], platform: "android" }, "9.9.9-beta.1", 1_000 + i);
  const lines = (await readFile(file, "utf8")).trim().split("\n").map(l => JSON.parse(l));
  assert.equal(lines.length, DROPS_KEPT);
  assert.equal(lines.at(-1).message, `boom ${DROPS_KEPT + 4}`);
  assert.equal(lines[0].version, "9.9.9-beta.1");
  assert.equal(lines[0].platform, "android");
});
