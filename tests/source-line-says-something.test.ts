// a-source-line-says-something (AGENTS.md invariant 41). The developer on a phone, tapping the brief card's ⓘ: "The
// 'stated by the agent' info thing is useless lol, why is it needed". Every card carried a source line, and most of
// them ("Stated by the agent.", "From the failed turn.", "From Follow-up's PR state.") said only where the card came
// from, which the card already shows. A card now has a line only when it says where to act or why Follow-up couldn't
// act; without one there is no line on phones and no footer on desktop. A kept line is shown on phones without a tap.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { testQueryClient } from "./support/query-client";
import { briefSchema, pickBrief, type BriefSources, type PrState } from "../shared/brief";
import { clock, workspace } from "./fixtures";

const pr: PrState = { key: "acme/app#813", number: 813, url: "https://example.invalid/pr/813", title: "CSV export", facts: [{ icon: "CircleCheck", label: "Required checks pass", tone: "ok" }], mergeable: true, event: "Checks failed on #813 lint" };
const reviewers = { prKey: pr.key, repo: "acme/app", number: 813, url: pr.url, names: ["Dana"] };

/** Every pickBrief branch, and the line it carries: null unless it tells the developer something the card doesn't. */
const CASES: [string, BriefSources, string | null][] = [
  ["permission", { permission: { title: "edit config.ts", subagent: null } }, "Answer it in Paseo's prompt just below."],
  ["subagent permission", { permission: { title: "edit config.ts", subagent: { id: "sub1", title: "Reviewer" } } }, "Answer it in the subagent's view."],
  ["paused", { paused: { note: null, resetsAt: "14:00" } }, "Session Guard's automatic switch found no account it was allowed to use."],
  ["error", { error: { message: "API error 529" } }, null],
  ["agent", { agent: { ask: "Rotate the staging API key", kind: "action" } }, null],
  ["agent with PR facts", { agent: { ask: "Review #813", kind: "review" }, pr: { ...pr, event: null } }, null],
  ["reviewers named", { reviewers, pr }, "Open review threads go to the agent; reviewers are yours."],
  ["reviewers unset", { reviewers: { ...reviewers, names: [] } }, "No reviewers set for acme/app; Add reviewers lets you pick."],
  ["PR event", { pr }, null],
  ["fallback", {}, null],
];

test("a-source-line-says-something: every pickBrief branch carries a line only when it says where to act or why", () => {
  for (const [name, sources, line] of CASES) assert.equal(pickBrief(sources).sourceLine, line, name);
});

test("a-source-line-says-something: no line only names where the card came from", () => {
  for (const [name, sources] of CASES) {
    const line = pickBrief(sources).sourceLine;
    if (line === null) continue;
    assert.doesNotMatch(line, /^(Stated by|From )/, `${name}: "${line}" names a source, not a place to act`);
  }
});

test("a brief saved with a provenance-only line reads back without one; a line that says something is kept", () => {
  const base = { id: "brief:t1", source: "agent", kind: "action", ask: "Rotate the key", at: new Date(clock).toISOString() };
  for (const old of ["Stated by the agent.", "Stated by the agent. PR, CI and review state from Follow-up.", "From the failed turn.", "From Follow-up's PR state.", "No brief stated by the agent; nothing is guessed."])
    assert.equal(briefSchema.parse({ ...base, sourceLine: old }).sourceLine, null, old);
  assert.equal(briefSchema.parse({ ...base, sourceLine: "From Follow-up's PR state. Open review threads go to the agent; reviewers are yours." }).sourceLine, "Open review threads go to the agent; reviewers are yours.");
  assert.equal(briefSchema.parse(base).sourceLine, null, "no line at all");
  assert.equal(briefSchema.parse({ ...base, sourceLine: "No reviewers set for acme/app; Add reviewers lets you pick." }).sourceLine, "No reviewers set for acme/app; Add reviewers lets you pick.");
});

// ---------- the card: no line, no ⓘ and no footer ----------
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));
register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; children: unknown[]; parent: Node | null };
type Rendered = { root: Node & { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Rendered; act: (f: () => Promise<void> | void) => Promise<void> };
const { BriefCard } = await import("../client/brief");
const { rpc } = await import("./support/native/plugin-client.mjs" as string) as { rpc: { reply: (name: string, input: unknown) => unknown } };
const colors = new Proxy({}, { get: () => "#888888" });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const w = workspace({});
const clients: QueryClient[] = [];
test.after(() => { for (const c of clients) c.clear(); });
const deps = { signOff() {}, openNext() {}, openAgent() {}, openPanel() {}, workspace: () => w };

const KEPT = "No reviewers set for acme/app; Add reviewers lets you pick.";
async function card(sources: BriefSources, compact: boolean, sourceLine?: string): Promise<Rendered> {
  const b = briefSchema.parse({ ...pickBrief(sources), ...(sourceLine ? { sourceLine } : {}), id: "brief:t1", at: new Date(clock).toISOString(), workspaceId: w.id });
  rpc.reply = name => name === "follow.inbox-brief" ? { brief: b } : null;
  let r!: Rendered;
  const orig = console.error; console.error = () => {};
  try { await act(async () => { r = create(createElement(QueryClientProvider, { client: clients[clients.push(testQueryClient({ defaultOptions: { queries: { retry: false } } })) - 1] }, createElement(BriefCard, { item: { data: b }, theme: { colors }, layout: { compact }, agentId: "main-agent", deps }))); await new Promise(res => setTimeout(res, 20)); }); }
  finally { console.error = orig; }
  return r;
}
const infoButtons = (r: Rendered) => r.root.findAll(n => typeof n.props.onPress === "function" && /card details|where this comes from/i.test(n.props.accessibilityLabel ?? ""));
const textOf = (r: Rendered) => { const t = (n: any): string => typeof n === "string" ? n : n?.children ? n.children.map(t).join("") : ""; return t(r.root); };
const infoIcons = (r: Rendered) => r.root.findAll(n => n.props.name === "Info");

test("phones: no ⓘ on any card; a card's line, when it has one, is shown without a tap", async () => {
  const none = await card({ agent: { ask: "Rotate the staging API key", kind: "action" } }, true);
  try {
    assert.equal(infoButtons(none).length, 0, "no ⓘ");
    assert.equal(infoIcons(none).length, 0, "no line");
  } finally { none.unmount(); }
  const some = await card({ agent: { ask: "Rotate the staging API key", kind: "action" } }, true, KEPT);
  try {
    assert.equal(infoButtons(some).length, 0, "no ⓘ to tap");
    assert.ok(textOf(some).includes(KEPT), "the line is shown");
  } finally { some.unmount(); }
});

test("desktop: a card without a line has no footer; a card with one keeps it", async () => {
  const none = await card({ agent: { ask: "Rotate the staging API key", kind: "action" } }, false);
  try { assert.equal(infoIcons(none).length, 0, "no footer"); } finally { none.unmount(); }
  const some = await card({ agent: { ask: "Rotate the staging API key", kind: "action" } }, false, KEPT);
  try { assert.ok(infoIcons(some).length > 0, "the footer stays"); } finally { some.unmount(); }
});
