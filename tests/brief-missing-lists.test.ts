// A brief that reaches the card without its lists (invariant 266, one-row-never-blanks-the-view). 2026-12-05, the
// developer on 2.7.0-beta.8 in the phone app: the main agent asked with needs_you {kind: "decision", ask, questions}
// (no decisions, facts or links), and when the question was answered the card drew its answered form, whose
// hasOriginal read b.facts.length: "Cannot read property 'length' of undefined" blanked the Follow-up tab. A brief the
// host hands over unparsed, or one stored by an older version, may lack any list; every one reads as empty
// (shared/brief.ts wholeBrief). The real BriefCard under the native stand-in, open and answered, every surface's props.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { testQueryClient } from "./support/query-client";
import { briefSchema } from "../shared/brief";
import { clock, workspace } from "./fixtures";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; children: unknown[]; parent: Node | null };
type Rendered = { root: Node & { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Rendered; act: (f: () => Promise<void> | void) => Promise<void> };
const { BriefCard } = await import("../client/brief");
const { rpc } = await import("./support/native/plugin-client.mjs" as string) as { rpc: { reply: (name: string, input: unknown) => unknown } };
const colors = new Proxy({}, { get: () => "#888888" });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = new Date(clock).toISOString();
const q = { id: "Q2", title: "Resume?", question: "Resume from the cursor?", options: [{ letter: "A", label: "Resume", consequence: "fast" }, { letter: "B", label: "Over", consequence: "slow" }], recommend: "A", big: null, background: null, links: [], prKey: null, taskId: null, taskRevision: null, askedBy: "main-agent", askedAt: at, mode: "work-around", via: "ask", closed: null };
for (const answered of [false, true]) for (const shape of ["parsed", "no lists", "no decisions"]) for (const state of ["open", "answered"]) {
  const w = workspace({ questions: [{ ...q, answer: answered ? { choice: "A", at, by: "developer", delivery: { state: "sent", to: "main-agent", messageId: "m", at, reason: null } } : null } as never] });
  const raw = { id: "brief:a1", source: "agent", kind: "decision", ask: "Pick how the export resumes", at, workspaceId: w.id, questionIds: ["Q2"], ...(shape === "no lists" ? { decisions: [] } : {}), state, ...(state === "answered" ? { outcome: "You picked A" } : {}) };
  const b = shape === "parsed" ? briefSchema.parse(raw) : raw;
  for (const props of [{}, { bare: true }, { embedded: true, bare: true }, { embedded: true }]) test(`a ${shape} decision brief, ${state}, ${state} q-answered=${answered} ${JSON.stringify(props)}`, async () => {
    rpc.reply = name => name === "follow.inbox-brief" ? { brief: b } : null;
    const deps = { signOff() {}, openNext() {}, openAgent() {}, openPanel() {}, workspace: () => w };
    let r!: Rendered; let error: unknown = null;
    const orig = console.error; console.error = () => {};
    try { await act(async () => { r = create(createElement(QueryClientProvider, { client: testQueryClient({ defaultOptions: { queries: { retry: false } } }) }, createElement(BriefCard, { item: { data: b }, theme: { colors }, layout: { compact: true }, agentId: "main-agent", deps, ...props }))); }); await act(async () => { await new Promise(res => setTimeout(res, 20)); }); }
    catch (e) { error = e; } finally { console.error = orig; }
    assert.equal(error, null, (error as Error)?.stack?.split("\n").slice(0, 4).join(" | "));
    await act(() => r.unmount());
  });
}
