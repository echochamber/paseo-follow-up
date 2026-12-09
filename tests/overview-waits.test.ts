import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { overviewPrRows, overviewWaits, prWait, GROUP_MIN } from "../shared/overview-waits";
import { clock, pr, snapshot, workspace } from "./fixtures";
import type { Pr, Workspace } from "../shared/model";

// Invariant 295 (an-overview-row-says-what-it-waits-on): each Overview row says what the PR waits on and who moves it,
// from data Follow-up already has, never GitHub's raw state alone; rows waiting on the same party collapse; red only for
// what needs action and isn't handled. Fictional data shaped like the reported case.

const own = (n: number, patch: Partial<Pr["snapshot"] & object> = {}, extra: Partial<Pr> = {}): Pr =>
  pr({ key: `acme/shop#${n}`, repo: "acme/shop", number: n, stack: `s${n}`, snapshot: snapshot({ title: `Own change ${n}`, ...patch }), ...extra });
const upstream = (n: number, patch: Partial<Pr["snapshot"] & object> = {}): Pr =>
  pr({ key: `octo/engine#${n}`, repo: "octo/engine", number: n, stack: `u${n}`, snapshot: snapshot({ title: `Upstream fix ${n}`, maintainersMerge: true, ...patch }) });

const words = (p: Pr, w: Workspace) => prWait(p, w, clock).words;

test("295: an upstream PR whose checks never started waits for that repository's maintainers", () => {
  const p = upstream(4101, { checksPending: true, checksRunning: false });
  const w = workspace({ repo: "acme/shop", prs: [p] });
  assert.equal(words(p, w), "waiting for octo/engine's maintainers to start its checks");
  assert.equal(prWait(p, w, clock).tone, "pending");
  const q = upstream(4102, { reviewDecision: "" });
  assert.equal(words(q, workspace({ repo: "acme/shop", prs: [q] })), "waiting for octo/engine's maintainers to merge it");
});

test("295: a draft whose checks are running says so, not just 'draft'", () => {
  const p = own(310, { draft: true, checksPending: true, checksRunning: true });
  assert.equal(words(p, workspace({ repo: "acme/shop", prs: [p] })), "checks running");
  const d = own(311, { draft: true });
  assert.notEqual(words(d, workspace({ repo: "acme/shop", prs: [d] })), "draft");
  assert.match(words(d, workspace({ repo: "acme/shop", prs: [d] })), /^draft · /);
});

test("295: a failing PR parked by its task reads the task's timing and isn't red", () => {
  const p = own(512, { failedChecks: ["build"] }, { repo: "acme/shop" });
  const task = { id: "t-park", title: "Merge #512 once the toolchain freeze lifts", status: "pending" as const, afterPrs: [], evidence: "", enable_follow_up: false, revision: 1, recheckAt: new Date(clock + 9 * 86_400_000).toISOString() };
  const w = workspace({ repo: "acme/shop", prs: [p], obligations: [task as never] });
  const r = prWait(p, w, clock);
  assert.match(r.words, /^check failed · held by a task: re-check /);
  assert.notEqual(r.tone, "danger", "handled on purpose: never red");
});

test("295: a conflict whose task merges it last says what it waits for, not red", () => {
  const a = own(201), b = own(202);
  const p = own(209, { conflict: true });
  const task = { id: "t-last", title: "Rebase and merge #209 last", status: "pending" as const, afterPrs: [a.key, b.key], dependencyStage: "merged" as const, evidence: "", enable_follow_up: false, revision: 1 };
  const w = workspace({ repo: "acme/shop", prs: [a, b, p], obligations: [task as never] });
  const r = prWait(p, w, clock);
  assert.equal(r.words, "conflict · held by a task: after #201, #202 merge");
  assert.notEqual(r.tone, "danger");
});

test("295: a conflict nobody handles is the one red row", () => {
  const p = own(220, { conflict: true });
  const r = prWait(p, workspace({ repo: "acme/shop", prs: [p] }), clock);
  assert.equal(r.words, "conflict · needs a fix");
  assert.equal(r.tone, "danger");
});

test("295: a repair the agent already has says the agent is on it", () => {
  const p = own(230, { failedChecks: ["lint"] });
  const batch = { id: "b1", state: "sent", tasks: [{ key: "k", kind: "checks", target: p.key, title: "Fix lint" }] };
  const r = prWait(p, workspace({ repo: "acme/shop", prs: [p], batches: [batch as never] }), clock);
  assert.equal(r.words, "check failed · the agent is fixing it");
  assert.notEqual(r.tone, "danger");
});

