// Invariant 299 (hermes-sees-what-v8-sees), a host composer's text. 2026-12-07, the developer on 2.7.0-beta.28 in the
// Paseo Android app: some Catch up cards read "This card couldn't be shown · Cannot read property 'includes' of
// undefined". The question card read `composer?.prompt.includes(…)`, and the app's composer for the asking agent had
// no `prompt`, though Paseo types it a string. Every read of a composer's text now goes through shared/composer-text.ts,
// and a composer whose text isn't a string counts as no composer. These render every question surface, the reply box
// and Put in chat with such a composer, under the strict native stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createElement as ce } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { testQueryClient } from "./support/query-client";
import { questionSchema, type Question } from "../shared/questions";
import { briefSchema } from "../shared/brief";
import { composerText, readsText } from "../shared/composer-text";
import { putInChat, putInChatOrCopy } from "../shared/put-in-chat";
import { until } from "./support/until";
import { clock, workspace } from "./fixtures";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
type Rendered = { root: Node & { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Rendered; act: (f: () => Promise<void> | void) => Promise<void> };
const native = await import("./support/native/plugin-client.mjs" as string) as { composersHost: { set(fn: ((sel: unknown) => readonly unknown[]) | null): void }; rpc: { reply: (name: string, input: unknown) => unknown } };
/** The Android app's composer for the asking agent: every command there, no `prompt`. */
const asked: unknown[] = [];
const textless = { context: "agent", attachments: [], setPrompt() {}, insertText() {}, focus: async () => {} };
native.composersHost.set(sel => { asked.push(sel); return [textless]; });
const { QuestionBody, QuestionSheet, QuestionStepper } = await import("../client/questions");
const { NeedsYouBlock } = await import("../client/needs-you");
const { BriefCard } = await import("../client/brief");
const { useDraftText } = await import("../client/draft-text");
const { useChatComposer } = await import("../client/put-in-chat");
const { forgetDrafts } = await import("../client/question-draft");
const colors = new Proxy({}, { get: () => "#888888" });
const theme = new Proxy({ colors }, { get: (t, k) => (k in t ? t[k as keyof typeof t] : colors) }) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } };

const at = new Date(clock).toISOString();
const q: Question = questionSchema.parse({
  id: "Q2", title: "Which export format?", question: "Which format should the nightly export use?", askedBy: "acme-main", askedAt: at, mode: "work-around",
  options: [{ letter: "A", label: "CSV" }, { letter: "B", label: "Parquet" }], recommend: "A",
});
const w = workspace({ id: "acme-ws", title: "Acme export", mainAgentId: "acme-main", questions: [q] });
const textOf = (n: unknown): string => typeof n === "string" ? n : n && typeof n === "object" && "children" in n ? ((n as Node).children ?? []).map(textOf).join("") : "";
const clients: QueryClient[] = [];
test.after(() => { for (const c of clients) c.clear(); native.composersHost.set(null); });

/**
 * Renders `el` and waits for `ready` (the card's options on screen, by default) or a logged error; returns its text and
 * the first error React logged (a boundary's catch included).
 */
async function mount(el: unknown, ready: (text: string) => boolean = text => /CSV/.test(text)) {
  forgetDrafts(); asked.length = 0;
  let r!: Rendered; let error: unknown = null;
  const orig = console.error; const warn = console.warn;
  console.error = (...a: unknown[]) => { if (!/deprecated|not wrapped in act/.test(String(a[0]))) error ??= a[0]; }; console.warn = () => {};
  const textNow = () => r ? r.root.findAll(n => typeof n.type === "string").map(textOf).join("\n") : "";
  try {
    await act(async () => { r = create(createElement(QueryClientProvider, { client: clients[clients.push(testQueryClient({ defaultOptions: { queries: { retry: false } } })) - 1] }, el)); });
    await until(async () => { await act(async () => {}); return error !== null || ready(textNow()); }, "the surface drawn");
  }
  catch (e) { error ??= e; }
  finally { console.error = orig; console.warn = warn; }
  const text = textNow();
  r?.unmount();
  return { text, error };
}

