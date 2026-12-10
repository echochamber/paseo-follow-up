import test from "node:test";
import assert from "node:assert/strict";
import { buildHome, briefPane, homeCounts, prLabelText, followUpLog, lastWorkdayEnd, nextNeeds, paneButtons, quietFolds, tailSteps, type PaseoWorkspaceLite } from "../shared/home";
import type { InboxRow, Reason } from "../shared/inbox";
import type { Batch, Workspace } from "../shared/model";
import { pr, snapshot, workspace } from "./fixtures";
import { readFileSync } from "node:fs";

const NOW = Date.parse("2026-11-09T09:50:00.000Z"); // a Monday
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const row = (agentId: string, patch: Partial<InboxRow> = {}): InboxRow => ({
  agentId, workspaceId: `w-${agentId}`, title: "Main", workspaceTitle: `Workspace ${agentId}`, multiRoot: false, status: "idle", delegatedFrom: null, resumesAt: null,
  lastActivityAt: at(5), needs: null, snooze: null, signedOffAt: null, undoable: false, seq: 1, muteTurn: false, enable_finish_flags: true, brief: null, ...patch,
});
const flagged = (agentId: string, reason: Reason, minutesAgo: number, patch: Partial<InboxRow> = {}) =>
  row(agentId, { needs: { reasons: [{ reason, at: at(minutesAgo), detail: `${reason} detail`, dedupeKey: reason }], since: at(minutesAgo) }, ...patch });
const batch = (patch: Partial<Batch> = {}): Batch => ({ id: "b1", tasks: [{ key: "checks:example/app#1", kind: "checks", target: "example/app#1", title: "Fix lint on example/app#1", fingerprint: "f" }], state: "sent", createdAt: at(30), sentAt: at(20), settledAt: null, messageId: "m1", attempts: 1, result: "", recipientAgentId: null, contextPath: null, activityAt: null, acknowledgmentError: null, recoveryHandoffs: [], ...patch });
const ws = (id: string, patch: Partial<Workspace> = {}) => workspace({ id, title: `Tracked ${id}`, mainAgentId: `agent-${id}`, updatedAt: at(60), ...patch });
const groupOf = (model: ReturnType<typeof buildHome>, key: string) => model.groups.find(g => g.items.some(i => i.key === key))?.id ?? null;
const paseo = (id: string, project = "atlas"): PaseoWorkspaceLite => ({ id, name: `Paseo ${id}`, project, activityAt: at(300) });

test("each workstream lands in the group of what it needs from the developer", () => {
  const model = buildHome({
    now: NOW,
    rows: [
      flagged("perm", "permission", 3),
      flagged("fin", "finished", 30),
      row("run", { status: "running" }),
      flagged("later", "finished", 10, { snooze: { until: at(-60), at: at(1) } }),
    ],
    tracked: [
      ws("sending", { batches: [batch()] }),
      ws("merge", { prs: [pr({ snapshot: snapshot({ reviewDecision: "APPROVED", graphiteMergeStatus: "READY_TO_MERGE" }) })] }),
      ws("waiting", { prs: [pr({ snapshot: snapshot({ reviewDecision: "REVIEW_REQUIRED" }) })] }),
      ws("done", { prs: [pr({ snapshot: snapshot({ state: "MERGED", mergedAt: at(600), observedAt: new Date(NOW).toISOString() }) })], completion: { summary: "Shipped", declaredAt: at(500) } }),
    ],
    paseo: [paseo("untracked")],
  });
  assert.equal(groupOf(model, "agent:perm"), "needs");
  assert.equal(groupOf(model, "agent:fin"), "updates", "a finished turn is news (invariant 281)");
  assert.equal(groupOf(model, "ws:merge"), "needs");
  assert.equal(groupOf(model, "agent:run"), "running");
  assert.equal(groupOf(model, "agent:later"), "later");
  assert.equal(groupOf(model, "ws:sending"), "sending");
  assert.equal(groupOf(model, "ws:waiting"), "waiting");
  assert.equal(groupOf(model, "ws:done"), "quiet");
  assert.equal(model.byKey.get("ws:done")!.readyToArchive, true);
  assert.equal(groupOf(model, "ws:untracked"), "quiet");
  // Groups appear in the design's order, and empty groups are left out rather than shown empty.
  assert.deepEqual(model.groups.map(g => g.id), ["needs", "updates", "sending", "running", "waiting", "later", "quiet"]);
  assert.equal(model.needs, 2, "Needs you counts asks only, never updates");
});

