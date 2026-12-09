// Invariant 311 (the-brief-counts-and-lists-what-needs-you-lists). 2026-12-07, renders of an agent's approval request: Home's
// Needs you listed one Home-level row and the strip read "1 Needs you", while the brief pane beside it said "Nothing
// needs you." briefPane built its headline from workspace rows only, so another plugin's ask, an approval request or
// an issue nobody's on (rows with no workspace, which head the group) never reached it. The headline now starts where
// Needs you starts and counts the same rows.
// All data here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { buildHome, briefPane, homeCounts, raisedLeads, type Workstream } from "../shared/home";

const NOW = Date.parse("2026-11-12T10:00:00.000Z");
const empty = () => buildHome({ now: NOW, rows: [], tracked: [], paseo: [] });

test("one Home-level row in Needs you: the headline starts with it, never 'Nothing needs you'", async () => {
  const home = await import("../shared/home") as Record<string, unknown>;
  const leads = typeof home.raisedLeads === "function"
    ? (home.raisedLeads as (a: unknown[], n: unknown[]) => unknown[])([{ title: "Disk at 97%", severity: "critical" }], [])
    : [{ title: "Disk at 97%", urgent: true }];
  const model = buildHome({ now: NOW, rows: [], tracked: [], paseo: [], raised: 1 });
  const pane = briefPane({ model, rows: [], tracked: [], now: NOW, counts: homeCounts(model), raised: leads } as never);
  assert.equal(pane.headline, "Start with Disk at 97%. It's urgent.");
});

test("a question-shaped title reads as a move, and the rest are counted", () => {
  const model = buildHome({ now: NOW, rows: [], tracked: [], paseo: [], raised: 2 });
  const pane = briefPane({ model, rows: [], tracked: [], now: NOW, counts: homeCounts(model),
    raised: [{ title: "Install and start Send to Paseo?", urgent: false }, { title: "ACME-77 Pick a cache size", urgent: false }] } as never);
  assert.equal(pane.headline, "Start with Install and start Send to Paseo. It needs you. 1 other thing after that.");
  assert.equal(pane.first, null, "no workspace row to offer as the first move");
});

test("Needs you counts a row the pane wasn't handed: the headline still never says nothing needs you", () => {
  const model = buildHome({ now: NOW, rows: [], tracked: [], paseo: [], raised: 1 });
  const pane = briefPane({ model, rows: [], tracked: [], now: NOW, counts: homeCounts(model) });
  assert.equal(homeCounts(model).needs, 1);
  assert.doesNotMatch(pane.headline, /^Nothing needs you/);
  assert.equal(pane.headline, "1 thing needs you.");
});

test("with nothing listed, the headline is unchanged", () => {
  assert.equal(briefPane({ model: empty(), rows: [], tracked: [], now: NOW, raised: [] } as never).headline, "Nothing needs you.");
});

test("an approval request as AgentApprovals files it heads the brief's headline", async () => {
  const { AgentApprovals } = await import("../server/approvals");
  const approvals = new AgentApprovals({ run: async () => undefined });
  approvals.request({ tool: "install_update", rpc: "follow.install-update", agentId: "agent-acme-1", agentTitle: "Release helper", input: { version: "9.9.9" },
    what: "Install Follow-up 9.9.9", from: "paseo-follow-up from npm" });
  const rows = approvals.rows();
  const model = buildHome({ now: NOW, rows: [], tracked: [], paseo: [], raised: rows.length });
  const pane = briefPane({ model, rows: [], tracked: [], now: NOW, raised: raisedLeads(rows, []) });
  assert.equal(pane.headline, "Start with Install Follow-up 9.9.9. It needs you.");
});
