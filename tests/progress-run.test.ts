import test from "node:test";
import assert from "node:assert/strict";
import { ProgressLog, parseProgressLine, progressAnswerText, progressLines, reduceProgressRun } from "../shared/progress-run.mjs";

// The Progress reader's core (shared/progress-run.mjs): strict lines, Progress 1.17's per-workspace rule, the reduced
// latest run, and Progress's own answer text. Fictional data only.
const A = "wks_aaaaaaaaaaaaaaaa";
const B = "wks_bbbbbbbbbbbbbbbb";
let clock = Date.parse("2026-11-28T10:00:00.000Z");
const ts = () => new Date(clock += 60_000).toISOString();
const line = (type: string, fields: Record<string, unknown> = {}, ws?: string) => JSON.stringify({ v: 1, ts: ts(), by: "agent-main", ...(ws ? { ws } : {}), type, ...fields });
const log = (...lines: string[]) => { const l = new ProgressLog(); l.feed(lines); return l; };
const run = (l: ProgressLog, ws: string | null) => reduceProgressRun(l.view(ws));

test("a run reduces to its ticket, count, asks, stuck items and outputs", () => {
  const l = log(
    line("run.start", { title: "Checkout coupons" }),
    line("ticket.add", { id: "T01", title: "Ticket 01: Coupon model", estimateMin: 30, status: "done" }),
    line("ticket.add", { id: "T02", title: "Ticket 02: Coupon field", estimateMin: 30, status: "working" }),
    line("ticket.add", { id: "T03", title: "Ticket 03: Payment retries", estimateMin: 30 }),
    line("ticket.add", { id: "T04", title: "Ticket 04: Docs", estimateMin: 10, status: "skipped" }),
    line("ticket.update", { id: "T03", status: "blocked", note: "The sandbox gateway rejects every test card" }),
    line("question.ask", { id: "Q1", title: "Coupon stacking", question: "Can two coupons stack?", options: [{ letter: "A", label: "No" }, { letter: "B", label: "Yes" }], recommend: "A", mode: "work-around" }),
    line("question.ask", { id: "Q2", title: "Rounding", question: "Round up or down?" }),
    line("question.answer", { id: "Q2", choice: "A" }),
    line("deliverable.add", { id: "D01", title: "Coupon report", path: "docs/coupons.md", kind: "report" }),
  );
  const r = run(l, null)!;
  assert.equal(r.title, "Checkout coupons");
  assert.equal(r.now, "Ticket 02: Coupon field");
  assert.deepEqual([r.done, r.total], [1, 3], "skipped tickets don't count, as in Progress");
  assert.deepEqual(r.asks.map(a => a.id), ["Q1"], "an answered question leaves the asks");
  assert.equal(r.asks[0]!.askedBy, "agent-main");
  assert.deepEqual(r.stuck.map(s => [s.id, s.text]), [["blocked:T03", "The sandbox gateway rejects every test card"]]);
  assert.deepEqual(r.outputs, [{ title: "Coupon report", path: "docs/coupons.md", kind: "report" }]);
  assert.equal(r.finished, null);
});

test("a ticker leads the ticket; a finish clears it and is kept", () => {
  const l = log(line("run.start", { title: "Run" }), line("ticket.add", { id: "T01", title: "Ticket 01: A", estimateMin: 5, status: "working" }), line("ticker.set", { text: "Writing the migration" }));
  assert.equal(run(l, null)!.now, "Writing the migration");
  l.feed([line("run.finish", { outcome: "all done" })]);
  const r = run(l, null)!;
  assert.equal(r.now, "Ticket 01: A");
  assert.equal(r.finished?.outcome, "all done");
});

test("blocked only on another open ticket is waiting, not stuck; set stuck is stuck", () => {
  const l = log(
    line("run.start", { title: "Run" }),
    line("ticket.add", { id: "T01", title: "Ticket 01: A", estimateMin: 5 }),
    line("ticket.add", { id: "T02", title: "Ticket 02: B", estimateMin: 5, status: "blocked", waitsFor: "T01" }),
    line("stuck.set", { id: "S01", reason: "CI is down", ticket: "T01" }),
  );
  assert.deepEqual(run(l, null)!.stuck.map(s => [s.id, s.ticket]), [["manual:S01", "Ticket 01: A"]]);
});

test("only the latest run counts", () => {
  const l = log(line("run.start", { title: "Old" }), line("question.ask", { id: "Q1", title: "Old ask", question: "?" }), line("run.start", { title: "New" }));
  const r = run(l, null)!;
  assert.equal(r.title, "New");
  assert.deepEqual(r.asks, []);
});

test("1.17's per-workspace rule: own lines, the folder's before the fork, a folder run left behind shows nowhere", () => {
  // A folder run from before 1.17, then workspace A carries it on: A sees the whole run, B (never wrote) sees nothing.
  const l = log(line("run.start", { title: "Shared" }), line("ticket.add", { id: "T01", title: "Ticket 01: A", estimateMin: 5 }));
  assert.equal(run(l, A)!.title, "Shared", "before any fork every workspace of the folder sees the folder's run");
  assert.equal(run(l, B)!.title, "Shared");
  l.feed([line("ticket.update", { id: "T01", status: "working" }, A)]);
  assert.equal(run(l, A)!.now, "Ticket 01: A", "A carried the folder's run on");
  assert.equal(run(l, B), null, "the folder run A carried on is left behind for B");
  // B starts its own run; folder lines after A's fork don't reach A.
  l.feed([line("run.start", { title: "B's run" }, B), line("ticket.add", { id: "T09", title: "Ticket 09: Folder", estimateMin: 5 })]);
  assert.equal(run(l, B)!.title, "B's run");
  assert.equal(run(l, A)!.total, 1, "a folder line after A forked is not A's");
});