test("295: rows waiting on the same party collapse to one row with a count, singles stay rows", () => {
  const ups = [4101, 4102, 4103, 4104, 4105, 4106, 4107, 4108, 4109].map(n => upstream(n, { checksPending: true, checksRunning: false }));
  const conflict = own(220, { conflict: true });
  const running = own(310, { draft: true, checksPending: true, checksRunning: true });
  const w = workspace({ repo: "acme/shop", prs: [...ups, conflict, running] });
  const rows = overviewWaits(w, clock);
  const group = rows.find(r => r.kind === "group");
  assert.ok(group && group.kind === "group");
  assert.equal(group.words, "9 PRs on octo/engine · waiting for its maintainers to start their checks");
  assert.equal(group.prs.length, 9);
  assert.equal(rows.filter(r => r.kind === "pr").length, 2);
  assert.equal(rows[0]!.kind === "pr" && rows[0]!.key, conflict.key, "what needs action comes first");
  assert.ok(GROUP_MIN >= 2);
  // Fewer than GROUP_MIN alike stay separate rows.
  const few = overviewWaits(workspace({ repo: "acme/shop", prs: ups.slice(0, GROUP_MIN - 1) }), clock);
  assert.ok(few.every(r => r.kind === "pr"));
});

test("295: merged and approved PRs wait on nothing here", () => {
  const m = own(1, { state: "MERGED" }), a = own(2, { reviewDecision: "APPROVED" });
  assert.deepEqual(overviewWaits(workspace({ repo: "acme/shop", prs: [m, a] }), clock), []);
});

