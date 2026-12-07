// Catch up's whole screen on a phone (invariants 51, 189 and 299). 2026-12-06, the developer on 2.7.0-beta.24 in the
// Paseo Android app: opening Catch up showed only Paseo's "Plugin failed: Cannot convert undefined value to object"
// while web drew the same deck. Catch up had no boundary of its own, so one throw blanked the screen and reached no
// drop report. These render the real screen (CatchUp, compact) under the strict native stand-in, fed by the real client
// stores with fictional replies in a busy deck's shape, and step through every card.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";
import { testQueryClient } from "./support/query-client";
import { sample } from "./support/sample-input";
import { until } from "./support/until";
import { workspace, pr, snapshot } from "./fixtures";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, unknown>; children?: unknown[] };
type Renderer = { root: { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Renderer; act: (f: () => Promise<void>) => Promise<void> };
const native = await import("./support/native/plugin-client.mjs" as string) as { paseoHost: { set(api: unknown): void }; rpc: { reply: (name: string, input: unknown) => unknown }; composersHost: { set(fn: ((sel: unknown) => readonly unknown[]) | null): void } };
const handle = { status: "idle", pendingPermissions: [], current: () => null, refresh: async () => null, subscribe: () => () => {}, timeline: { refetch: async () => ({ entries: [] }) } };
native.paseoHost.set({ agents: { ref: () => handle, get: () => null, subscribe: () => () => {}, list: () => [] } });
const { listEntry } = await import("../shared/list");
const { inboxRowSchema } = await import("../shared/inbox");
const { batchSchema } = await import("../shared/model");
const { createLiveStore } = await import("../client/live");
const { createInboxStore } = await import("../client/inbox-store");
const { createHomeExtras } = await import("../client/home-view");
const { createPaseoWorkspaces } = await import("../client/home-data");
const { setContextSource } = await import("../client/more-context");
const { setDropSender, resetDropReports } = await import("../client/drop-report");
const { CatchUp } = await import("../client/catch-up");
const { QueryClientProvider } = await import("@tanstack/react-query");

const colors = new Proxy({}, { get: () => "#888888" });
const theme = new Proxy({ colors }, { get: (t, k) => (k in t ? t[k as keyof typeof t] : colors) }) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const now = new Date().toISOString(); // real-clock: the deck's ages only read "just now"
const question = (id: string, title: string) => ({ id, title, question: `${title} Which way?`, options: [{ letter: "A", label: "Now" }, { letter: "B", label: "Wait for CI" }], recommend: "A", big: null, background: null, links: [], prKey: null, taskId: null, taskRevision: null, askedBy: "acme-main-1", askedAt: now, mode: "work-around", answer: null, closed: null });
const batch = (id: string, task: Record<string, string>) => batchSchema.parse({ id, tasks: [task], state: "pending", createdAt: now, sentAt: null, settledAt: null, messageId: `${id}-message`, attempts: 0, result: "", recipientAgentId: null });
/** A busy deck: an agent's decision, a finished workspace's Ready to finish (its main agent closed), a repair to send. */
function workspaces() {
  return [
    workspace({ id: "acme-ws-1", title: "Acme checkout", mainAgentId: "acme-main-1", questions: [question("Q1", "Ship the export fix now?")] as never, updatedAt: now }),
    workspace({ id: "acme-ws-4", title: "Acme export", mainAgentId: "acme-main-4", enable_auto_sends: true, prs: [pr({ key: "example/app#3", number: 3, snapshot: snapshot({ state: "MERGED", title: "Add the order export" }) })],
      batches: [batch("done-check", { key: "completion", kind: "completion", target: "workspace", title: "Verify the workspace is finished and declare Done", fingerprint: "f" })], mainClosedSince: now, updatedAt: now } as never),
    workspace({ id: "acme-ws-5", title: "Acme lint", mainAgentId: "acme-main-5", prs: [pr({ key: "example/app#7", number: 7, snapshot: snapshot({ title: "Lint fixes", failedChecks: [{ name: "lint", url: "https://example.com/run/7" }] as never }) })],
      batches: [batch("repairs", { key: "checks:example/app#7", kind: "checks", target: "example/app#7", title: "Fix the failing lint check on example/app#7", fingerprint: "c7" })], updatedAt: now } as never),
  ];
}
/** A reply with every list empty: the contract's own sample, lists cleared. */
const empty = (schema: unknown) => { const clear = (v: unknown): unknown => Array.isArray(v) ? [] : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clear(x)])) : v; return clear(sample(schema)); };
const row = (over: Record<string, unknown>) => inboxRowSchema.parse({ ...(sample(inboxRowSchema) as object), snooze: null, signedOffAt: null, ...over });
const inboxList = {
  etag: "e1", enabled: true, firstRun: false, batchUndo: null, signOffs: 0, error: null, overseer: null, unsorted: null, rows: [
    row({ agentId: "acme-main-1", workspaceId: "acme-ws-1", title: "Checkout agent", workspaceTitle: "Acme checkout", status: "idle", needs: { reasons: [{ reason: "finished", at: now, detail: "Asked a decision", dedupeKey: "f1" }], since: now },
      brief: { kind: "decision", source: "agent", state: "open", ask: "Which encoding?", at: now } }),
  ],
};