test("a workspace that forked with its own run.start leaves the folder run to the rest", () => {
  const l = log(line("run.start", { title: "Folder" }), line("run.start", { title: "A's" }, A));
  assert.equal(run(l, A)!.title, "A's");
  assert.equal(run(l, B)!.title, "Folder", "a fork that started its own run didn't carry the folder's on");
});

test("an id that isn't a Paseo workspace id reads the folder's run", () => {
  const l = log(line("run.start", { title: "Folder" }), line("run.start", { title: "A's" }, A));
  assert.equal(run(l, "not-a-workspace")!.title, "Folder");
});

test("strict lines: bad lines are skipped, an unknown version or type turns the file off", () => {
  assert.ok(parseProgressLine("{not json").skip);
  assert.ok(parseProgressLine(JSON.stringify({ v: 1, ts: "2026-11-28T10:00:00.000Z", type: "ticket.add", id: "T01" })).skip, "a known type missing a field is skipped");
  assert.ok(parseProgressLine(JSON.stringify({ v: 1, ts: "yesterday", type: "ticker.clear" })).skip);
  assert.ok(parseProgressLine(JSON.stringify({ v: 2, ts: "2026-11-28T10:00:00.000Z", type: "run.start", title: "x" })).unknown);
  assert.ok(parseProgressLine(JSON.stringify({ v: 1, ts: "2026-11-28T10:00:00.000Z", type: "run.pause" })).unknown);
  const l = log(line("run.start", { title: "Run" }), "{half", JSON.stringify({ v: 2, ts: ts(), type: "run.start", title: "x" }), line("ticket.add", { id: "T01", title: "x", estimateMin: 1 }));
  assert.match(l.unknown!, /version 2/);
});

test("1.19's progress reports: ticket.update's progress, eta and detail hold as Progress checks them, and show nowhere", () => {
  const at = "2026-11-28T10:00:00.000Z";
  const update = (fields: Record<string, unknown>) => parseProgressLine(JSON.stringify({ v: 1, ts: at, ws: "wks_aaaaaaaaaaaaaaaa", by: "agent-main", type: "ticket.update", id: "T01", ...fields }));
  assert.ok(update({ progress: 73, eta: "2026-11-28T10:25:00.000Z", detail: "Step 26000/36400" }).event);
  assert.ok(update({ progress: "", eta: "", detail: "" }).event, "\"\" clears each");
  assert.ok(update({ progress: 101 }).skip, "past 100 is a line Progress skips too");
  assert.ok(update({ eta: "in 25 minutes" }).skip);
  assert.ok(update({ status: "done", progress: "73" }).skip, "a bad field skips the whole line, its status too");
  const l = log(line("run.start", { title: "Run" }), line("ticket.add", { id: "T01", title: "Ticket 01: Train", estimateMin: 60, status: "working" }),
    line("ticket.update", { id: "T01", progress: 40, detail: "Step 10/25" }));
  assert.equal(l.unknown, null);
  const run = reduceProgressRun(l.view(null))!;
  assert.equal(run.now, "Ticket 01: Train");
  assert.equal(run.done, 0, "a reported share is not a done ticket");
});

test("lines are fed incrementally; an unfinished last line waits", () => {
  const whole = [line("run.start", { title: "Run" }), line("ticket.add", { id: "T01", title: "Ticket 01: A", estimateMin: 5, status: "working" })].join("\n") + "\n";
  const cut = whole.length - 10;
  const first = progressLines(whole.slice(0, cut));
  const l = new ProgressLog();
  l.feed(first.lines);
  assert.equal(run(l, null)!.now, null, "the half-written ticket isn't read yet");
  l.feed(progressLines(first.rest + whole.slice(cut)).lines);
  assert.equal(run(l, null)!.now, "Ticket 01: A");
});

test("the log keeps each view's latest run only", () => {
  const l = new ProgressLog();
  for (let i = 0; i < 50; i++) l.feed([line("run.start", { title: `Run ${i}` }), line("activity.add", { id: `A${i}`, text: "x" })]);
  assert.equal(l.folder.length, 2);
});

test("the answer is Progress's own message: Q1 A, Q1: words, a note on the next line", () => {
  const ask = { id: "Q1", options: [{ letter: "A" }, { letter: "B" }] };
  assert.equal(progressAnswerText(ask, { choice: "A" }), "Q1 A");
  assert.equal(progressAnswerText(ask, { choice: "B", words: "only on weekdays" }), "Q1 B\nonly on weekdays");
  assert.equal(progressAnswerText(ask, { choice: "other", words: "neither" }), "Q1: neither");
  assert.equal(progressAnswerText(ask, { choice: "other", words: "one\ntwo" }), "Q1:\none\ntwo");
  assert.equal(progressAnswerText(ask, { choice: "Z" }), null, "a letter that isn't an option names nothing");
  assert.equal(progressAnswerText({ id: "Q1; rm", options: [] }, { words: "x" }), null);
});
