// Invariant 311 (the-brief-counts-and-lists-what-needs-you-lists). 2026-12-07, renders of an agent's approval request: Home's
// Needs you listed one Home-level row and the strip read "1 Needs you", while the brief pane beside it said "Nothing
// needs you.": its headline was built from workspace rows only. Since 2.8.0 the pane is gone (the Overseer panel,
// invariant 338), so this guards what production draws now: the one Needs-you count takes Home-level rows (another
// plugin's ask, an approval request, an issue nobody's on), the server's model for the daily message counts them the
// same way, and the panel never says "Nothing needs you". All data here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildHome, homeCounts, raisedLeads } from "../shared/home";

const NOW = Date.parse("2026-11-12T10:00:00.000Z");
const ALERTS = [
  { title: "Disk at 97%", severity: "critical" },
  { title: "Install and start Send to Paseo?", severity: "warning" },
];
const NOBODY = [{ title: "ACME-77 Pick a cache size" }];

test("Home-level rows lead in the order they head Needs you: other plugins' asks as given, then issues nobody's on", () => {
  assert.deepEqual(raisedLeads(ALERTS, NOBODY), [
    { title: "Disk at 97%", urgent: true }, { title: "Install and start Send to Paseo?", urgent: false }, { title: "ACME-77 Pick a cache size", urgent: false }]);
});

test("the one Needs-you count takes Home-level rows: with no workspace row it is never zero", () => {
  const model = buildHome({ now: NOW, rows: [], tracked: [], paseo: [], raised: raisedLeads(ALERTS, NOBODY).length });
  assert.equal(homeCounts(model).needs, 3);
  assert.equal(homeCounts(buildHome({ now: NOW, rows: [], tracked: [], paseo: [] })).needs, 0, "with nothing listed, nothing is counted");
});

test("an approval request as AgentApprovals files it is counted in Needs you", async () => {
  const { AgentApprovals } = await import("../server/approvals");
  const approvals = new AgentApprovals({ run: async () => undefined });
  approvals.request({ tool: "install_update", rpc: "follow.install-update", agentId: "agent-acme-1", agentTitle: "Release helper", input: { version: "9.9.9" },
    what: "Install Follow-up 9.9.9", from: "paseo-follow-up from npm" });
  const rows = approvals.rows();
  const model = buildHome({ now: NOW, rows: [], tracked: [], paseo: [], raised: raisedLeads(rows, []).length });
  assert.equal(homeCounts(model).needs, 1);
});

test("the daily message's model counts Home-level rows the way Home does (the worker hands buildHome the same leads)", async () => {
  const server = await readFile(new URL("../index.server.ts", import.meta.url), "utf8");
  assert.match(server, /const raised = raisedLeads\(countedAlerts\(home\), queue\?\.needs \?\? \[\]\);\s*\n\s*const model = buildHome\(\{[^\n]*raised: raised\.length/, "the message's model takes homeAlerts() and the queue's needs as Home does (the invite counted nowhere)");
  assert.match(server, /homeAlerts\(\)/, "Home's one list of Home-level rows, approval requests included");
});

test("the Assistant panel never says nothing needs you; its Catch up counts the deck Home's phone button counts", async () => {
  for (const f of ["overseer-panel.tsx", "daily-message.tsx"]) {
    const src = await readFile(new URL(`../client/${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /Nothing needs you/, `client/${f} says nothing needs you`);
  }
  const home = await readFile(new URL("../client/home.tsx", import.meta.url), "utf8");
  assert.match(home, /<OverseerPanel catchUp=\{deps\.openCatchUp && deckSize > 0 \? \{ count: deckSize,/, "the panel's Catch up is the deck");
  assert.match(home, /<CatchUpButton theme=\{theme\} compact count=\{deckSize\}/, "the same number as the phone's Catch up");
});
