// one-pr-detail (AGENTS.md invariant 377). The workspace view's PR sheet showed a PR's status but never its
// description; the Pull requests page's pane had description, conversation, files and facts. DESIGN.md's Before → after
// (2.8.0): "The pane's PR detail is one component. The sheet draws the same component in its modal frame, so it gains
// the description too." These checks render the real sheet under the strict native stand-in and read what it asked
// the worker for: one follow.pr-detail read while it is open, none while closed or with the Pull requests feature off.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { createElement as ce } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { testQueryClient } from "./support/query-client";
import { until } from "./support/until";
import { pr, snapshot, workspace } from "./fixtures";
import { sheetEdit, sheetReads, subjectOfInbox, subjectOfWorkspacePr } from "../shared/pr-subject";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; children: unknown[]; parent: Node | null };
type Rendered = { root: Node & { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Rendered; act: (f: () => Promise<void> | void) => Promise<void> };
const { PrSheet } = await import("../client/pr-sheet");
const { publishDisplay } = await import("../client/display-store");
const { rpc, rpcCalls } = await import("./support/native/plugin-client.mjs" as string) as { rpc: { reply: (name: string, input: unknown) => unknown }; rpcCalls: { name: string; input: unknown }[] };
const colors = new Proxy({}, { get: () => "#888888" });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Invented: a fictional repository, people and words.
const KEY = "example/app#41";
const w = workspace({ prs: [pr({ key: KEY, number: 41, snapshot: snapshot({ title: "Retry webhook deliveries", url: "https://github.com/example/app/pull/41", head: "abc123", threads: [{ id: "T1", updatedAt: "2026-01-01T09:00:00Z" }] }) })] });
const DETAIL = {
  key: KEY, body: "Retries each failed delivery **three times** with backoff.", images: {},
  threads: [{ id: "T1", path: "server/hooks.ts", line: 12, resolved: false, outdated: false, canReply: true, canResolve: true, canUnresolve: false, more: 0,
    comments: [{ id: "C1", author: "dana", name: "Dana Lee", body: "Cap the backoff at a minute?", at: Date.parse("2026-01-01T09:00:00Z"), url: "https://github.com/example/app/pull/41#c1" }] }],
  threadsTotal: 1, threadsCursor: null,
  files: [{ path: "server/hooks.ts", change: "modified", additions: 14, deletions: 3 }], filesTotal: 1, filesCursor: null,
  // The facts only the detail read knows (invariant 376), and the checks the sheet's own status already says.
  assignees: [{ login: "omar-x", name: "Omar Vance" }],
  linked: [{ kind: "linear", key: "HOOK-7", title: "Webhooks drop on a slow consumer", url: "https://linear.app/example/issue/HOOK-7", status: "In Progress", tone: "active" }],
  checks: [{ name: "unit-tests", state: "passed", url: null }], checksTotal: 1, mine: true,
};
rpc.reply = name => name === "follow.pr-detail" ? DETAIL : null;
const clients: QueryClient[] = [];
test.after(() => { for (const c of clients) c.clear(); });
test.afterEach(() => publishDisplay({} as never));

const textOf = (n: unknown): string => typeof n === "string" ? n : n && typeof n === "object" && "children" in n ? ((n as Node).children ?? []).map(textOf).join("") : "";
async function sheet(prKey: string | null, compact = false, settled: (r: Rendered) => boolean = () => true): Promise<Rendered> {
  let r!: Rendered;
  const orig = console.error; console.error = () => {};
  try {
    await act(async () => {
      r = create(createElement(QueryClientProvider, { client: clients[clients.push(testQueryClient({ defaultOptions: { queries: { retry: false } } })) - 1] },
        createElement(PrSheet, { workspace: w, prKey, intent: null, theme: { colors }, compact, browserReady: false, onClose() {} })));
    });
    // The read lands after the first paint: wait on what the test reads. A wait that fails unmounts here (the caller
    // never gets the renderer to unmount in its own finally).
    try { await act(async () => { await until(() => settled(r), "the sheet's detail"); }); }
    catch (error) { r.unmount(); throw error; }
  } finally { console.error = orig; }
  return r;
}
const detailReads = () => rpcCalls.filter(c => c.name === "follow.pr-detail");

for (const compact of [false, true]) test(`the open sheet draws the PR detail: description, conversation, files, beside its facts (${compact ? "phone" : "desktop"})`, async () => {
  rpcCalls.length = 0;
  const r = await sheet(KEY, compact, r => textOf(r.root).includes("hooks.ts"));
  try {
    const all = textOf(r.root);
    assert.ok(all.includes("Retry webhook deliveries"), "the title");
    assert.ok(all.includes("Retries each failed delivery"), "the description");
    assert.ok(all.includes("Cap the backoff at a minute?"), "the conversation");
    assert.ok(all.includes("server/") && all.includes("hooks.ts"), "the files");
    assert.ok(all.includes("1 unresolved review thread"), "the workspace's own facts stay");
    // One place per fact: the detail adds Linked and Assignees; the checks and reviewers stay the sheet's own lines.
    assert.ok(all.includes("HOOK-7") && all.includes("Webhooks drop on a slow consumer"), "Linked, from the detail read");
    assert.ok(all.includes("Omar Vance"), "Assignees, from the detail read");
    const heads = r.root.findAll(n => n.props.accessibilityRole === "header").map(textOf);
    assert.ok(heads.includes("Linked") && heads.includes("Assignees"), `the detail's facts as blocks: ${heads.join(", ")}`);
    assert.ok(!heads.includes("Checks") && !heads.includes("Reviewers") && !heads.includes("Status"), `no second Checks, Reviewers or Status: ${heads.join(", ")}`);
    assert.ok(!all.includes("unit-tests") && !all.includes("View all"), "the pane's checks list stays the pane's");
    // Description's Edit, the developer's own open PR: a header-row action like the pane's others (an icon named for
    // what it does), never a full-size button beside a small heading.
    const edit = r.root.findAll(n => n.props.accessibilityLabel === "Edit on GitHub" && n.props.accessibilityRole === "button");
    assert.ok(edit.length > 0, "Description's Edit");
    assert.ok(!all.includes("Edit on GitHub"), "named by its label, not drawn as words");
    const box = edit.map(n => typeof n.props.style === "function" ? n.props.style({ pressed: false, hovered: false }) : n.props.style).find(st => st && typeof st.width === "number");
    assert.equal(box?.width, compact ? 44 : 28, "the same box as the pane's other header actions: a phone tap target on a phone");
    assert.ok(r.root.findAll(n => n.props.testID === "follow-up-pr-detail").length > 0, "drawn by the one detail component");
    assert.deepEqual(detailReads().map(c => c.input), [{ key: KEY, head: "abc123" }], "one read, the page's own, for the head the workspace knows");
  } finally { r.unmount(); }
});

test("a closed sheet reads nothing", async () => {
  rpcCalls.length = 0;
  const r = await sheet(null);
  try { assert.equal(detailReads().length, 0); } finally { r.unmount(); }
});

test("with the Pull requests feature off the sheet reads nothing and shows its status as before", async () => {
  publishDisplay({ enable_prs: false } as never);
  rpcCalls.length = 0;
  const r = await sheet(KEY);
  try {
    const all = textOf(r.root);
    assert.equal(detailReads().length, 0, "invariant 328: nothing reads for the page's detail while its switch is off");
    assert.ok(all.includes("1 unresolved review thread"));
    assert.ok(!all.includes("Retries each failed delivery"));
    assert.ok(!all.includes("Description"), "no empty Description block");
  } finally { r.unmount(); }
});

test("the subject: a workspace PR keys its read on its head and newest thread; never read before Follow-up read it", () => {
  const s = subjectOfWorkspacePr(w.prs[0]!);
  assert.deepEqual(s, { key: KEY, repo: "example/app", number: 41, url: "https://github.com/example/app/pull/41", headSha: "abc123", updatedAt: Date.parse("2026-01-01T09:00:00Z") });
  assert.equal(subjectOfWorkspacePr(pr({ snapshot: null })), null);
  assert.equal(sheetReads(pr({ snapshot: null }), true), false);
  assert.equal(sheetReads(w.prs[0]!, false), false);
  assert.equal(sheetReads(w.prs[0]!, true), true);
  assert.equal(subjectOfInbox({ repo: "example/app", number: 7, url: "u", headSha: "h", updatedAt: 5, additions: 1, deletions: 2 } as never).key, "example/app#7");
});

test("the sheet's Edit: the developer's own open PR, ownership from the forge as on the pane", () => {
  assert.deepEqual(sheetEdit(w.prs[0]!, { mine: true }), { label: "Edit on GitHub", url: "https://github.com/example/app/pull/41" });
  assert.equal(sheetEdit(w.prs[0]!, { mine: false }), null, "a contributor's PR under another login");
  assert.equal(sheetEdit(w.prs[0]!, {}), null, "unknown is no Edit");
  assert.equal(sheetEdit(w.prs[0]!, undefined), null, "not read yet");
  assert.equal(sheetEdit(pr({ snapshot: snapshot({ state: "MERGED", url: "https://github.com/example/app/pull/41" }) }), { mine: true }), null);
  assert.equal(sheetEdit(pr({ snapshot: null }), { mine: true }), null);
});

test("with the Pull requests feature turned off after a read, the warm cache draws nothing", async () => {
  rpcCalls.length = 0;
  const r = await sheet(KEY, false, r => textOf(r.root).includes("Omar Vance"));
  try {
    await act(async () => { publishDisplay({ enable_prs: false } as never); });
    const all = textOf(r.root);
    assert.ok(!all.includes("Omar Vance") && !all.includes("HOOK-7"), "no detail facts from the cache");
    assert.ok(!all.includes("Retries each failed delivery"), "no description from the cache");
    assert.ok(all.includes("1 unresolved review thread"), "its status as before");
  } finally { r.unmount(); }
});

test("the facts stay mounted across the width breakpoint, so the sheet's picker keeps its state", async () => {
  const { PrDetailBody } = await import("../client/pr-detail");
  let mounts = 0;
  const { useEffect } = await import("react");
  const Facts = () => { useEffect(() => { mounts++; }, []); return null; };
  const description = { enabled: true, body: "Words.", loading: false, error: null, detail: undefined, queryKey: ["k"] };
  const s = subjectOfWorkspacePr(w.prs[0]!)!;
  let r!: Rendered;
  await act(async () => { r = create(createElement(QueryClientProvider, { client: clients[clients.push(testQueryClient()) - 1] },
    createElement(PrDetailBody, { ctx: { theme: { colors }, compact: false, now: 0, openLink() {} }, s, description, facts: () => createElement(Facts, null), initialWidth: 400 }))); });
  try {
    const box = () => r.root.findAll(n => n.props.testID === "follow-up-pr-detail")[0]!;
    for (const width of [900, 400, 900]) await act(async () => { box().props.onLayout({ nativeEvent: { layout: { width, height: 100, x: 0, y: 0 } } }); });
    assert.equal(mounts, 1, "one mount across beside → above → beside");
  } finally { r.unmount(); }
});

test("a thread write drops the PR's other kept reads, never this one's or another PR's", async () => {
  const { dropOtherReads } = await import("../client/pr-detail");
  const q = testQueryClient();
  const now = ["follow-up", "pr-detail", KEY, "abc123", 0];
  q.setQueryData(now, DETAIL); q.setQueryData(["follow-up", "pr-detail", KEY, "abc123", 5], DETAIL); q.setQueryData(["follow-up", "pr-detail", "example/app#9", "x", 0], DETAIL);
  dropOtherReads(q as never, KEY, now);
  assert.deepEqual(q.getQueryCache().getAll().map(x => x.queryKey).sort(), [now, ["follow-up", "pr-detail", "example/app#9", "x", 0]].sort());
  q.clear();
});

test("one component: the description, conversation and files live only in client/pr-detail.tsx, and both surfaces draw it", () => {
  const read = (f: string) => readFileSync(new URL(`../client/${f}`, import.meta.url), "utf8");
  for (const f of ["prs.tsx", "pr-sheet.tsx"]) {
    const src = read(f);
    assert.match(src, /<PrDetailBody\b/, `${f} draws PrDetailBody`);
    for (const name of ["Conversation", "Files", "ThreadCard", "Patch", "useDescription"]) assert.doesNotMatch(src, new RegExp(`function ${name}\\b`), `${f} keeps no ${name} of its own`);
    assert.doesNotMatch(src, /useRpc\(prDetailRpc\)/, `${f} reads the detail only through useDescription`);
    for (const name of ["Facts", "ChecksFacts", "ReviewersFacts", "LinkedFacts", "People"]) assert.doesNotMatch(src, new RegExp(`function ${name}\\b`), `${f} keeps no ${name} of its own: the facts column is the detail's`);
  }
  // The sheet draws the detail-only facts, never the pane's Checks or Reviewers blocks (its own status says those).
  const sheet = read("pr-sheet.tsx");
  assert.match(sheet, /<DetailFacts\b/);
  assert.doesNotMatch(sheet, /<(Facts|ChecksFacts|ReviewersFacts)\b/);
});
