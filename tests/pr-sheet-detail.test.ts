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
const { publishDisplay } = await import("../client/display");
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
  checks: [{ name: "unit-tests", state: "passed", url: null }], checksTotal: 1,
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
    // The read lands after the first paint: wait on what the test reads.
    await act(async () => { await until(() => settled(r), "the sheet's detail"); });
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
    assert.ok(all.includes("Edit on GitHub"), "Description's Edit, the developer's own open PR");
    assert.ok(r.root.findAll(n => n.props.testID === "follow-up-pr-detail").length > 0, "drawn by the one detail component");
    assert.deepEqual(detailReads().map(c => c.input), [{ key: KEY }], "one read, the page's own");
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

test("the sheet's Edit: an open PR with an address, on its forge", () => {
  assert.deepEqual(sheetEdit(w.prs[0]!), { label: "Edit on GitHub", url: "https://github.com/example/app/pull/41" });
  assert.equal(sheetEdit(pr({ snapshot: snapshot({ state: "MERGED", url: "https://github.com/example/app/pull/41" }) })), null);
  assert.equal(sheetEdit(pr({ snapshot: null })), null);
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