test("Needs you: blocking asks first, then decisions only the developer makes, then finished turns, oldest first in each", () => {
  const model = buildHome({
    now: NOW,
    rows: [
      flagged("fin-old", "finished", 300),
      flagged("perm-new", "permission", 2),
      flagged("err-old", "error", 90),
      flagged("decision", "finished", 5, { brief: { kind: "decision", source: "agent", state: "open", ask: "A or B?" } }),
    ],
    tracked: [ws("merge", { updatedAt: at(400), prs: [pr({ snapshot: snapshot({ reviewDecision: "APPROVED", graphiteMergeStatus: "READY_TO_MERGE" }) })] })],
    paseo: [],
  });
  const needs = model.groups.find(g => g.id === "needs")!.items.map(i => i.key);
  assert.deepEqual(needs, ["agent:err-old", "agent:decision", "agent:perm-new", "ws:merge"]);
  assert.deepEqual(model.groups[0].items.map(i => i.tier), [0, 0, 0, 1]);
  // The finished turn is an update, under Needs you and never counted in it (invariant 281).
  assert.deepEqual(model.groups[1].items.map(i => i.key), ["agent:fin-old"]);
  assert.equal(nextNeeds(model, "agent:err-old")!.key, "agent:decision");
});

test("a running main agent working on Follow-up's repairs shows under Sending, not Working", () => {
  const model = buildHome({ now: NOW, rows: [row("agent-x", { workspaceId: "x", status: "running" })], tracked: [ws("x", { batches: [batch()] })], paseo: [] });
  assert.equal(groupOf(model, "agent:agent-x"), "sending");
  assert.equal(model.groups.length, 1);
});

test("a workspace is never listed twice: its flagged agent row covers the workspace row", () => {
  const model = buildHome({ now: NOW, rows: [flagged("agent-y", "finished", 3, { workspaceId: "y" })], tracked: [ws("y")], paseo: [paseo("y")] });
  const keys = model.groups.flatMap(g => g.items.map(i => i.key));
  assert.deepEqual(keys, ["agent:agent-y"]);
  assert.equal(model.byKey.get("agent:agent-y")!.project, "atlas");
});

test("rows carry at most two badges and a PR chip with its checks", () => {
  const model = buildHome({ now: NOW, rows: [], paseo: [], tracked: [ws("m", { prs: [
    pr({ snapshot: snapshot({ reviewDecision: "APPROVED", graphiteMergeStatus: "READY_TO_MERGE", conflict: false }) }),
    pr({ key: "example/app#2", number: 2, parent: "example/app#1", snapshot: snapshot({ failedChecks: ["lint", "test"], conflict: true }) }),
  ] })] });
  const s = model.byKey.get("ws:m")!;
  assert.ok(s.badges.length <= 2);
  // a-row-chip-says-what-the-word-does-not: the row's word is Merge, so "Merge ready" isn't a chip too.
  assert.equal(s.word, "Merge");
  assert.deepEqual(s.badges.map(b => b.text), ["Conflict"]);
  // a-pr-summary-says-the-worst: #2 fails checks, so the chip names it and counts the one PR failing (it read "#1+1 ✓"
  // before).
  assert.equal(s.pr!.label, "#2+1");
  assert.equal(s.pr!.checks!.text, "✗ 1");
  assert.equal(s.pr!.checks!.spoken, "1 PR with failed checks");
});

