import test from "node:test";
import assert from "node:assert/strict";
import { featureOf, headline, machineCostOf, heldLines, lineTokens, limitShare, ownWindow, ownWindowWords, unknownWords, usageStats, type TipContext, type UsageRecord } from "../shared/usage-stats";
import { usageKey, type Usage } from "../shared/usage";
import { RPC_TOOLS, PARITY } from "../server/agent-parity";

// Invented data only: workspace ids, titles, models and numbers are made up for the tests.
const NOW = Date.parse("2031-04-15T12:00:00Z");
const RESET = "2031-04-15T14:00:00Z"; // the window runs 09:00–14:00
const at = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();
const row = (o: Partial<UsageRecord> & Pick<UsageRecord, "name">): UsageRecord => ({
  v: 1, at: at(30), kind: "job", trigger: "background", provider: "claude", model: "claude-haiku-9", workspaceId: null, ok: true, reason: null,
  inputTokens: 1000, cachedInputTokens: 0, outputTokens: 100, costUsd: 0.01, durationMs: 900, ...o,
});
const ctx = (o: Partial<TipContext> = {}): TipContext => ({
  overseerModel: null, rankerCadence: 60, summariesCap: 60, saved: {}, compassCadence: "2h",
  on: { overseer: true, ranker: true, summaries: true, compass: true, dispatch: true },
  enable_auto_sends_default: true,
  workspaces: { "ws-a": { title: "Orchard sync", enable_auto_sends: true }, "ws-b": { title: "Lantern export", enable_auto_sends: true }, "ws-c": { title: "Quiet one", enable_auto_sends: false } },
  ...o,
});
const stats = (records: UsageRecord[], o: Partial<Parameters<typeof usageStats>[1]> = {}) =>
  usageStats(records, { period: "window", now: NOW, ctx: ctx(), window: { account: "Claude", pct: 40, resetsAt: RESET }, machineWindowCostUsd: null, autoTurnsPerHour: 6, ...o });

test("usage: each call's name maps to a feature a user knows", () => {
  assert.equal(featureOf({ name: "overseer", kind: "agent-turn" }), "overseer");
  assert.equal(featureOf({ name: "about", kind: "job" }), "summaries");
  assert.equal(featureOf({ name: "rank-reasons", kind: "job" }), "priority");
  assert.equal(featureOf({ name: "compass-extract", kind: "job" }), "compass");
  assert.equal(featureOf({ name: "ask-items", kind: "job" }), "brief");
  assert.equal(featureOf({ name: "auto-send", kind: "agent-turn" }), "autosend");
  assert.equal(featureOf({ name: "stop-hook", kind: "agent-turn" }), "reminders");
  assert.equal(featureOf({ name: "rename", kind: "job" }), "names");
});

test("usage: held calls spend nothing and get one quiet line each; unreported tokens are never 0", () => {
  const s = stats([
    row({ name: "about" }),
    row({ name: "about", ok: false, reason: "ceiling", inputTokens: null, outputTokens: null }),
    row({ name: "auto-send", kind: "agent-turn", ok: false, reason: "paced", inputTokens: null, outputTokens: null }),
    row({ name: "rename", trigger: "developer", inputTokens: null, outputTokens: null, costUsd: null }),
  ]);
  assert.equal(s.calls, 2);
  assert.equal(s.tokens, 1100);
  assert.deepEqual(s.held, { ceiling: 1, usage: 0, paced: 1 });
  assert.equal(heldLines(s).length, 2);
  assert.match(heldLines(s)[0]!, /at most 6 start an hour/);
  const names = s.features.find(f => f.feature === "names")!;
  assert.equal(lineTokens(names), "—");
  assert.equal(unknownWords(names), "tokens not reported by the provider");
});

