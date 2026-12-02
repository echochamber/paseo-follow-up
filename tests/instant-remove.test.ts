// every-remove-is-instant (AGENTS.md invariant 202). 2026-12-02, the developer: "when removing custom panels, it takes a
// couple seconds instead of being instant". A shown card's ⋯ → Remove (with a confirm step first) and the Needs-you x
// waited for the request (follow.card-act / follow.dismiss) and then for the next feed push or refetch before the item
// left: two round trips over the relay, 1-3 s in the harness. Root cause: nothing on the client hid it; every surface
// drew the server's copy. Now the click puts it in client/pending-removals.ts and every surface reads its workspaces
// through one overlay (shared/optimistic-removals.ts), beside the answers in flight.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";
import { cardRemoval, settledRemovals, withPendingRemovals } from "../shared/optimistic-removals";
import { needsYou } from "../shared/attention";
import { dismissItem } from "../server/dismiss";
import { DEVELOPER } from "../shared/actor";
import { INVARIANTS } from "../shared/status-invariants";
import type { Workspace } from "../shared/model";
import { clock, pr, snapshot, workspace } from "./fixtures";
import { until } from "./support/until";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { unmount(): void }; act: (f: () => Promise<void> | void) => Promise<void> };
const removals = await import("../client/pending-removals");
const { runCardAction } = await import("../client/row-actions");
const { useDismiss } = await import("../client/dismiss");
const { rpc } = await import("./support/native/plugin-client.mjs" as string) as { rpc: { reply: (name: string, input: unknown) => unknown } };
const { QueryClientProvider } = await import("@tanstack/react-query");
const { testQueryClient } = await import("./support/query-client");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Fictional: acme's checkout workspace shows two cards and has an approved PR to merge and an open question.
const iso = (t = clock) => new Date(t).toISOString();
const cards = [{ id: "perf", title: "Checkout API latency", updatedAt: iso(), by: "main-agent" }, { id: "queue", title: "Retry queue", updatedAt: iso(), by: "main-agent" }];
const question = { id: "Q1", title: "Missing keys", question: "What shows when a key is missing?", options: [{ letter: "A", label: "English" }, { letter: "B", label: "The key" }], recommend: null, big: null, background: null, links: [], prKey: null, taskId: null, taskRevision: null, askedBy: "main-agent", askedAt: iso(), mode: "work-around", closed: null, answer: null };
const make = (): Workspace => workspace({ shownCards: cards, prs: [pr({ snapshot: snapshot({ reviewDecision: "APPROVED", graphiteMergeStatus: "READY_TO_MERGE" }) })], questions: [question as never] } as never);
const clear = () => removals.settleRemovals(Object.keys(removals.pendingRemovals()));

test("the overlay drops a removed card and nothing else; an empty overlay keeps the object", () => {
  const w = make();
  assert.equal(withPendingRemovals(w, {}), w);
  const out = withPendingRemovals(w, { [`${w.id}/${cardRemoval("perf")}`]: { at: clock } }, clock);
  assert.deepEqual(out.shownCards?.map(c => c.id), ["queue"]);
  assert.equal(out.prs, w.prs, "nothing else is copied");
  assert.deepEqual(settledRemovals(w, { [`${w.id}/${cardRemoval("perf")}`]: { at: clock } }), [], "the server still shows it");
  assert.deepEqual(settledRemovals(out, { [`${w.id}/${cardRemoval("perf")}`]: { at: clock } }), [`${w.id}/card:perf`], "a copy without it settles it");
});

test("a dismissed item reads exactly as the server will record it", () => {
  for (const kind of ["merge", "question"]) {
    const w = make();
    const item = needsYou(w, clock).find(i => i.kind === kind)!;
    assert.ok(item, `the fixture shows a ${kind} item`);
    const overlaid = withPendingRemovals(w, { [`${w.id}/${item.key}`]: { at: clock } }, clock);
    const server = structuredClone(w); dismissItem(server, item.key, DEVELOPER, clock);
    assert.deepEqual(needsYou(overlaid, clock).map(i => i.key), needsYou(server, clock).map(i => i.key), `${kind}: the overlay agrees with the server`);
    assert.deepEqual(settledRemovals(server, { [`${w.id}/${item.key}`]: { at: clock } }), [`${w.id}/${item.key}`], `${kind}: the server's copy settles it`);
  }
});

test("invariant: every-remove-is-instant holds on the fixture", () => {
  const inv = INVARIANTS.find(i => i.id === "every-remove-is-instant")!;
  assert.equal(inv.check(make() as never, clock), null);
});

test("a card's Remove hides it before the request returns; a refusal brings it back", async t => {
  t.after(clear);
  const w = make();
  let release!: (v: { message: string }) => void; let refuse!: (e: Error) => void;
  const act = () => new Promise<{ message: string }>((res, rej) => { release = res; refuse = rej; });
  const target = { workspaceId: w.id, id: "perf", title: "Checkout API latency", keep: false, act, openLarge: () => undefined };
  const done = runCardAction({ action: "card_remove" }, target);
  const view = () => withPendingRemovals(w, removals.pendingRemovals());
  assert.deepEqual(view().shownCards?.map(c => c.id), ["queue"], "gone on the click, with the request still out");
  release({ message: "Removed." }); assert.equal(await done, true);
  assert.deepEqual(view().shownCards?.map(c => c.id), ["queue"], "still gone after the reply, until the server's copy shows it");
  removals.settleRemovals(settledRemovals({ ...w, shownCards: [cards[1]] }, removals.pendingRemovals()));
  assert.deepEqual(removals.pendingRemovals(), {}, "settled by the server's copy");

  const again = runCardAction({ action: "card_remove" }, { ...target, id: "queue", title: "Retry queue" });
  assert.deepEqual(view().shownCards?.map(c => c.id), ["perf"]);
  refuse(new Error("Follow-up is restarting.")); assert.equal(await again, false);
  assert.deepEqual(view().shownCards?.map(c => c.id), ["perf", "queue"], "a refusal brings it back");
});

test("the Needs-you x hides the item before follow.dismiss returns; a refusal brings it back", async t => {
  t.after(clear);
  const w = make();
  const item = needsYou(w, clock).find(i => i.kind === "merge")!;
  let dismiss!: ReturnType<typeof useDismiss>;
  function Probe() { dismiss = useDismiss(); return null; }
  const reply = rpc.reply;
  let refuse!: (e: Error) => void;
  rpc.reply = () => new Promise((_, rej) => { refuse = rej; });
  t.after(() => { rpc.reply = reply; });
  let r!: { unmount(): void };
  await act(async () => { r = create(createElement(QueryClientProvider, { client: testQueryClient() }, createElement(Probe, {}))); });
  t.after(() => r.unmount());
  const shown = () => needsYou(withPendingRemovals(w, removals.pendingRemovals(), clock), clock).map(i => i.key);
  dismiss({ workspaceId: w.id, key: item.key });
  assert.ok(!shown().includes(item.key), "gone on the click, with the request still out");
  refuse(new Error("Follow-up is restarting."));
  await until(() => shown().includes(item.key), "a refusal brings it back");
});
