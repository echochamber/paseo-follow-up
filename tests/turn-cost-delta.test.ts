// Invariant 391 `a-turn-costs-its-own-delta`. 2026-12-10, live QA of 2.8.0-beta.0: the usage page priced Follow-up's
// agent turns about a thousand times too high. Paseo's agent snapshot carries `lastUsage.totalCostUsd`, a running total
// for the agent's query (Paseo's Claude meter: "a turn's cost is the change since the last result"), and each agent-turn
// row recorded that running total as the turn's cost. A turn now costs the change across it; a change Follow-up can't
// know (no total at the start, a smaller one at the end after a resume or compaction, none at all) is uncosted, never $0,
// and rows written before this carry no cost. Every number here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { turnRow, type TurnCause } from "../server/turn-usage";
import { parseUsageLine } from "../shared/usage-record";
import { headline, limitShare, priceWords, usageStats, type TipContext, type UsageRecord } from "../shared/usage-stats";

const NOW = Date.parse("2031-04-15T12:00:00Z");
const cause: TurnCause = { name: "auto-send", trigger: "background", workspaceId: "ws-a", startedAt: NOW - 60_000 };
const agent = (total: number | undefined) => ({ provider: "claude", model: "claude-opus-9", lastUsage: { inputTokens: 1200, outputTokens: 300, ...(total === undefined ? {} : { totalCostUsd: total }) } });
const done = { kind: "completed" };

test("a turn costs the change in the agent's running total across it", () => {
  const r = turnRow(cause, agent(41.75), done, NOW, 41.5);
  assert.ok(Math.abs(r.costUsd! - 0.25) < 1e-9);
  assert.equal(r.costFrom, "delta");
});

test("a change it can't know is uncosted, never $0", () => {
  assert.equal(turnRow(cause, agent(41.75), done, NOW, null).costUsd, null, "no total at the turn's start");
  assert.equal(turnRow(cause, agent(3.2), done, NOW, 41.5).costUsd, null, "a smaller total: a resumed query restarted it");
  assert.equal(turnRow(cause, agent(41.5), done, NOW, 41.5).costUsd, null, "no change: a crashed run keeps the last total");
  assert.equal(turnRow(cause, agent(undefined), done, NOW, 41.5).costUsd, null, "no total at the end");
});

test("an agent-turn row written before the delta carries no cost; a job's cost stands", () => {
  const line = (o: object) => JSON.stringify({ v: 1, at: "2031-04-15T11:30:00Z", trigger: "background", provider: "claude", model: "m", workspaceId: null, ok: true, reason: null,
    inputTokens: 1000, cachedInputTokens: 0, outputTokens: 100, durationMs: 900, ...o });
  assert.equal(parseUsageLine(line({ kind: "agent-turn", name: "auto-send", costUsd: 212.4 }))!.costUsd, null);
  assert.equal(parseUsageLine(line({ kind: "agent-turn", name: "auto-send", costUsd: 0.31, costFrom: "delta" }))!.costUsd, 0.31);
  assert.equal(parseUsageLine(line({ kind: "job", name: "about", costUsd: 0.02 }))!.costUsd, 0.02);
});

const ctx: TipContext = { overseerModel: null, rankerCadence: 60, summariesCap: 60, saved: {}, compassCadence: "2h",
  on: { overseer: true, ranker: true, summaries: true, compass: true, dispatch: true }, enable_auto_sends_default: true, workspaces: {} };
const RESET = "2031-04-15T14:00:00Z";
const row = (o: Partial<UsageRecord> & Pick<UsageRecord, "name">): UsageRecord => ({ v: 1, at: "2031-04-15T11:30:00Z", kind: "job", trigger: "background", provider: "claude",
  model: "claude-haiku-9", workspaceId: null, ok: true, reason: null, inputTokens: 1000, cachedInputTokens: 0, outputTokens: 100, costUsd: 0.5, durationMs: 900, ...o });

test("an uncosted call never reads as $0: totals cover priced calls and say how many they leave out", () => {
  const rows = [row({ name: "about" }), row({ name: "auto-send", kind: "agent-turn", costUsd: null }), row({ name: "auto-send", kind: "agent-turn", costUsd: null })];
  const s = usageStats(rows, { period: "today", now: NOW, ctx, window: null, machineWindowCostUsd: null, autoTurnsPerHour: 6 });
  assert.equal(s.uncosted, 2);
  assert.match(headline(s).line, /\$0\.50 at API prices for 1 of 3 calls/);
  // All unpriced: no dollars at all, never "$0".
  const none = usageStats(rows.slice(1), { period: "today", now: NOW, ctx, window: null, machineWindowCostUsd: null, autoTurnsPerHour: 6 });
  assert.equal(none.costUsd, null);
  assert.doesNotMatch(headline(none).line, /\$/);
  // The 5-hour share leaves unpriced calls out, so it is a floor, and says so.
  const w = { account: "Claude", pct: 60, resetsAt: RESET };
  assert.equal(limitShare(rows, NOW, w, 2)!.uncosted, 2);
  const ws = usageStats(rows, { period: "window", now: NOW, ctx, window: w, machineWindowCostUsd: 2, autoTurnsPerHour: 6 });
  assert.match(headline(ws).big, /^At least /);
  // A feature's hover says what its sum covers too.
  const auto = s.features.find(f => f.feature === "autosend")!;
  assert.equal(auto.costUsd, null);
  assert.equal(priceWords(0.5, 3, 2), "$0.50 at API prices for 1 of 3 calls");
  assert.equal(priceWords(null, 3, 3), null);
});

test("the turn's start total is read only for a turn Follow-up started, and handed to its row", () => {
  const s = readFileSync(new URL("../index.server.ts", import.meta.url), "utf8");
  const start = s.slice(s.indexOf("const turnStarts = new Map"), s.indexOf("server.on(\"agent.permission_requested\", async event => gateway"));
  assert.match(start, /turnCostAtStart\.set\(/, "the start total is kept per agent");
  assert.match(start, /if \(!turnCause\(await store\.snapshot\(\), event\.agent\.id, \{ overseerAgentId, startedAt: now, now \}\)\) return;/, "only for a turn Follow-up started");
  assert.match(start, /const costBefore = turnCostAtStart\.get\(event\.agent\.id\)/, "the turn's end takes it");
  assert.match(start, /turnRow\(cause, [^;]*costBefore\)\)/, "the row gets it");
});
