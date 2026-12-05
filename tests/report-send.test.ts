import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reportSubject, reportWorkspaceTitle } from "../shared/report-send";
import { ReportWorkspaces, reportPlace, type ReportWorkspaceDeps } from "../server/report-send";
import { AgentActions, AGENT_TOOLS, PLANNED_TOOLS, type AgentActionDeps } from "../server/agent-actions";
import { PARITY } from "../server/agent-parity";
import { actionTools } from "../server/mcp.mjs";
import type { DirectoryRows } from "../server/directory";
import type { State } from "../shared/model";
import { rm, trackPersistence } from "./support/store-temp-dir";

/**
 * Report an issue, simpler (2026-12-05, the developer: the sheet was too complex; nobody needs to pick an agent for a
 * report). Send always opens a workspace of its own for the report, in the project of the workspace the sheet was
 * opened from, with one agent that does the work; that workspace is the report's subject (structure only, invariant
 * 154), never its recipient. The agent asks through Follow-up's question card, files only after a yes, and when it
 * files, cancels or fails the workspace is archived once its turn ends, with the outcome kept for the developer.
 */
const rows = (): DirectoryRows => ({
  projects: [{ projectId: "p1", projectDisplayName: "example/app", projectCustomName: null, projectRootPath: "/home/user/app" }],
  workspaces: [{ id: "ws-1", name: "Billing retries", projectId: "p1" }, { id: "ws-2", name: "Loose folder", projectId: null }],
  agents: [],
} as never);

async function world(over: Partial<ReportWorkspaceDeps> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "report-ws-"));
  const log: string[] = [];
  const archived: string[] = [];
  let n = 0;
  const deps: ReportWorkspaceDeps = {
    path: join(dir, "reports.json"),
    rows: async () => rows(), multiplicity: async () => true, provider: async () => ({ provider: "claude" }),
    track: async id => { log.push(`track ${id}`); },
    paseo: async () => ({
      workspaces: {
        create: async (o: { title?: string; source: unknown }) => { const id = `ws-new-${++n}`; log.push(`workspace ${o.title} ${JSON.stringify(o.source)}`); return { id, agents: { create: async (a: { title?: string; prompt?: string }) => { log.push(`agent ${a.title}: ${a.prompt?.split("\n")[0]}`); return { id: `agent-${n}` }; } } }; },
        archive: async (id: string) => { archived.push(id); return {}; },
      },
    }) as never,
    now: () => Date.parse("2026-12-05T10:00:00Z"),
    ...over,
  };
  return { w: trackPersistence(dir, new ReportWorkspaces(deps)), dir, log, archived, deps, close: () => rm(dir, { recursive: true, force: true }) };
}

test("the subject is the workspace the sheet was opened from (a bug only, until removed), never the recipient", () => {
  assert.equal(reportSubject({ workspaceId: "ws-1" }, "bug", false), "ws-1");
  assert.equal(reportSubject({ about: "ws-2", workspaceId: "ws-1" }, "bug", false), "ws-2", "the row menu names it");
  assert.equal(reportSubject({ workspaceId: "ws-1" }, "feature", false), null);
  assert.equal(reportSubject({ workspaceId: "ws-1" }, "bug", true), null);
  assert.equal(reportSubject({}, "bug", false), null);
});

test("the report's place: the project of the workspace it was opened from; none without a project or the host feature", () => {
  assert.deepEqual(reportPlace(rows(), "ws-1", true), { projectId: "p1", title: "example/app" });
  assert.equal(reportPlace(rows(), "ws-2", true), null);
  assert.equal(reportPlace(rows(), "ws-1", false), null, "several directory workspaces on one root need features.workspaceMultiplicity");
});

test("the workspace title is the kind and the report's first words, at most 60 characters, cut at a word", () => {
  assert.equal(reportWorkspaceTitle("bug", "Send to list won't scroll on my phone. It stops at six."), "Bug: Send to list won't scroll on my phone");
  assert.equal(reportWorkspaceTitle("feedback", "", "Error: boom"), "Feedback: Error: boom");
  assert.equal(reportWorkspaceTitle("feature", ""), "Idea report");
  const long = reportWorkspaceTitle("bug", "word ".repeat(40));
  assert.ok(long.length <= 60 && long.endsWith("…"));
});