test("an unchanged row keeps its signature, so the memoised list row doesn't redraw", () => {
  const input = { now: NOW, rows: [flagged("a", "finished", 3)], tracked: [], paseo: [] };
  const first = buildHome(input).byKey.get("agent:a")!.sig;
  assert.equal(buildHome({ ...input, now: NOW + 60_000 }).byKey.get("agent:a")!.sig, first);
  assert.notEqual(buildHome({ ...input, rows: [flagged("a", "permission", 3)] }).byKey.get("agent:a")!.sig, first);
});

test("Quiet folds by project and pages; ready-to-archive comes first in a project", () => {
  const model = buildHome({ now: NOW, rows: [], paseo: [paseo("q1"), paseo("q2", "hub"), paseo("done", "atlas")],
    tracked: [ws("done", { prs: [pr({ snapshot: snapshot({ state: "MERGED", mergedAt: at(600), observedAt: new Date(NOW).toISOString() }) })], completion: { summary: "Shipped", declaredAt: at(900) } })] });
  const folds = quietFolds(model.groups.find(g => g.id === "quiet")!.items);
  assert.deepEqual(folds.map(f => [f.project, f.items.length, f.archivable]), [["atlas", 2, 1], ["hub", 1, 0]]);
  assert.equal(folds[0].items[0].key, "ws:done");
});

test("news-is-not-an-ask (281) and one-update-per-workspace (282): updates group, newest per workspace, none beside an ask, feed order", () => {
  const model = buildHome({
    now: NOW,
    rows: [
      flagged("a1", "finished", 40, { workspaceId: "a" }), flagged("a2", "finished", 10, { workspaceId: "a" }),
      flagged("b1", "pr_closed", 20, { workspaceId: "b", needs: { reasons: [{ reason: "pr_merged", at: at(20), detail: "#12 merged", dedupeKey: "pr_merged" }], since: at(20) } }),
      flagged("c1", "finished", 5, { workspaceId: "c" }), flagged("c2", "permission", 50, { workspaceId: "c" }),
      flagged("d1", "finished", 30, { workspaceId: "d", brief: { kind: "done", source: "agent", state: "open", ask: "Nothing needed. Shipped the sitemap" } }),
    ],
    tracked: [], paseo: [],
  });
  const updates = model.groups.find(g => g.id === "updates")!.items;
  assert.deepEqual(updates.map(s => s.key), ["agent:b1", "agent:d1", "agent:a2"], "a merge and a declared Done and a merge read before a turn that ended; newest first; one per workspace");
  assert.ok(!updates.some(s => s.workspaceId === "c"), "a workspace that needs the developer shows its ask, not its news");
  const done = updates[1];
  assert.equal(done.word, "Done"); assert.equal(done.line, "Shipped the sitemap"); assert.equal(done.tone, "muted");
  assert.deepEqual(done.chips, { target: { kind: "agent", agentId: "d1" }, chips: [{ kind: "signoff" }] }, "one move: Read");
  assert.equal(model.needs, 1, "only the permission counts");
  const counts = homeCounts(model);
  assert.equal(counts.needs, 1); assert.equal(counts.updates, 3, "the Updates chip has its own number");
});

