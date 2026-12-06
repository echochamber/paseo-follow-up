// Invariant 279, one-row-per-workspace. 2026-12-06, the developer's screenshot: the sidebar view's Pinned section showed
// one pinned workspace twice, a Sending row ("1 repair queued · sends when the main agent's …") beside its Needs-you
// row ("Question · … · 1 running"). buildHome folded only other root agents' Working rows into a Needs-you row
// (invariant 240) and kept every Sending row, and Pinned lifts every pinned row from every group, so both sat side by
// side. A workspace is one row on Home, the sidebar view and phones, whatever groups its agents would fall into; the
// one exception is a second agent's own ask (invariant 250: "an ask, an error, a pause or a permission keeps its own
// row"), each a Needs-you row of its own agent.
import test from "node:test";
import assert from "node:assert/strict";
import { buildHome, homeCounts, type HomeModel } from "../shared/home";
import { arrangeHome, arrangedCounts, DEFAULT_HOME_VIEW } from "../shared/home-arrange";
import type { InboxRow, Reason } from "../shared/inbox";
import { batchSchema, type Workspace } from "../shared/model";
import { questionSchema } from "../shared/questions";
import { workspace } from "./fixtures";

const NOW = Date.parse("2026-11-09T09:50:00.000Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const row = (agentId: string, patch: Partial<InboxRow> = {}): InboxRow => ({
  agentId, workspaceId: "w-kite", title: "Main", workspaceTitle: "Kite telemetry", multiRoot: false, status: "idle", delegatedFrom: null, resumesAt: null,
  lastActivityAt: at(5), needs: null, snooze: null, signedOffAt: null, undoable: false, seq: 1, muteTurn: false, enable_finish_flags: true, brief: null, ...patch,
});
const flagged = (agentId: string, reason: Reason, patch: Partial<InboxRow> = {}) =>
  row(agentId, { needs: { reasons: [{ reason, at: at(3), detail: `${reason} detail`, dedupeKey: reason }], since: at(3) }, ...patch });
const repair = () => batchSchema.parse({ id: "rep-7", tasks: [{ key: "checks:example/kite#41", kind: "checks", target: "example/kite#41", title: "Fix the failing checks on #41", fingerprint: "f41" }],
  state: "pending", createdAt: at(20), sentAt: null, settledAt: null, messageId: "rep-7-m", attempts: 0, result: "", recipientAgentId: null });
const question = (id: string) => questionSchema.parse({ id, title: "Which sampling rate for the beta?", question: "Which sampling rate for the beta, in full", recommend: "A", askedBy: "kite-main",
  askedAt: at(10), mode: "keep-building", options: ["A", "B"].map(letter => ({ letter, label: `Option ${letter}`, consequence: `What ${letter} costs` })) });
// The screenshot's workspace: Auto-send on, a repair queued while the main agent works, and an open question.
const kite = (patch: Partial<Workspace> = {}) => workspace({ id: "w-kite", title: "Kite telemetry", mainAgentId: "kite-main", prs: [], enable_auto_sends: true,
  autoSendsBaseline: { at: at(600), keys: [] } as never, batches: [repair()], questions: [question("Q3")], runtimeBusy: true, backgroundBusy: true, updatedAt: at(30), ...patch });
const paseo = [{ id: "w-kite", name: "Kite telemetry", project: "acme", activityAt: at(5), pinnedAt: "2026-11-08T08:00:00.000Z" }];
const all = (m: HomeModel) => m.groups.flatMap(g => g.items);
const ofKite = (m: HomeModel) => all(m).filter(s => s.workspaceId === "w-kite");

test("a queued repair under a running main agent and an open question: one row, Needs you, saying both", () => {
  const model = buildHome({ now: NOW, rows: [row("kite-main", { status: "running", turnStartedAt: at(4) } as never)], tracked: [kite()], paseo: paseo as never });
  const rows = ofKite(model);
  assert.equal(rows.length, 1, `one row for the workspace, got ${rows.map(s => `${s.key}:${s.group}`).join(", ")}`);
  const [only] = rows;
  assert.equal(only!.group, "needs", "it sits where what it needs puts it");
  assert.equal(only!.word, "Question");
  assert.equal(only!.running, 1, "· 1 running stays");
  assert.ok(only!.badges.some(b => b.text === "1 repair queued"), `the Sending row's news rides along as a detail: ${JSON.stringify(only!.badges)}`);
  assert.equal(homeCounts(model).sending, 0, "the strip counts no Sending row it doesn't list");
  assert.equal(homeCounts(model).needs, 1);
  // Pinned (the sidebar view and Home) lifts it once.
  const arranged = arrangeHome(model, DEFAULT_HOME_VIEW, id => paseo.find(p => p.id === id) as never);
  assert.deepEqual(arranged.pinned!.map(s => s.workspaceId), ["w-kite"]);
  assert.equal(arrangedCounts(model, arranged).needs, 1);
});