test("Send opens a workspace for the report, starts its agent with the prompt, tracks it and records it", async () => {
  const { w, log, close } = await world();
  try {
    const out = await w.start({ kind: "bug", text: "Send stays queued after a reload.", fromWorkspaceId: "ws-1", subjectId: "ws-1" });
    assert.deepEqual({ ...out, reportId: typeof out.reportId }, { agentId: "agent-1", workspaceId: "ws-new-1", title: "Bug: Send stays queued after a reload", reportId: "string" });
    assert.deepEqual(log, [
      `workspace Bug: Send stays queued after a reload {"kind":"directory","path":"/home/user/app","projectId":"p1"}`,
      "agent Report a Follow-up bug: Report a bug about Follow-up for me: Send stays queued after a reload.",
      "track ws-new-1",
    ]);
    assert.deepEqual(await w.sessionOf("agent-1"), { askTool: "follow_ask_question" }, "its agent is in a report session");
    assert.equal(await w.sessionOf("agent-9"), null);
  } finally { await close(); }
});

test("the prompt says the developer isn't in the chat and names the subject by id, never its title", async () => {
  let prompt = "";
  const { w, close } = await world({ paseo: async () => ({ workspaces: { create: async () => ({ id: "ws-new", agents: { create: async (a: { prompt: string }) => { prompt = a.prompt; return { id: "a" }; } } }), archive: async () => ({}) } }) as never });
  try {
    await w.start({ kind: "bug", text: "x", fromWorkspaceId: "ws-1", subjectId: "ws-1" });
    assert.match(prompt, /follow_ask_question/);
    assert.match(prompt, /workspace_id="ws-1"/);
    assert.ok(!prompt.includes("Billing retries"));
  } finally { await close(); }
});