test("news-is-not-an-ask (281): a workspace with a live Needs-you item is never an update, on any surface", () => {
  // 2026-12-06 render: the main agent's turn finished while Defer held two items about the workspace; Home showed it
  // under Updates with "0 Needs you" while the workspace view said "2 need you" (invariant 262: the item is the
  // workspace's Needs-you item, counted everywhere).
  const alert = (key: string) => ({ source: "acme-queue", key, workspaceId: "q", agentId: null, title: "Queued message not sent", detail: null, severity: "warning" as const, action: null, since: at(20), expiresAt: at(-600), failed: null });
  const tracked = [ws("q", { alerts: [alert("msg:a"), alert("msg:b")] } as Partial<Workspace>), ws("r", { mainAgentId: "agent-r", alerts: [alert("msg:c")] } as Partial<Workspace>)];
  const rows = [flagged("agent-q", "finished", 10, { workspaceId: "q" }), flagged("helper-r", "finished", 10, { workspaceId: "r" })];
  const model = buildHome({ now: NOW, rows, tracked, paseo: [] });
  assert.equal(groupOf(model, "agent:agent-q"), "needs", "the main agent's finished turn stays with the workspace's items in Needs you");
  assert.ok(model.groups.find(g => g.id === "needs")!.items.some(s => s.workspaceId === "r"), "another agent's finish never hides the workspace's items");
  assert.ok(!model.groups.find(g => g.id === "updates")?.items.some(s => s.workspaceId === "q" || s.workspaceId === "r"), "no update beside an ask (282)");
  assert.equal(homeCounts(model).needs, 2, "Home counts both workspaces, as the view and the sidebar do");
  // Read signs off only the finished turn; with live items the row would stay put, so it isn't offered (isNewsOnly).
  assert.equal(model.byKey.get("agent:agent-q")!.chips, null, "no Read chip on a row its workspace's items keep in Needs you");
  assert.deepEqual(paneButtons({ permissions: 0, decisions: false, items: ["alert"], flagged: true, news: true, hasAgent: true }).buttons, ["later", "open_full", "reply"], "the preview drops Read and Read & next");
  assert.deepEqual(paneButtons({ permissions: 0, decisions: false, items: [], flagged: true, news: true, hasAgent: true }).buttons.slice(0, 2), ["sign_off", "sign_off_next"], "news alone keeps Read");
  assert.deepEqual(paneButtons({ permissions: 0, decisions: false, items: ["alert"], flagged: true, news: false, hasAgent: true }).buttons.slice(0, 2), ["sign_off", "sign_off_next"], "an ask flag keeps its sign-off");
});