// Every pair of groups two root agents of one workspace can land in. The fixture makes each agent's row by its inbox
// state; whatever the pair, the workspace keeps one row, except two agents' own asks (invariant 250).
const states: Record<string, (id: string) => InboxRow> = {
  needs: id => flagged(id, "permission", { multiRoot: true, title: id }),
  running: id => row(id, { status: "running", multiRoot: true, title: id }),
  later: id => flagged(id, "review", { multiRoot: true, title: id, snooze: { until: at(-120), at: at(1) } }),
  idle: id => row(id, { multiRoot: true, title: id }),
};
const tracked = (patch: Partial<Workspace>) => kite({ questions: [], contributorAgentIds: ["kite-helper"], ...patch });
const variants: Record<string, Partial<Workspace>> = {
  "repair queued": { runtimeBusy: false, backgroundBusy: false },
  "question open": { batches: [], questions: [question("Q4")], runtimeBusy: false, backgroundBusy: false },
  "nothing": { batches: [], runtimeBusy: false, backgroundBusy: false },
};

test("whatever groups a workspace's agents fall into, it is one row, unless two agents each ask", () => {
  for (const [vName, v] of Object.entries(variants)) for (const [mainState, mk] of Object.entries(states)) for (const [helperState, mkHelper] of Object.entries(states)) {
    const model = buildHome({ now: NOW, rows: [mk("kite-main"), mkHelper("kite-helper")], tracked: [tracked(v)], paseo: paseo as never });
    const rows = ofKite(model);
    const asks = rows.filter(s => s.group === "needs");
    const label = `${vName}, main ${mainState}, helper ${helperState}: ${rows.map(s => `${s.key}:${s.group}`).join(", ")}`;
    if (asks.length > 1) {
      assert.equal(rows.length, asks.length, `${label}: beside two asks, no third row`);
      assert.equal(new Set(asks.map(s => s.agentId)).size, asks.length, `${label}: each ask is its own agent's`);
    } else {
      assert.equal(rows.length, 1, label);
      // Two rows in one group: the main agent's speaks for the workspace.
      if (mainState === helperState && mainState !== "idle") assert.equal(rows[0]!.agentId, "kite-main", `${label}: the main agent's row stays`);
    }
    const arranged = arrangeHome(model, DEFAULT_HOME_VIEW, id => paseo.find(p => p.id === id) as never);
    assert.equal(arranged.pinned!.length, rows.length, `${label}: Pinned shows what the groups list`);
    const counts = arrangedCounts(model, arranged);
    for (const g of ["sending", "waiting", "later", "quiet"] as const)
      assert.equal(counts[g], rows.filter(s => s.group === g).length, `${label}: ${g} counts only the rows it lists`);
    // Working counts every row with a running agent, whichever group it's in (working-lists-every-running-workspace).
    assert.equal(counts.running, rows.filter(s => s.group === "running" || !!s.running).length, `${label}: Working counts the running workspace once`);
  }
});

// Invariants 279 + 282: an update speaks for its workspace right after an ask (SPEAKS: needs, updates, sending, …), so
// the news stays visible while another of its agents runs; the running agent folds into it (a Finished row whose own
// agent is idle carries no running mark, invariant 240: "Finished · 1 running" read as the finished agent running). An ask
// in the same workspace still drops the update (282) before the fold.
test("an update and a running agent in one workspace: one row, the update (279 + 282)", () => {
  const ws = tracked({ batches: [], runtimeBusy: false, backgroundBusy: false });
  const update = (patch: Partial<InboxRow> = {}) => flagged("kite-main", "finished", { title: "kite-main", multiRoot: true, ...patch });
  const helperRuns = row("kite-helper", { status: "running", multiRoot: true, title: "kite-helper", turnStartedAt: at(2) } as never);
  for (const [order, rows] of [["update first", [update(), helperRuns]], ["running first", [helperRuns, update()]]] as const) {
    const model = buildHome({ now: NOW, rows: [...rows], tracked: [ws], paseo: paseo as never });
    const mine = ofKite(model);
    const label = `${order}: ${mine.map(s => `${s.key}:${s.group}`).join(", ")}`;
    assert.equal(mine.length, 1, label);
    assert.equal(mine[0]!.group, "updates", `${label}: the news speaks for the workspace`);
    assert.equal(mine[0]!.agentId, "kite-main", label);
    assert.ok(!mine[0]!.running, `${label}: the finished agent's row doesn't claim it runs`);
    const counts = homeCounts(model);
    assert.equal(counts.running, 0, `${label}: no Working row it doesn't list`);
    assert.equal(counts.updates, 1); assert.equal(counts.needs, 0, `${label}: an update never counts as Needs you`);
    const arranged = arrangeHome(model, DEFAULT_HOME_VIEW, id => paseo.find(p => p.id === id) as never);
    assert.deepEqual(arranged.pinned!.map(s => s.key), [mine[0]!.key], `${label}: Pinned lifts the one row`);
  }
  // 282 first: the helper asks, so the workspace shows the ask, never the update, and the running agent stays folded.
  const asks = flagged("kite-helper", "permission", { multiRoot: true, title: "kite-helper" });
  const withAsk = ofKite(buildHome({ now: NOW, rows: [update(), asks, row("kite-third", { status: "running", multiRoot: true, title: "kite-third" })], tracked: [tracked({ batches: [], runtimeBusy: false, backgroundBusy: false, contributorAgentIds: ["kite-helper", "kite-third"] })], paseo: paseo as never }));
  assert.deepEqual(withAsk.map(s => `${s.agentId}:${s.group}`), ["kite-helper:needs"], "an ask in the workspace drops its update");
});