/** The host as the stores call it: the worker's replies for this deck; `detail` changes what `follow.get` returns. */
/** Fake replies still on their way: a step has settled once none is and the screen stops changing. */
let inFlight = 0;
const track = async <T,>(f: () => T): Promise<Awaited<T>> => { inFlight++; try { return await f(); } finally { inFlight--; } };
function fakeClient(detail: (w: ReturnType<typeof workspaces>[number]) => unknown = w => w) {
  const reply = (name: string, input: { workspaceId?: string; etag?: string; since?: number } = {}, output?: unknown) => {
    if (name === "follow.list") return input.since !== undefined ? { workspaces: [], error: null, revision: 1, since: 1, full: false, removed: [] } : { workspaces: workspaces().map(w => listEntry(w as never)), error: null, revision: 1, full: true, removed: [] };
    if (name === "follow.inbox-list") return input.etag === "e1" ? { ...inboxList, unchanged: true } : inboxList;
    if (name === "follow.get") { const w = workspaces().find(x => x.id === input.workspaceId); return { workspace: w ? detail(w) : null, revision: 1, error: null }; }
    if (name === "follow.priorities") return { items: [] };
    if (name.endsWith(".read")) return { status: "ready", revision: "r1", values: {} };
    return output ? empty(output) : {};
  };
  native.rpc.reply = (name, input) => track(() => reply(name, input as never));
  const page = async () => ({ entries: [], pageInfo: { nextCursor: null }, subscription: { release: async () => undefined } });
  return {
    rpc: (contract: { name: string; output?: unknown }, input?: Record<string, unknown>) => track(() => reply(contract.name, input as never, contract.output)),
    paseo: { agents: { subscribe: () => () => undefined, list: page, ref: () => null, get: () => null }, workspaces: { subscribe: () => () => undefined, list: page } },
    addSidebarHeaderItem: () => () => undefined,
  } as never;
}

const textOf = (r: Renderer) => r.root.findAll(n => n.type === "Text").map(n => [n.props.children].flat(9).filter(x => typeof x === "string" || typeof x === "number").join("")).filter(Boolean).join(" | ");

/** Opens Catch up on a phone, then presses Skip on every card; returns each card's text and the first error React logged. */
async function walkDeck(client: never, faulty?: string) {
  const store = createLiveStore(client);
  // `faulty`: that workspace's card throws as it draws, in Hermes's words: its detail read, while the card itself makes it
  // (not the deck's read-ahead of the next card).
  const inCard = () => /CardViewBody/.test(new Error().stack ?? "");
  const live = faulty ? { ...store, revisionOf: (id: string) => { if (id === faulty && inCard()) throw new TypeError("Cannot convert undefined value to object"); return store.revisionOf(id); } } : store;
  const inbox = createInboxStore(client), extras = createHomeExtras(client);
  setContextSource(extras);
  const sources = { inbox, live, paseo: createPaseoWorkspaces(client), extras };
  await until(() => live.all().length > 0 && inbox.rows().length > 0, "the stores' first reads");
  const briefDeps = { signOff() {}, openNext() {}, openAgent() {}, workspace: (id: string) => live.get(id), openPanel() {}, row: () => null, noteDone() {}, endDone() {}, holdAnswered() {} };
  const cards: string[] = []; let error: unknown = null; let r: Renderer | undefined;
  const orig = console.error; const warn = console.warn;
  console.error = (...a: unknown[]) => { if (!/deprecated|not wrapped in act/.test(String(a[0]))) error ??= a[0]; }; console.warn = () => {};
  try {
    await act(async () => { r = create(createElement(QueryClientProvider, { client: testQueryClient() }, createElement(CatchUp, { theme, compact: true, deps: { sources, briefDeps, openHome() {}, openPanel() {} }, navigation: undefined, onExit() {} }))); });
    // A step has settled when no reply is on its way and the screen reads the same across one more flush.
    let before = "";
    const settled = (changed: (text: string) => boolean, label: string) => until(async () => {
      await act(async () => { await new Promise(res => setTimeout(res, 0)); });
      const now = textOf(r!); const quiet = inFlight === 0 && now === before && changed(now); before = now; return quiet;
    }, label);
    await settled(t => /\bof \d+\b|End of the deck/.test(t), "the first card");
    for (let i = 0; i < 10; i++) {
      cards.push(textOf(r!));
      const skip = r!.root.findAll(n => typeof n.props.accessibilityLabel === "string" && /^Skip this/.test(n.props.accessibilityLabel as string) && typeof n.props.onPress === "function")[0];
      if (!skip) break;
      const shown = cards.at(-1)!;
      await act(async () => { (skip.props.onPress as () => void)(); });
      await settled(t => t !== shown, "the next card after Skip");
    }
  } catch (e) { error ??= e; } finally {
    console.error = orig; console.warn = warn;
    r?.unmount(); live.stop(); inbox.stop(); await extras.stop();
  }
  return { cards, error };
}