test("295: one source: the Overview draws overviewWaits, never its own PR words", async () => {
  const view = await readFile(new URL("../client/view-r.tsx", import.meta.url), "utf8");
  // The Overview is the board (invariant 343): Board and its tiles, up to the Activity tile's colours.
  const ov = view.slice(view.indexOf("function Board("), view.indexOf("const ACTIVITY_INK"));
  assert.ok(ov.length > 1000, "the board's source is found");
  assert.match(ov, /overviewPrRows\(w, now, \{ hold \}\)/, "the tile reads overviewWaits through overviewPrRows (every open PR, invariant 343)");
  assert.doesNotMatch(ov, /prWord\(compactPrStatus/, "no second wording of a PR's wait");
  assert.match(ov, /numberOfLines=\{goalOpen \? undefined : 2\}/, "the goal: two lines, then Read all");
});

test("295: the head's PR count is whole or left out: never '0 of …', never cut", async () => {
  const { headline } = await import("../shared/attention");
  const open = workspace({ prs: [own(1), own(2)] });
  const count = headline(open, clock).find(p => p.landed !== undefined);
  assert.ok(count && count.landed === 0, "the count part says how many landed");
  const head = await readFile(new URL("../client/view-r-header.tsx", import.meta.url), "utf8");
  // The count is the view's one PR tally (invariant 343: "14 open, 3 merged"), never "0 of …"; with no room it is left out.
  assert.match(head, /p\.landed === undefined \? \[p\] : wide && width < HEAD_COUNT_MIN \? \[\] : \[\{ \.\.\.p, text: prTallyText\(tally\), landed: undefined \}\]/, "no room: no count; else the tally");
  assert.match(head, /\{status\(0\)\}/, "the wide status never shrinks into an ellipsis");
});

// A queued fix held by the resource governor (shared/sending.ts autoSendHold, the words Home's Sending group shows): every
// surface of the new view says a fix is queued and why it waits, from the same answer Home reads (sendingOf), never a
// string of its own. Fictional: a conflict on acme/shop, auto-sends on, the machine's CPU under load.
const CPU = { level: "constrained", at: new Date(clock).toISOString(), memoryPct: 40, memoryPressure: 0 } as never;
const heldCase = () => {
  const p = own(220, { conflict: true });
  const batch = { id: "b-held", state: "pending", createdAt: new Date(clock - 600_000).toISOString(), tasks: [{ key: "k", kind: "conflict", target: p.key, title: "Resolve conflicts", fingerprint: "f" }] };
  return { p, w: workspace({ repo: "acme/shop", prs: [p], batches: [batch as never], enable_auto_sends: true } as never) };
};

test("295: a fix the governor holds says it is queued and why, in Home's words", async () => {
  const { queuedFix } = await import("../shared/overview-waits");
  const { autoSendHold, HELD_REASON } = await import("../shared/sending");
  const { p, w } = heldCase();
  const hold = autoSendHold(CPU, clock);
  const fix = queuedFix(w, clock, hold);
  assert.ok(fix);
  assert.equal(fix.line, `1 repair queued · ${HELD_REASON}`);
  assert.equal(fix.hold, hold, "the machine-wide reason, said as Home says it");
  assert.equal(fix.canSendNow, true, "Send now still sends");
  const r = prWait(p, w, clock, { hold });
  assert.equal(r.words, `conflict · repair queued, ${HELD_REASON}`);
  assert.notEqual(r.tone, "danger", "a fix on its way isn't unhandled");
  // Not held: the send decision's own reason, and no hold line.
  const free = queuedFix(w, clock, null);
  assert.equal(free?.hold, null);
  assert.match(prWait(p, w, clock).words, /^conflict · repair queued, /);
  assert.doesNotMatch(prWait(p, w, clock).words, /auto-sends resume/);
});

test("295: the head, the PR rows and the overview draw the queued fix from one source", async () => {
  const src = async (f: string) => readFile(new URL(`../${f}`, import.meta.url), "utf8");
  const [view, head, hook] = await Promise.all([src("client/view-r.tsx"), src("client/view-r-header.tsx"), src("client/send-hold.ts")]);
  assert.match(hook, /autoSendHold\(/, "the hold's words come from shared/sending.ts");
  assert.match(hook, /sharedRead\("follow\.usage"/, "one shared read with Home's meters, never a second poll of its own");
  assert.match(head, /queuedFix\(w, now, hold\)/, "the head (tab, side panel, phone) reads the same answer");
  assert.match(head, /queued\.line/, "the head says the fix is queued and why");
  assert.match(view, /queuedFix\(w, now, hold\)/, "the overview and the PR rows read the same answer");
  assert.match(view, /overviewPrRows\(w, now, \{ hold \}\)/);
  assert.match(view, /fix\.hold/, "the machine-wide reason, once");
  assert.match(view, /SendFixNow/, "Send now where the server would take it");
});

test("295: red only when unhandled: the head, the index and the stack ladder use the Overview's handled test", async () => {
  const { fixHandled, shownTone } = await import("../shared/overview-waits");
  const { headline, stackBar } = await import("../shared/attention");
  const { sectionSummary, stackRows } = await import("../shared/view-r");
  const ctx = { rows: [], needs: [], cards: [], permissions: 0, brief: null };
  const base = own(6319, {}, { stack: "rates" });
  const p = own(6320, { conflict: true }, { stack: "rates" });
  const queued = { id: "b-q", state: "pending", createdAt: new Date(clock - 600_000).toISOString(), tasks: [{ key: "k", kind: "conflict", target: p.key, title: "Resolve conflicts", fingerprint: "f" }] };
  const parked = { id: "t-park", title: "Rebase #6320 after the freeze", status: "pending" as const, afterPrs: [], evidence: "", enable_follow_up: false, revision: 1, recheckAt: new Date(clock + 3 * 86_400_000).toISOString() };
  const cases = {
    queued: workspace({ repo: "acme/shop", prs: [base, p], batches: [queued as never] }),
    "with the agent": workspace({ repo: "acme/shop", prs: [base, p], batches: [{ ...queued, state: "sent" } as never] }),
    "held by a task": workspace({ repo: "acme/shop", prs: [base, p], obligations: [parked as never] }),
    unhandled: workspace({ repo: "acme/shop", prs: [base, p] }),
  };
  for (const [name, w] of Object.entries(cases)) {
    const red = name === "unhandled";
    const tone = (x: Pr) => shownTone(x, w, clock);
    assert.equal(fixHandled(p, w, clock), !red, name);
    assert.equal(tone(p) === "danger", red, `${name}: the PR's tone`);
    assert.equal(prWait(p, w, clock).tone === "danger", red, `${name}: the Overview row agrees`);
    const fix = headline(w, clock).find(x => /to fix/.test(x.text));
    assert.equal(fix?.text, "1 to fix", `${name}: the count stays`);
    assert.equal(fix?.tone === "danger", red, `${name}: the head's "1 to fix" is red only when nobody handles it`);
    assert.equal(stackBar(w, clock).segments.find(s => s.key === p.key)?.tone === "danger", red, `${name}: the stack bar's mark`);
    const sum = sectionSummary("prs", w, clock, ctx);
    assert.equal(sum.state, "1 to fix", name);
    assert.equal(sum.tone === "danger", red, `${name}: the index's PULL REQUESTS count`);
    const stack = stackRows(w.prs, tone).find(r => r.kind === "stack");
    assert.equal(stack?.kind === "stack" && stack.words, "2 PRs · 1 to fix", name);
    assert.equal(stack?.kind === "stack" && stack.worst === "danger", red, `${name}: the index's stack row`);
  }
  const view = await readFile(new URL("../client/view-r.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(view, /\bprTone\(/, "the view paints PRs through shownTone, the one handled test");
  assert.match(view, /stackRows\(w\.prs, tone\)|stackRows\(w\.prs, x => shownTone\(x, w, now\)\)/);
});

test("295: the hold box carries Send now; the queued line is said once in the overview", async () => {
  const view = await readFile(new URL("../client/view-r.tsx", import.meta.url), "utf8");
  const box = view.slice(view.indexOf("function FixQueued"), view.indexOf("function SendFixNow"));
  assert.ok(box.length > 0);
  assert.doesNotMatch(box, /fix\.line/, "the header and the PR row already say it is queued");
  assert.match(box, /SendFixNow/);
});

test("295: one source for agent state: a compacting main agent reads compacting in the index's Agents line and the Overview", async () => {
  const { sectionSummary } = await import("../shared/view-r");
  const { workspaceNow } = await import("../shared/now");
  const ctx = { needs: [], cards: [], permissions: 0, brief: null };
  const w = workspace({ repo: "acme/shop", mainBusy: "compacting" } as never);
  for (const status of ["idle", "running"]) {
    const rows = [{ agentId: w.mainAgentId, title: "Main", status }] as never[];
    const main = workspaceNow(w, rows, clock).find(n => n.role === "main")!;
    assert.equal(main.state.kind, "compacting", `${status}: the Overview's main agent row`);
    assert.equal(sectionSummary("agents", w, clock, { ...ctx, rows }).state, "1 compacting", `${status}: the index's Agents line says what the Overview says`);
  }
  const free = workspace({ repo: "acme/shop" });
  assert.equal(sectionSummary("agents", free, clock, { ...ctx, rows: [{ agentId: free.mainAgentId, title: "Main", status: "idle" }] as never[] }).state, "idle");
  assert.equal(sectionSummary("agents", free, clock, { ...ctx, rows: [{ agentId: free.mainAgentId, title: "Main", status: "running" }] as never[], subagents: { [free.mainAgentId]: { live: 2, all: 2 } } }).state, "1 working · 2 subagents");
  const src = await readFile(new URL("../shared/view-r.ts", import.meta.url), "utf8");
  const agents = src.slice(src.indexOf('case "agents"'), src.indexOf('case "tasks"'));
  assert.match(agents, /workspaceNow\(/, "the Agents line counts the same lines the Overview draws");
  assert.doesNotMatch(agents, /agentRunning/, "never a second reading of the inbox row's status");
});

test("295: on a phone the hold box puts Send now under the hold text; wide keeps it beside", async () => {
  const view = await readFile(new URL("../client/view-r.tsx", import.meta.url), "utf8");
  const box = view.slice(view.indexOf("function FixQueued"), view.indexOf("function SendFixNow"));
  assert.match(box, /flexDirection: compact \? "column" : "row"/, "phone (compact): text, then Send now under it");
});

test("343: the PR tile lists what its count counts: every open PR, approved ones after the waits", async () => {
  const { prTally } = await import("../shared/view-r");
  const key = (r: ReturnType<typeof overviewPrRows>[number]) => r.kind === "pr" ? [r.key] : r.prs.map(x => x.key);
  const one = workspace({ repo: "acme/shop", prs: [own(1, { reviewDecision: "APPROVED" }), own(2), own(3, { state: "MERGED" })] });
  const rows = overviewPrRows(one, clock);
  assert.equal(rows.flatMap(key).length, prTally(one).open, "two open: two rows");
  assert.equal(rows.at(-1)!.kind === "pr" && rows.at(-1)!.words, "approved · ready to merge");
  const many = workspace({ repo: "acme/shop", prs: [1, 2, 3, 4].map(n => own(n, { reviewDecision: "APPROVED" })) });
  const grouped = overviewPrRows(many, clock);
  assert.equal(grouped.length, 1, "GROUP_MIN approved fold into one row");
  assert.equal(grouped[0]!.words, "4 PRs approved · ready to merge");
  assert.equal(grouped.flatMap(key).length, prTally(many).open);
});