test("usage: a heavy Assistant on Opus offers Sonnet, keeping every other saved field, and undoes to what was saved", () => {
  const saved = { overseer: { provider: "claude", model: "opus", thinking: "high" } };
  const s = stats([row({ name: "overseer", kind: "agent-turn", model: "claude-opus-9", inputTokens: 300_000, outputTokens: 2000, costUsd: 3 }), row({ name: "about" })], { ctx: ctx({ saved }) });
  const line = s.features[0]!;
  assert.equal(line.feature, "overseer");
  assert.ok(line.heavy);
  const a = line.tip?.action;
  assert.ok(a && a.kind === "role");
  assert.deepEqual(a.entry, { provider: "claude", model: "sonnet", thinking: "high" });
  assert.deepEqual(a.undo, saved.overseer);
  assert.equal(a.label, "Use Sonnet");
});

test("usage: AI priority's tip doubles its cadence without dropping its model; a default role undoes to the default", () => {
  const rows = Array.from({ length: 4 }, () => row({ name: "rank", inputTokens: 80_000 }));
  const s = stats(rows, { ctx: ctx({ saved: { ranker: { provider: "claude", model: "sonnet" } } }) });
  const a = s.features[0]!.tip?.action;
  assert.ok(a && a.kind === "role");
  assert.deepEqual(a.entry, { provider: "claude", model: "sonnet", cadenceMinutes: 120 });
  assert.equal(a.label, "Every 2 hours");
  const fresh = stats(rows).features[0]!.tip?.action;
  assert.ok(fresh && fresh.kind === "role");
  assert.equal(fresh.undo, null);
});

test("usage: Auto-send's tip turns it off in exactly the workspaces that have it on; off everywhere offers Turn back on in exactly those", () => {
  const repairs = [row({ name: "auto-send", kind: "agent-turn", workspaceId: "ws-a", model: "claude-opus-9", inputTokens: 400_000 }), row({ name: "auto-send", kind: "agent-turn", workspaceId: "ws-b", inputTokens: 100_000 })];
  const line = stats(repairs).features[0]!;
  assert.equal(line.feature, "autosend");
  assert.deepEqual(line.workspaces.map(w => w.title), ["Orchard sync", "Lantern export"]);
  const a = line.tip?.action;
  assert.ok(a && a.kind === "autosend" && a.on === false);
  assert.deepEqual(a.workspaceIds, ["ws-a", "ws-b"]);
  assert.equal(a.label, "Turn off in all 2 workspaces");
  const off = ctx({ workspaces: { "ws-a": { title: "Orchard sync", enable_auto_sends: false }, "ws-b": { title: "Lantern export", enable_auto_sends: false } } });
  const tip = stats(repairs, { ctx: off }).features[0]!.tip;
  // The off state on any load (not only right after the click): the same action reversed, for the same workspaces.
  const back = tip?.action;
  assert.ok(back && back.kind === "autosend" && back.on === true);
  assert.deepEqual(back.workspaceIds, ["ws-a", "ws-b"]);
  assert.equal(back.label, "Turn back on in 2");
  assert.equal(back.done, "Auto-send is on in 2 workspaces");
  assert.match(tip!.text, /off in every workspace that sent repairs/);
});

test("usage: a feature switched off keeps its history and gets no tip", () => {
  const s = stats([row({ name: "about", inputTokens: 500_000 })], { ctx: ctx({ on: { summaries: false } }) });
  const line = s.features[0]!;
  assert.deepEqual(line.switch, { kind: "feature", id: "summaries", on: false });
  assert.ok(line.offSince);
  assert.equal(line.tip, null);
});

test("usage: nothing used yet lists what will use tokens, Auto-send first, and leaves out what's off", () => {
  const s = stats([], { ctx: ctx({ on: { overseer: false, ranker: true, summaries: true, compass: true } }) });
  assert.equal(headline(s).big, "Nothing yet");
  assert.deepEqual(s.idle.map(i => i.feature), ["autosend", "priority", "summaries", "compass"]);
  assert.match(s.idle[0]!.when, /2 workspaces with Auto-send on/);
});

