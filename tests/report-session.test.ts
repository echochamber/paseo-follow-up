import test from "node:test";
import assert from "node:assert/strict";
import { Reporter, reportInputSchema, reportToolProperties, type ReportOutcome, type ReportPluginConfig } from "../server/report-issue";

/**
 * A report agent in a workspace of its own (2026-12-05, the developer: the Report sheet had too much choice; nobody
 * needs to pick an agent for a report). The developer isn't in that chat, so the report session asks through the
 * plugin's question card: the dry run hands the agent the exact question (the issue summarised, File it / Change /
 * Cancel), the confirm files only after that yes, and every way out (filed, cancelled, failed) tells the plugin once,
 * so it can show the link and close the workspace. A caller with no session works as before.
 */
const REPO = "tomgrin10/paseo-follow-up";
function github() {
  const posts: unknown[] = [];
  return { posts, request: async (method: string, path: string, body?: unknown) => {
    if (path === "user") return { status: 200, data: { login: "reporter" } };
    if (path.startsWith("search/issues")) return { status: 200, data: { items: [] } };
    if (path.startsWith(`repos/${REPO}/issues?`)) return { status: 200, data: [] };
    if (method === "POST" && path === `repos/${REPO}/issues`) { posts.push(body); return { status: 201, data: { number: 501, html_url: `https://github.com/${REPO}/issues/501` } }; }
    return { status: 404, data: {} };
  } };
}
function reporter(sessionAgents: string[]) {
  const ended: [string, ReportOutcome][] = [];
  const gh = github();
  const config: ReportPluginConfig = {
    name: "Follow-up", repo: REPO, toolName: "follow_report_issue", assetsFolder: "follow-up", github: gh as never,
    diagnostics: async () => ({ sections: [] }), now: () => Date.parse("2026-12-05T10:00:00Z"),
    session: { of: async caller => sessionAgents.includes(caller) ? { askTool: "follow_ask_question" } : null, end: async (caller, outcome) => { ended.push([caller, outcome]); } },
  };
  return { r: new Reporter(config), ended, gh };
}
const fields = { title: "Send stays queued after a reload", what_happened: "Send did nothing.", steps: ["Reload the plugin", "Press Send"], expected: "It sends.", actual: "It stays queued." };

test("in a report session the procedure asks through the question card, never by waiting in the chat", async () => {
  const { r } = reporter(["report-agent"]);
  const p = await r.run("report-agent", { kind: "bug", summary: "Send stays queued" }) as { procedure: string[]; session?: string };
  const text = p.procedure.join("\n");
  assert.match(text, /follow_ask_question/);
  assert.match(text, /isn't watching this chat/);
  assert.match(text, /end="cancelled"/);
  const plain = await reporter([]).r.run("other-agent", { kind: "bug", summary: "x" }) as { procedure: string[] };
  assert.doesNotMatch(plain.procedure.join("\n"), /follow_ask_question|end=/, "outside a session the procedure is unchanged");
});

test("the dry run hands the agent the exact question: the issue summarised, File it, Change, Cancel", async () => {
  const { r, gh } = reporter(["report-agent"]);
  const d = await r.run("report-agent", { kind: "bug", fields }) as { ask: { title: string; question: string; options: { letter: string; label: string }[]; recommend: string; background: string }; next: string };
  assert.equal(d.ask.title, "File this bug report?");
  assert.match(d.ask.question, /Send stays queued after a reload/);
  assert.deepEqual(d.ask.options.map(o => [o.letter, o.label]), [["A", "File it"], ["B", "Change it"], ["C", "Don't file it"]]);
  assert.equal(d.ask.recommend, "A");
  assert.match(d.ask.background, /### What happened/, "the body the issue will carry, for the developer to read first");
  assert.match(d.next, /follow_ask_question/);
  assert.equal(gh.posts.length, 0, "the dry run files nothing");
});

test("a filed report tells the plugin once, with the link; a confirm outside a session tells nothing", async () => {
  const { r, ended } = reporter(["report-agent"]);
  const d = await r.run("report-agent", { kind: "bug", fields }) as { planId: string };
  const out = await r.run("report-agent", { confirm: true, planId: d.planId }) as { url: string; next: string };
  assert.deepEqual(ended, [["report-agent", { state: "filed", url: out.url, title: fields.title }]]);
  assert.match(out.next, /archives this workspace/);
  const other = reporter([]);
  const d2 = await other.r.run("other-agent", { kind: "bug", fields }) as { planId: string };
  await other.r.run("other-agent", { confirm: true, planId: d2.planId });
  assert.deepEqual(other.ended, []);
});

test("cancel and failure end the session too, with the reason, and post nothing", async () => {
  const { r, ended, gh } = reporter(["report-agent"]);
  const c = await r.run("report-agent", { end: "cancelled" }) as { ended: string };
  assert.equal(c.ended, "cancelled");
  await r.run("report-agent", { end: "failed", reason: "GitHub refused the issue twice." });
  assert.deepEqual(ended, [["report-agent", { state: "cancelled" }], ["report-agent", { state: "failed", reason: "GitHub refused the issue twice." }]]);
  assert.equal(gh.posts.length, 0);
  await assert.rejects(reporter([]).r.run("other-agent", { end: "cancelled" }), /only for a report agent/i, "no session, nothing to end");
});

test("the tool's JSON schema lists end and reason like the zod input", () => {
  assert.ok("end" in reportToolProperties && "reason" in reportToolProperties);
  assert.ok(reportInputSchema.safeParse({ end: "cancelled" }).success);
  assert.ok(!reportInputSchema.safeParse({ end: "archived" }).success);
});