test("the brief pane names the first move and what Follow-up did since the last workday", () => {
  const tracked = [ws("f", { batches: [batch({ state: "completed", sentAt: at(600), settledAt: at(500), result: "Lint fixed" })] })];
  const rows = [flagged("perm", "permission", 3, { workspaceTitle: "Vendor risk export" }), row("s", { signedOffAt: at(30) })];
  const model = buildHome({ now: NOW, rows, tracked, paseo: [] });
  const pane = briefPane({ model, rows, tracked, now: NOW });
  assert.match(pane.headline, /^Start with Vendor risk export\. It's waiting on a permission\./);
  assert.equal(pane.first!.key, "agent:perm");
  assert.equal(pane.away.count, 2); // sent, then finished
  assert.match(pane.cleared ?? "", /1 marked read/);
});

test("the log lists only Follow-up's own actions, not merges or questions", () => {
  const w = ws("l", { batches: [batch({ sentAt: at(60) })], prs: [pr({ snapshot: snapshot({ state: "MERGED", mergedAt: at(30) }) })] });
  const lines = followUpLog([w], NOW - 86_400_000);
  assert.deepEqual(lines.map(l => l.text), ["Sent 1 repair to the main agent"]);
});

test("last workday skips the weekend", () => {
  const monday = new Date(2026, 10, 9, 9, 50).getTime();
  const end = new Date(lastWorkdayEnd(monday));
  assert.equal(end.getDay(), 5);
  assert.equal(end.getHours(), 18);
});

test("the tail keeps messages and one-line tool calls, joins streamed text and drops plugin rows", () => {
  const steps = tailSteps([
    { type: "user_message", text: "Fix SCIM" },
    { type: "tool_call", name: "Bash", status: "completed", detail: { type: "shell", command: "rg memberOf\nmore" } },
    { type: "reasoning", text: "thinking" },
    { type: "assistant_message", text: "Found " }, { type: "assistant_message", text: "it." },
    { type: "plugin", text: "brief" },
  ]);
  assert.deepEqual(steps, [{ kind: "you", text: "Fix SCIM" }, { kind: "tool", text: "Bash · rg memberOf", failed: false }, { kind: "agent", text: "Found it." }]);
});

test("the detail pane fills exactly one primary: Allow, then a workspace item, then nothing for decisions, else Sign off", () => {
  const base = { permissions: 0, decisions: false, items: [] as never[], flagged: true, hasAgent: true };
  assert.equal(paneButtons({ ...base, permissions: 1, decisions: true }).primary, "allow");
  assert.equal(paneButtons({ ...base, items: ["send"] as never[] }).primary, "item");
  assert.equal(paneButtons({ ...base, decisions: true }).primary, null);
  assert.equal(paneButtons(base).primary, "sign_off");
  assert.equal(paneButtons({ ...base, flagged: false }).primary, null);
  assert.deepEqual(paneButtons({ ...base, permissions: 1 }).buttons, ["deny", "allow", "sign_off", "sign_off_next", "later", "open_full", "reply"]);
  assert.ok(!paneButtons({ ...base, hasAgent: false, flagged: false }).buttons.includes("reply"));
});

// Bug class: a name that changed in Paseo (Rename title with AI, or a rename in Paseo) must show on Home at once, not after
// the inbox's directory refreshes.
test("a Needs-you row is named by Paseo's live workspace list, not the inbox's older copy", () => {
  const model = buildHome({ now: NOW, rows: [row("agent-r", { workspaceId: "r", workspaceTitle: "Old name" })], tracked: [], paseo: [{ ...paseo("r"), name: "Retry soft declines with backoff" }] });
  assert.equal([...model.byKey.values()].find(s => s.agentId === "agent-r")?.title, "Retry soft declines with backoff");
});

test("a PR summary reads \"#2143 +5\" wherever a row draws it", () => {
  // 2026-12-04 sidebar render: the meta line read "#2143+5 checks not started"; the phone already spaced it.
  assert.equal(prLabelText("#2143+5"), "#2143 +5");
  assert.equal(prLabelText("#461"), "#461");
  const src = readFileSync(new URL("../client/home-list.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\{s\.pr\.label\}/, "every row draws the label through prLabelText");
  assert.doesNotMatch(src, /s\.pr\.label\.replace/, "one spacing rule, in shared/home.ts");
});

test("a-reason-never-predates-its-update: an update after the ranking drops the reason; one ranked after it keeps it", async () => {
  const rankedAt = at(30);
  const w = ws("m", { updatedAt: at(10), prs: [pr({ snapshot: snapshot({ state: "MERGED", mergedAt: at(5) }) })] });
  const r = flagged("m1", "pr_merged", 5, { workspaceId: "m", brief: { kind: "done", source: "agent", state: "open", ask: "Nothing needed. Merged", at: at(5) }, needs: { reasons: [{ reason: "pr_merged", at: at(5), detail: "#1 merged", dedupeKey: "pr_merged" }], since: at(5) } });
  const model = buildHome({
    now: NOW,
    rows: [r],
    tracked: [w],
    paseo: [paseo("m")],
    priorities: [{ workspaceId: "m", score: 80, reason: "Needs your OK to run checks", sources: [{ kind: "paseo", label: "Paseo" }], at: rankedAt }],
  });
  const merged = model.groups.find(g => g.id === "updates")?.items.find(s => s.workspaceId === "m");
  assert.ok(merged, "merged row is in Updates");
  assert.equal(merged!.priority, null, "settled update row suppresses stale AI priority reason");
  // Ranked after the merge: the reason was written about the update itself, so it stays.
  const later = buildHome({ now: NOW, rows: [r], tracked: [w], paseo: [paseo("m")],
    priorities: [{ workspaceId: "m", score: 80, reason: "Merged; tell the team", sources: [{ kind: "paseo", label: "Paseo" }], at: at(2) }] });
  assert.equal(later.groups.find(g => g.id === "updates")?.items.find(s => s.workspaceId === "m")?.priority?.reason, "Merged; tell the team");
});