test("usage: the share of the 5-hour limit is weighted by API price, and absent without the machine's cost", () => {
  const rows = [row({ name: "overseer", kind: "agent-turn", costUsd: 2 }), row({ name: "about", costUsd: null }), row({ name: "about", at: at(6 * 60), costUsd: 5 })];
  const w = { account: "Claude", pct: 60, resetsAt: RESET };
  assert.equal(limitShare(rows, NOW, w, null), null);
  const l = limitShare(rows, NOW, w, 8)!;
  assert.equal(l.ourPct, 15); // $2 of $8 is a quarter of the 60%
  assert.equal(l.uncosted, 1);
  const s = stats(rows, { window: w, machineWindowCostUsd: 8 });
  // One call has no price, so the share is a floor (invariant 391).
  assert.equal(headline(s).big, "At least 15% of your 5-hour limit");
  assert.equal(headline(stats(rows.map(r => ({ ...r, costUsd: r.costUsd ?? 0.01 })), { window: w, machineWindowCostUsd: 8 })).big.startsWith("About "), true);
  assert.equal(headline(s).tone, "warning");
  assert.equal(headline(stats(rows, { window: w })).big, "2k tokens");
});

test("usage: Home's meter line says Follow-up's part, or its tokens, and nothing before it used a model", () => {
  const rows = [row({ name: "overseer", kind: "agent-turn", costUsd: 1, inputTokens: 1_200_000, outputTokens: 0 })];
  const w = { account: "Claude", pct: 62, resetsAt: RESET };
  assert.deepEqual(ownWindowWords(ownWindow(rows, NOW, w, 2)), { text: "Follow-up: about 31 of the 62%", warning: true });
  assert.deepEqual(ownWindowWords(ownWindow(rows, NOW, w, 100)), { text: "Follow-up: under 1 of the 62%", warning: false });
  assert.deepEqual(ownWindowWords(ownWindow(rows, NOW, w, null)), { text: "Follow-up 1.2M tokens in 5h", warning: false });
  assert.equal(ownWindowWords(ownWindow([], NOW, w, 2)), null);
  assert.equal(ownWindowWords(undefined), null);
});

test("usage: the home feed's key moves when Follow-up's own part does, so the meter line follows it", () => {
  const base: Usage = { available: true, source: "file", accounts: [] };
  const a = usageKey({ ...base, own: { tokens: 10_000, calls: 2, ourPct: 3, windowPct: 40 } });
  const b = usageKey({ ...base, own: { tokens: 10_000, calls: 3, ourPct: 3, windowPct: 40 } });
  assert.notEqual(a, b);
  assert.equal(usageKey(base), usageKey({ ...base }));
});

test("usage: agents read the same model with usage_stats, and act with the settings' own tools", () => {
  const tool = RPC_TOOLS.find(t => t.name === "usage_stats");
  assert.equal(tool?.rpc, "follow.usage-stats");
  assert.equal(tool?.kind, "read");
  const entry = PARITY["follow.usage-stats"];
  assert.ok(entry && "tools" in entry && entry.tools[0] === "usage_stats");
});

test("usage: Smart Session's window total counts only from a watch that covers the whole window, and Follow-up's own jobs are added to it", () => {
  const w = { account: "Claude", pct: 40, resetsAt: RESET }; // the window started 09:00
  const file = (since: string, costUsd = 6) => JSON.stringify({ v: 1, costUsd, since });
  assert.equal(machineCostOf(file("2031-04-15T08:30:00Z"), w), 6);
  assert.equal(machineCostOf(file("2031-04-15T10:30:00Z"), w), null);
  assert.equal(machineCostOf(file("2031-04-15T08:30:00Z", 0), w), null);
  assert.equal(machineCostOf("{torn", w), null);
  assert.equal(machineCostOf(file("2031-04-15T08:30:00Z"), null), null);
  // A $2 Assistant turn is already in Smart Session's $6; a $2 job (its own CLI process) is not, so the machine is $8.
  const l = limitShare([row({ name: "overseer", kind: "agent-turn", costUsd: 2 }), row({ name: "about", costUsd: 2 })], NOW, w, 6)!;
  assert.equal(l.machineCostUsd, 8);
  assert.equal(l.ourPct, 20);
});