test("Catch up on a phone: every card of a busy deck renders under the phone's rules", async () => {
  const { cards, error } = await walkDeck(fakeClient());
  assert.equal(error, null, `crashed on a phone: ${(error as Error)?.stack ?? String(error)}`);
  assert.match(cards[0]!, /1 of 3 .*Which encoding\?/, "the decision card first");
  assert.ok(cards.some(c => /Ready to finish .*Ask to finish/.test(c)), "the Done check card, with Ask to finish");
  assert.ok(cards.some(c => /Send 1 repair/.test(c)), "the repair card, with its Send");
  assert.match(cards.at(-1)!, /End of the deck/, "and Skip reaches the end");
});

test("Catch up on a phone: a card that can't be drawn is one line with Skip, reported, and the deck goes on", async () => {
  const drops: { part: string; section: string | null; message: string }[] = [];
  resetDropReports(); setDropSender(async d => { drops.push(d); });
  // The repair card throws as it draws, with the words the phone showed.
  const { cards } = await walkDeck(fakeClient(), "acme-ws-5");
  setDropSender(null);
  const failed = cards.find(c => /This card couldn't be shown/.test(c));
  assert.ok(failed, `the broken card is one line, not a blank screen:\n${cards.join("\n")}`);
  assert.match(failed!, /Cannot convert undefined value to object/, "naming the error");
  assert.ok(cards.some(c => /Ready to finish/.test(c)), "the other cards still draw");
  assert.match(cards.at(-1)!, /End of the deck/, "and the deck still reaches its end");
  assert.ok(drops.some(d => d.part === "card" && d.section === "catch-up"), `the throw reaches the daemon's drop report: ${JSON.stringify(drops)}`);
});

test("Catch up on a phone: a question card draws when the asking agent's composer has no text (invariant 299)", async () => {
  // 2026-12-07, beta.28 in the Android app: "Cannot read property 'includes' of undefined" on the question cards.
  const asked: unknown[] = [];
  native.composersHost.set(sel => { asked.push(sel); return [{ context: "agent", attachments: [], setPrompt() {}, insertText() {}, focus: async () => {} }]; });
  // The agent's ask points at its open question, so the deck deals that question's card (the real QuestionBody).
  const brief = inboxList.rows[0]!.brief as { questionIds?: string[] };
  brief.questionIds = ["Q1"];
  try {
    const { cards, error } = await walkDeck(fakeClient());
    assert.equal(error, null, `crashed on a phone: ${(error as Error)?.stack ?? String(error)}`);
    assert.ok(!cards.some(c => /couldn't be shown/.test(c)), `every card draws:\n${cards.join("\n")}`);
    assert.ok(asked.some(s => JSON.stringify(s) === JSON.stringify({ agentId: "acme-main-1" })), `a question card asked for the asking agent's composer: ${JSON.stringify(asked)}\n${cards.join("\n")}`);
    assert.match(cards.at(-1)!, /End of the deck/);
  } finally { native.composersHost.set(null); delete brief.questionIds; }
});

test("the inbox's rows are one list while it is off: Catch up's deck never re-deals every render", async () => {
  const client = { rpc: async () => ({ ...inboxList, enabled: false, rows: [] }), paseo: { agents: { subscribe: () => () => undefined } } } as never;
  const inbox = createInboxStore(client);
  await until(() => inbox.data() !== null, "the inbox's first read");
  assert.equal(inbox.rows(), inbox.rows(), "the same empty list each read, so readers memoizing on rows see no change");
  inbox.stop();
});
