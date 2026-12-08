import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createElement } from "react";
import type { Batch, Task, Workspace } from "../shared/model";
import { needsYou, sendAsk } from "../shared/attention";
import { buildHome, resortHome } from "../shared/home";
import { needChips, needsEntries } from "../shared/view-r";
import { chipSpoken } from "../shared/row-chips";
import { until } from "./support/until";
import { clock, workspace } from "./fixtures";

/**
 * Invariant 314 (`a-send-that-waits-on-you-has-its-send`). A send that waits on the developer (an agent they haven't
 * messaged lately, Auto-send off, the backlog) is a Needs-you item only (`sending-never-waits-on-you`), so Needs you is
 * the only place its Send can be. One decision says which send that is (`sendAsk`), and every surface that shows it
 * offers that one Send: Home's row and the sidebar view's (the row's chip), the new view's index (the same chip) and
 * its page (SendButton), Home's detail pane, Catch up and phones (NeedsYouList, SendButton). Invented data only.
 * 2026-12-08: the new view's page for "Send 2 repairs" showed why it waited and its Messages (each repair Queued, no
 * Send: the strip leaves it to Needs you), and its index row had no Send either, so there was nowhere to press.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const at = (ms: number) => new Date(clock - ms).toISOString();
const t = (kind: Task["kind"], n: number): Task => ({ key: `${kind}:acme/kiln#${n}`, kind, target: `acme/kiln#${n}`, title: `Fix ${kind} on acme/kiln#${n}`, fingerprint: "f" });
const pending = (patch: Partial<Batch> = {}): Batch => ({ id: "b-ember", messageId: "m-ember", attempts: 0, result: "", recipientAgentId: null, contextPath: null, activityAt: null, acknowledgmentError: null,
  recoveryHandoffs: [], tasks: [t("conflict", 31), t("checks", 32)], state: "pending", createdAt: at(600_000), sentAt: null, settledAt: null, ...patch });
const waits: Record<string, Partial<Workspace>> = {
  stale: { enable_auto_sends: true, sendWait: "stale" },
  "auto off": { enable_auto_sends: false },
};
const ws = (patch: Partial<Workspace>) => workspace({ id: "w-kiln", title: "Kiln temperature alerts", mainAgentTitle: "Kiln temperature alerts", batches: [pending()], ...patch });

test("314: one decision names the send that waits on you, and only while the server would take its Send", () => {
  for (const [name, patch] of Object.entries(waits)) {
    const w = ws(patch);
    assert.equal(sendAsk(needsYou(w, clock))?.batchId, "b-ember", name);
  }
  // Out with the agent, or going out on its own: Sending's row, never Needs you's Send.
  assert.equal(sendAsk(needsYou(ws({ enable_auto_sends: true }), clock)), null, "goes out on its own");
  assert.equal(sendAsk(needsYou(ws({ enable_auto_sends: false, batches: [pending({ state: "sent", sentAt: at(1000) })] }), clock)), null, "already sent");
});

test("314: Home's row and the sidebar view's carry the Send chip, on every sort", () => {
  for (const [name, patch] of Object.entries(waits)) {
    const model = buildHome({ rows: [], tracked: [ws(patch)], paseo: [], now: clock });
    const row = model.byKey.get("ws:w-kiln")!;
    assert.equal(row.group, "needs", name);
    assert.deepEqual(row.chips?.chips, [{ kind: "send", label: "Send 2 repairs" }], `${name}: Home's row`);
    assert.deepEqual(row.chips?.target, { kind: "send", workspaceId: "w-kiln", batchId: "b-ember", what: "2 repairs" });
    assert.equal(chipSpoken(row.chips!.chips[0]!, row.chips!.target), "Send 2 repairs to the main agent");
    for (const sort of ["priority", "recent", "name", "oldest", "project"] as const)
      assert.deepEqual(resortHome(model, sort).byKey.get("ws:w-kiln")?.chips?.chips, row.chips?.chips, `${name}: the sidebar view sorted by ${sort}`);
  }
});

test("314: the new view's index row carries the same Send chip", () => {
  for (const [name, patch] of Object.entries(waits)) {
    const w = ws(patch);
    const entry = needsEntries(needsYou(w, clock), { permissions: 0, brief: null }).find(e => e.kind === "item" && e.item.kind === "send");
    assert.ok(entry, name);
    assert.deepEqual(needChips(entry, w)?.chips, [{ kind: "send", label: "Send 2 repairs" }], `${name}: the index row`);
  }
});

test("314: a blocked send names its blocker and draws no chip (never a Send the server refuses)", () => {
  // Another message still open holds the queue: the server would refuse this Send, so the row says why instead.
  const w = ws({ enable_auto_sends: false, batches: [pending(), pending({ id: "b-out", state: "sent", sentAt: at(1000) })] });
  const items = needsYou(w, clock);
  const send = items.find(i => i.kind === "send");
  assert.equal(send?.kind === "send" && send.blocker, "Another batch is still open");
  assert.equal(sendAsk(items), null);
  const entry = needsEntries(items, { permissions: 0, brief: null }).find(e => e.kind === "item" && e.item.kind === "send")!;
  assert.equal(needChips(entry, w), null);
});

test("314: Home's pane, Catch up, the panel and phones draw a send through the one SendButton", async () => {
  const needs = await readFile(join(root, "client/needs-you.tsx"), "utf8");
  assert.match(needs, /case "send": return <SendButton\b/, "NeedsYouList's send row is SendButton");
  // Every client file that draws something for a send item: SendButton, the row chip, or a reason it draws no Send.
  const DRAWS_NO_SEND: Record<string, string> = {
    "catch-up.tsx": "its card is NeedsYouList's row (the key handler presses that row's SendButton)",
    "home-list.tsx": "the backlog line opens to the workspaces, each row with its Send chip",
    "view-r.tsx": "checked by the render below",
  };
  const files = (await import("node:fs/promises")).readdir(join(root, "client"));
  for (const f of (await files).filter(f => f.endsWith(".tsx"))) {
    const src = await readFile(join(root, "client", f), "utf8");
    if (!/kind === "send"|case "send"/.test(src) || f === "needs-you.tsx" || f === "row-chips.tsx" || f === "send-control.tsx") continue;
    if (/<SendButton\b/.test(src)) continue;
    assert.ok(DRAWS_NO_SEND[f], `client/${f} draws a send item: give it SendButton or name why it draws no Send`);
  }
});

type Probe = { texts: number; views: number; rpcs: Record<string, number>; layouts: { testID?: string; onLayout: (e: unknown) => void }[]; inputs: unknown[]; presses: { label?: string; onPress?: () => void }[]; icons: string[]; spinners: number; hovers: unknown[] };

test("314: the new view's page for a send that waits on you has its Send, and it sends", { timeout: 240_000 }, async () => {
  const { bundleView, newProbe } = await import("./support/view-probe");
  const { viewCards, linked, packed } = await import("./support/view-r-cost");
  const { testQueryClient } = await import("./support/query-client");
  const { QueryClientProvider } = await import("@tanstack/react-query");
  const { create } = await import("react-test-renderer" as string) as { create: (el: unknown) => { toJSON(): unknown; unmount(): void } };
  const probe = { ...newProbe(), presses: [], icons: [], spinners: 0, hovers: [] } as Probe;
  const sent: unknown[] = [];
  (globalThis as { __viewProbe?: unknown }).__viewProbe = probe;
  (globalThis as { __viewProbeRpc?: unknown }).__viewProbeRpc = { "follow.cards": () => ({ cards: viewCards(), removed: [] }), "follow.linked-items": () => linked(), "follow.updates": () => ({ version: "2.7.0", phase: { kind: "current" } }),
    "follow.reviewer-settings": () => ({ config: { defaults: [], repos: {} }, noReviewRepos: [] }), "follow.send": (input: unknown) => { sent.push(input); return { ...w, batches: [{ ...w.batches[0]!, state: "sent" }] }; } };
  (globalThis as { document?: unknown }).document = { addEventListener: () => undefined, removeEventListener: () => undefined, querySelector: () => null, body: { style: {} } };
  const base = packed();
  // No questions, so the send is the first ask and the reader opens on it (the view opens the first ask on its own).
  const w = { ...base, questions: [], enable_auto_sends: true, sendWait: "stale", batches: [pending({ tasks: [t("conflict", 2152), t("checks", 2143)].map(x => ({ ...x, target: x.target.replace("kiln", "storefront"), key: x.key.replace("kiln", "storefront") })) })] } as Workspace;
  const { WorkspaceView, display } = await bundleView(root, "send-waits-on-you");
  display?.publishDisplay?.({ enable_workspace_view_beta: true, enable_cards: true });
  const theme = { colors: new Proxy({}, { get: () => "#000" }) };
  const client = testQueryClient({ defaultOptions: { queries: { retry: false } } });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  let last = -1;
  const quiet = () => { const n = probe.texts + probe.views; const same = n === last; last = n; return same; };
  const settle = async (label: string) => { last = -1; await until(() => probe.presses.length > 0 && quiet(), label); };
  const r = create(createElement(QueryClientProvider, { client }, createElement(WorkspaceView as never, { theme, layout: { compact: false }, workspace: w, folds: { isOpen: () => true, toggle: () => undefined, version: "" }, openSettings: () => undefined, openOverview: () => undefined, resize: null, place: "tab" } as never)));
  try {
    await until(() => probe.layouts.some(l => l.testID === "follow-up-view-tab"), "the view's layout target");
    probe.presses = [];
    probe.layouts.filter(l => l.testID === "follow-up-view-tab").at(-1)!.onLayout({ nativeEvent: { layout: { width: 1440, height: 900, x: 0, y: 0 } } });
    await settle("the view drawn");
    const words = JSON.stringify(r.toJSON());
    assert.match(words, /haven't messaged this agent lately/, "the page says why it waits on you");
    const send = [...probe.presses].reverse().find(p => /^Send 2 repairs to /.test(p.label ?? ""));
    assert.ok(send?.onPress, `the page has its Send; pressables: ${probe.presses.map(p => p.label).filter(Boolean).join(" | ")}`);
    send.onPress!();
    await until(() => sent.length > 0, "follow.send");
    assert.deepEqual(sent[0], { workspaceId: w.id, batchId: "b-ember" });
  } finally { r.unmount(); client.clear(); delete (globalThis as { document?: unknown }).document; }
});
