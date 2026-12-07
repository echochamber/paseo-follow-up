// Invariant 311 (the-brief-counts-and-lists-what-needs-you-lists). 2026-12-07, renders of an agent's approval request: Home's
// Needs you listed one Home-level row and the strip read "1 Needs you", while the brief pane beside it said "Nothing
// needs you." briefPane built its headline from workspace rows only, so another plugin's ask, an approval request or
// an issue nobody's on (rows with no workspace, which head the group) never reached it. The headline now starts where
// Needs you starts and counts the same rows. The same day the brief's "Needs you today" list (phones, daily_brief)
// was found leaving out other plugins' asks and approval requests: it now lists those rows too, in Needs you's order.
// All data here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { buildHome, briefPane, homeCounts, raisedLeads, type Workstream } from "../shared/home";
import { dailyBrief } from "../shared/daily-brief";
import { dailyBriefRpc } from "../shared/contracts";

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

// The rows Needs you lists, invented: another plugin's ask with a button, an agent's approval request, an issue nobody's
// on, then one workspace row.
const ALERTS = [
  { source: "disk-guard", key: "disk/root", title: "Disk at 97%", detail: "/ on dev-box", severity: "critical" as const, action: { label: "Clean up" } },
  { source: "follow-up", key: "approval/req-7", title: "Install and start Send to Paseo?", detail: "send-to-paseo from npm · asked by “Setup helper”", severity: "warning" as const, action: null },
];
const NOBODY = [{ key: "ACME-77", title: "Pick a cache size", url: null, due: null, raisedTo: 1, at: "2026-11-12T06:00:00.000Z",
  reasons: [{ from: "queue" as const, line: "Raised Low → Urgent", source: "Linear queue", note: null }] }];
const ROW = { key: "agent:a", agentId: "a", workspaceId: "w-a", title: "acme-billing", line: "Retry the webhook on 5xx?", word: "Question", pr: null, project: null } as unknown as Workstream;

test("the brief's Needs you today lists what Needs you lists: other plugins' asks and approval requests first", () => {
  const model = { ...buildHome({ now: NOW, rows: [], tracked: [], paseo: [], raised: 3 }), groups: [{ id: "needs", items: [ROW] }] } as never;
  const raised = raisedLeads(ALERTS, NOBODY);
  const pane = briefPane({ model, rows: [], tracked: [], now: NOW, raised });
  const b = dailyBrief({ model, pane, alerts: ALERTS, nobody: NOBODY, meetings: null, now: NOW, timeZone: "UTC" } as never);
  assert.deepEqual(b.today.map(i => i.id), ["alert:disk-guard/disk/root", "alert:follow-up/approval/req-7", "issue:ACME-77", "agent:a"],
    "Home's order: Home-level rows (as Home holds them), then Nobody's on it, then the workspace rows");
  assert.equal(b.today.length + b.more, raised.length + 1, "it lists exactly as many rows as the headline counts");
  assert.deepEqual(b.today.slice(0, 2).map(i => [i.why, i.where, i.tool]), [
    ["Urgent · / on dev-box", "Clean up", "alert_action"],
    ["send-to-paseo from npm · asked by “Setup helper”", "Needs you", "none"],
  ], "an approval request is only the developer's to act on");
  assert.deepEqual(b.today[1]!.open, { kind: "alert", id: "follow-up/approval/req-7" }, "a Home-level line opens Needs you, where its buttons are");
  const r = dailyBriefRpc.output.safeParse({ meetings: null, meetingsAt: null, timeZone: "UTC", brief: b });
  assert.ok(r.success, r.success ? "" : JSON.stringify(r.error.issues));
});

test("every caller hands the brief Home's Home-level rows: Home's pane and daily_brief", async () => {
  const { readFile } = await import("node:fs/promises");
  const home = await readFile(new URL("../client/home.tsx", import.meta.url), "utf8");
  const server = await readFile(new URL("../index.server.ts", import.meta.url), "utf8");
  assert.match(home, /dailyBrief\(\{[^}]*\balerts\b/, "Home's pane passes the alerts Needs you draws");
  assert.match(server, /dailyBrief\(\{[^\n]*\balerts: /, "daily_brief passes the same rows");
  const handler = server.slice(server.indexOf("handle(rpc.dailyBriefRpc"), server.indexOf("handle(rpc.contextListRpc"));
  assert.match(handler, /homeAlerts\(\)/, "daily_brief reads Home's one list of Home-level rows, approval requests included");
  assert.doesNotMatch(handler, /alerts\.homeRows\(\)/, "not a narrower source of its own");
});

test("an approval request as AgentApprovals files it heads the brief's list, and only the developer acts on it", async () => {
  const { AgentApprovals } = await import("../server/approvals");
  const approvals = new AgentApprovals({ run: async () => undefined });
  approvals.request({ tool: "install_update", rpc: "follow.install-update", agentId: "agent-acme-1", agentTitle: "Release helper", input: { version: "9.9.9" },
    what: "Install Follow-up 9.9.9", from: "paseo-follow-up from npm" });
  const rows = approvals.rows();
  const model = buildHome({ now: NOW, rows: [], tracked: [], paseo: [], raised: rows.length });
  const pane = briefPane({ model, rows: [], tracked: [], now: NOW, raised: raisedLeads(rows, []) });
  const b = dailyBrief({ model, pane, alerts: rows, nobody: [], meetings: null, now: NOW, timeZone: "UTC" });
  assert.equal(pane.headline, "Start with Install Follow-up 9.9.9. It needs you.");
  assert.deepEqual(b.today.map(i => [i.title, i.why, i.tool]), [["Install Follow-up 9.9.9?", "paseo-follow-up from npm · asked by “Release helper”", "none"]]);
});