const brief = briefSchema.parse({ id: "brief:q2", source: "agent", kind: "decision", ask: q.title, at, workspaceId: w.id, questionIds: [q.id], decisions: [{ id: q.id, question: q.question, options: q.options }] });
// The worker's live read: this brief is still the agent's open ask, so the chat card keeps asking (not "moved on").
const standInReply = native.rpc.reply;
native.rpc.reply = (name, input) => name === "follow.inbox-brief" ? { brief } : standInReply(name, input);
test.after(() => { native.rpc.reply = standInReply; });
const surfaces: [string, unknown][] = [
  ["the panel and the workspace view", createElement(QuestionBody, { workspace: w, question: q, theme, now: clock, compact: false, dismissAt: "foot" })],
  ["Catch up's card (phone)", createElement(QuestionBody, { workspace: w, question: q, theme, now: clock, compact: true, inline: false, dismissAt: "host", moreContext: false })],
  ["the inline card (chat, Needs you)", createElement(QuestionBody, { workspace: w, question: q, theme, now: clock, compact: true, inline: true })],
  ["the question sheet", createElement(QuestionSheet, { workspace: w, questionId: q.id, theme, compact: true, onClose() {} })],
  ["the question stepper", createElement(QuestionStepper, { workspace: w, theme, compact: true })],
  ["Needs you", createElement(NeedsYouBlock, { workspace: w, theme, compact: true, now: clock, actions: {} })],
  ["the chat's brief card", createElement(BriefCard, { item: { data: brief }, theme: { colors }, layout: { compact: true }, agentId: "acme-main", deps: { signOff() {}, openNext() {}, openAgent() {}, openPanel() {}, workspace: () => w } })],
];

for (const [name, el] of surfaces) {
  test(`invariant 299: ${name} draws a question when the asking agent's composer has no text`, async () => {
    const { text, error } = await mount(el);
    assert.equal(error, null, `threw: ${(error as Error)?.stack ?? String(error)}`);
    assert.doesNotMatch(text, /couldn't be shown/);
    assert.match(text, /CSV/, "the card's options are on screen");
    assert.ok(asked.some(s => JSON.stringify(s) === JSON.stringify({ agentId: "acme-main" })), "the card asked the host for the asking agent's composer");
    assert.doesNotMatch(text, /message box, not sent yet/, "an unreadable composer never claims the answer is in it");
  });
}

test("invariant 299: a composer without text counts as none, so Put in chat falls back to Copy", async () => {
  let got: unknown = "unset";
  function Probe() { got = useChatComposer("acme-main"); return null; }
  const { error } = await mount(createElement(Probe, null), () => got !== "unset");
  assert.equal(error, null);
  assert.equal(got, null);
});

test("invariant 299: the reply box keeps its own words beside a composer without text, and never takes '' as an edit", async () => {
  mem.clear();
  const out: { d?: ReturnType<typeof useDraftText> } = {};
  function Box() { out.d = useDraftText("acme-main"); return null; }
  let r!: Rendered;
  await act(async () => { r = create(createElement(Box, null)); });
  await act(async () => { out.d!.set("Ship it after the"); });
  assert.equal(out.d!.shared, false, "not shared with a composer Follow-up can't read");
  assert.equal(out.d!.value, "Ship it after the");
  r.unmount();
});

test("invariant 299: composerText is a string for every composer the host may hand over", async () => {
  for (const c of [null, undefined, {}, { prompt: undefined }, { prompt: null }, { prompt: 4 }]) { assert.equal(composerText(c as never), ""); assert.equal(readsText(c as never), false); }
  assert.equal(composerText({ prompt: "draft" }), "draft"); assert.equal(readsText({ prompt: "" }), true);
  // Put in chat itself, handed such a composer anyway, inserts and never throws.
  const inserted: string[] = [];
  const c = { insertText: (t: string) => { inserted.push(t); }, focus: async () => {} };
  assert.equal(await putInChat(c, "Q2: A"), "inserted");
  assert.deepEqual(inserted, ["Q2: A"]);
  let copied = false;
  assert.equal(await putInChatOrCopy({ insertText() {}, focus: async () => { throw new Error("no chat"); } }, "Q2: A", { inChat() {}, copy() { copied = true; } }), "copied");
  assert.ok(copied);
});

/** Every file whose code reads a host composer: the client, its entry, and the shared Put in chat rule. */
function clientFiles(): string[] {
  const root = new URL("..", import.meta.url).pathname;
  const walk = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);
  return [...walk("client"), "index.client.tsx", "shared/put-in-chat.ts"];
}

test("invariant 299: no client code reads a composer's `prompt` except through composerText", () => {
  const root = new URL("..", import.meta.url).pathname;
  const bare: string[] = [];
  for (const file of clientFiles()) {
    const lines = readFileSync(join(root, file), "utf8").split("\n");
    lines.forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, "").replace(/`[^`]*`|"[^"]*"|'[^']*'/g, "\"\"");
      if (/\??\.prompt\b/.test(code)) bare.push(`${file}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(bare, [], "read a host composer's text with composerText (shared/composer-text.ts)");
});