test("Send refuses up front when there is no project or the host can't share a root, and leaves nothing behind", async () => {
  const a = await world();
  try { await assert.rejects(a.w.start({ kind: "bug", text: "x", fromWorkspaceId: "ws-2" }), /no project/i); assert.deepEqual(a.log, []); } finally { await a.close(); }
  const b = await world({ multiplicity: async () => false });
  try { await assert.rejects(b.w.start({ kind: "bug", text: "x", fromWorkspaceId: "ws-1" }), /can't start another workspace/); } finally { await b.close(); }
});

test("an agent that can't start, or a workspace Follow-up can't follow, is archived again: a retry never piles up workspaces", async () => {
  const a = await world({ paseo: async () => ({ workspaces: { create: async () => ({ id: "ws-new", agents: { create: async () => { throw new Error("Provider 'claude' is disabled"); } } }), archive: async (id: string) => { a.archived.push(id); return {}; } } }) as never });
  try { await assert.rejects(a.w.start({ kind: "bug", text: "x", fromWorkspaceId: "ws-1" }), /disabled/); assert.deepEqual(a.archived, ["ws-new"]); } finally { await a.close(); }
  const b = await world({ track: async () => { throw new Error("This workspace has no available main agent"); } });
  try { await assert.rejects(b.w.start({ kind: "bug", text: "x", fromWorkspaceId: "ws-1" }), /main agent/); assert.deepEqual(b.archived, ["ws-new-1"]); } finally { await b.close(); }
});

test("filed, cancelled or failed: the outcome is kept and the workspace is archived once the agent's turn ends, only once", async () => {
  const { w, archived, close } = await world();
  try {
    const one = await w.start({ kind: "bug", text: "one", fromWorkspaceId: "ws-1" });
    const two = await w.start({ kind: "feature", text: "two", fromWorkspaceId: "ws-1" });
    await w.end(one.agentId, { state: "filed", url: "https://github.com/tomgrin10/paseo-follow-up/issues/501", title: "One" });
    assert.deepEqual(archived, [], "not mid-turn: the agent still has to read the reply");
    await w.turnEnded(two.agentId);
    assert.deepEqual(archived, [], "an open report's turn end archives nothing");
    await w.turnEnded(one.agentId); await w.turnEnded(one.agentId);
    assert.deepEqual(archived, [one.workspaceId], "once");
    assert.equal(await w.sessionOf(one.agentId), null, "an ended report is no session any more");
    await w.end(two.agentId, { state: "cancelled" });
    const outcomes = await w.outcomes();
    assert.deepEqual(outcomes.map(o => [o.state, o.url ?? null]), [["filed", "https://github.com/tomgrin10/paseo-follow-up/issues/501"], ["cancelled", null]]);
    await w.seen([outcomes[0].id]);
    assert.deepEqual((await w.outcomes()).map(o => o.state), ["cancelled"], "a shown outcome isn't shown again");
  } finally { await close(); }
});

test("a worker that stopped between the end and the turn end archives what's left at start, and only that", async () => {
  const a = await world();
  try {
    const one = await a.w.start({ kind: "bug", text: "one", fromWorkspaceId: "ws-1" });
    await a.w.start({ kind: "bug", text: "two", fromWorkspaceId: "ws-1" });
    await a.w.end(one.agentId, { state: "failed", reason: "GitHub refused it." });
    const again = trackPersistence(a.dir, new ReportWorkspaces(a.deps));
    await again.sweep();
    assert.deepEqual(a.archived, [one.workspaceId]);
  } finally { await a.close(); }
});

test("agent parity: report_send opens a report workspace like the sheet's Send, planned", async () => {
  assert.ok((AGENT_TOOLS as readonly string[]).includes("report_send"));
  assert.ok(PLANNED_TOOLS.includes("report_send" as never));
  const tuple = (actionTools as unknown as [string, string, string, Record<string, unknown>][]).find(t => t[0] === "report_send")!;
  assert.deepEqual(Object.keys(tuple[3]).filter(k => !["confirm", "planId"].includes(k)).sort(), ["error", "fromWorkspaceId", "kind", "text", "workspaceId"]);
  const entry = PARITY["follow.report-issue-send"];
  assert.ok("tools" in entry && entry.tools.includes("report_send"));
  const calls: { method: string; input: unknown }[] = [];
  const agent = new AgentActions({
    store: { snapshot: async () => ({ version: 1, workspaces: [] }) as unknown as State, mutate: async () => undefined },
    prActions: {} as AgentActionDeps["prActions"], engine: {} as AgentActionDeps["engine"],
    inbox: { list: async () => ({ enabled: true, rows: [] }), act: async () => ({ results: [] }), noteAction: async () => undefined },
    rpc: { validate: async (_m: string, input: unknown) => input, call: async (method: string, input: unknown) => { calls.push({ method, input }); return { method }; } },
  } as unknown as AgentActionDeps);
  const plan = await agent.run("overseer", "report_send", { kind: "bug", text: "Picker won't scroll", workspaceId: "ws-1" }) as { dryRun: boolean; planId: string };
  assert.equal(plan.dryRun, true);
  assert.deepEqual(calls.map(c => c.method), ["follow.report-issue-place"], "the dry run reads only where it would start");
  await agent.run("overseer", "report_send", { confirm: true, planId: plan.planId });
  assert.deepEqual(calls.at(-1), { method: "follow.report-issue-send", input: { kind: "bug", text: "Picker won't scroll", workspaceId: "ws-1" } });
  await assert.rejects(agent.run("overseer", "report_send", { kind: "bug" }), /text/);
});

test("a dismissed report question counts as Don't file it: cancelled once and archived from the server, after Undo's window", async () => {
  let t = Date.parse("2026-12-05T10:00:00Z");
  const { w, archived, close } = await world({ now: () => t });
  try {
    const one = await w.start({ kind: "bug", text: "one", fromWorkspaceId: "ws-1" });
    const at = (ms: number) => new Date(ms).toISOString();
    const ws = (closed: unknown) => [{ id: one.workspaceId, questions: [{ id: "Q1", askedBy: one.agentId, closed }] }] as never;
    const dismissed = { at: at(t), reason: "Dismissed", by: "developer", dismissed: true };
    await w.questionsChanged(ws(dismissed));
    assert.deepEqual(archived, [], "not inside Undo's window");
    t += 3_000;
    await w.questionsChanged(ws(undefined));
    t += 20_000;
    await w.questionsChanged(ws(undefined));
    assert.deepEqual(archived, [], "undone: the question is open again");
    await w.questionsChanged(ws({ ...dismissed, at: at(t - 20_000) }));
    assert.deepEqual(archived, [one.workspaceId], "the agent doesn't need to hear: the server archives it");
    assert.deepEqual((await w.outcomes()).map(o => o.state), ["cancelled"]);
    assert.equal(await w.sessionOf(one.agentId), null);
    await w.questionsChanged(ws({ ...dismissed, at: at(t - 20_000) }));
    await w.turnEnded(one.agentId);
    assert.deepEqual(archived, [one.workspaceId], "once");
    const answered = await w.start({ kind: "bug", text: "two", fromWorkspaceId: "ws-1" });
    await w.questionsChanged([{ id: answered.workspaceId, questions: [{ id: "Q1", askedBy: answered.agentId, closed: { at: at(t - 60_000), reason: "Answered" }, answer: { choice: "A" } }] }] as never);
    assert.deepEqual(archived, [one.workspaceId], "an answered question is no dismissal");
    await w.questionsChanged([{ id: answered.workspaceId, questions: [
      { id: "Q1", askedBy: answered.agentId, closed: { at: at(t - 90_000), reason: "Dismissed", dismissed: true } },
      { id: "Q2", askedBy: answered.agentId, closed: { at: at(t - 60_000), reason: "Answered" }, answer: { choice: "A" } },
    ] }] as never);
    assert.deepEqual(archived, [one.workspaceId], "an older dismissal the developer answered past doesn't cancel");
  } finally { await close(); }
});
