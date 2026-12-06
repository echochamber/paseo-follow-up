import test from "node:test";
import assert from "node:assert/strict";
import { questionLayout, splitLead, estLines, FORM_MAX, FORM_MIN, footPin, estFormHeight, pinnedHeight, PIN_SHARE, consequenceLines, STACK_MAX } from "../shared/question-layout";
import { INVARIANTS } from "../shared/status-invariants";
import { workspace } from "./fixtures";

// Which layout the new view's reader gives a question (AGENTS.md invariant 254, a-question-reads-whole-in-either-layout):
// stacked (the question, then the answers under it) unless the text is long and the reader wide; then the newspaper
// (the first lines full width, the rest beside the answers).

const opt = (label: string, consequence?: string) => ({ label, consequence: consequence ?? null });
const two = [opt("Yes"), opt("No")];
const five = ["Ship it today", "Wait for the review", "Split the PR first", "Drop the change", "Ask the owner"].map(l => opt(l));
const SHORT = "Merge #12 now?";
const LONG = "The cache layer drops entries under load. I traced it to the eviction timer, which runs on the request thread. " +
  "Moving it to a worker fixes the drops, but the worker needs its own config block and a restart of every node. " +
  "Keeping the timer where it is and raising the cap hides the drops for now, at the cost of more memory per node. " +
  "A third path rewrites the eviction as a lazy sweep on read, which needs no restart but touches every read path. " +
  "The sweep also changes when memory is freed, so the dashboards will read differently for a week. " +
  "Which way should I go?";

const wide = { width: 900, phone: false, contextLines: 0 };

test("layout: a short question is stacked at any width", () => {
  for (const width of [480, 700, 900, 1400]) {
    assert.equal(questionLayout({ ...wide, width, text: SHORT, options: two }).kind, "stacked", `${width}`);
    assert.equal(questionLayout({ ...wide, width, text: SHORT, options: five }).kind, "stacked", `${width} five`);
  }
});

test("layout: a phone is always stacked, however long the question", () => {
  assert.equal(questionLayout({ ...wide, width: 1200, phone: true, text: LONG, options: five }).kind, "stacked");
});

test("layout: a long question in a wide reader is a newspaper: the first lines full width, the rest beside the answers", () => {
  const l = questionLayout({ ...wide, text: LONG, options: two });
  assert.equal(l.kind, "newspaper");
  if (l.kind !== "newspaper") return;
  assert.ok(l.lead.length > 0 && l.rest.length > 0);
  assert.equal(`${l.lead} ${l.rest}`, LONG, "lead and rest are the whole text, in order");
  assert.ok(estLines(l.lead, 900) <= 3, "the lead is a few full-width lines");
  assert.match(l.lead, /[.?!]$/, "the lead ends on a sentence");
  assert.ok(l.formWidth >= FORM_MIN && l.formWidth <= FORM_MAX);
});

test("layout: too narrow for two columns stays stacked (the side panel)", () => {
  assert.equal(questionLayout({ ...wide, width: 560, text: LONG, options: five }).kind, "stacked");
});

test("layout: a question of a few lines with a note puts the note beside the answers", () => {
  const text = "Rename the plugin's data dir now? Old installs keep reading the old path until their next start, which is fine for a beta but not for a stable.";
  assert.equal(questionLayout({ ...wide, text, options: two }).kind, "stacked", "no note: short enough to stack");
  const l = questionLayout({ ...wide, text, options: two, contextLines: 4 });
  assert.equal(l.kind, "newspaper");
  if (l.kind === "newspaper") { assert.equal(l.lead, text); assert.equal(l.rest, ""); }
});

test("layout: long option labels widen the answers column", () => {
  const long = [opt("Move the eviction timer to a worker and restart every node tonight"), opt("Raise the cap and keep the timer on the request thread")];
  const a = questionLayout({ ...wide, width: 1000, text: LONG, options: two });
  const b = questionLayout({ ...wide, width: 1000, text: LONG, options: long });
  assert.ok(a.kind === "newspaper" && b.kind === "newspaper");
  if (a.kind === "newspaper" && b.kind === "newspaper") assert.ok(b.formWidth > a.formWidth);
});

test("lead: never cuts inside a link, code or bold, and keeps paragraphs whole when they fit", () => {
  const link = "See [the long design doc for the eviction rewrite](https://example.com/doc) before you choose. " + LONG;
  for (const budget of [20, 40, 60, 80, 120, 200]) {
    const { lead, rest } = splitLead(link, budget);
    assert.equal(rest ? `${lead} ${rest}` : lead, link);
    assert.equal((lead.match(/\[/g) ?? []).length, (lead.match(/\]\(/g) ?? []).length, `link cut at ${budget}: ${lead}`);
  }
  const code = "Run `npm run release:version --dry-run now` then decide. " + LONG;
  for (const budget of [10, 25, 40]) assert.equal((splitLead(code, budget).lead.match(/`/g) ?? []).length % 2, 0, `${budget}`);
  const paras = "First paragraph says what broke.\n\nSecond paragraph says why, at length. " + LONG;
  assert.equal(splitLead(paras, 60).lead, "First paragraph says what broke.");
});

test("lead: a list is never split from its first item", () => {
  const text = "Pick one of these:\n- move the timer to a worker\n- raise the cap\n- rewrite as a lazy sweep\n\n" + LONG;
  const { lead } = splitLead(text, 90);
  assert.ok(!/\n- /.test(lead) || lead.endsWith("lazy sweep"), lead);
});

test("invariant: a-question-reads-whole-in-either-layout is registered", () => {
  const inv = INVARIANTS.find(i => i.id === "a-question-reads-whole-in-either-layout");
  assert.ok(inv);
  const w = workspace();
  w.questions.push({ id: "Q1", title: "Eviction", question: LONG, options: five.map((o, i) => ({ letter: String.fromCharCode(65 + i), label: o.label, consequence: null })), recommend: null, big: null, background: null, links: [], prKey: null, taskId: null, taskRevision: null, askedBy: null, askedAt: "2026-12-05T08:00:00.000Z", mode: "work-around", answer: null, closed: null } as never);
  assert.equal(inv!.check(w, Date.parse("2026-12-05T09:00:00.000Z")), null);
});

// The phone (and the narrow panel): the question's text always shows. The answers pin to the bottom only when they
// fit in a small share of the screen; otherwise they follow the text in the scroll and at most the Send row pins.
const q5 = [
  opt("A column on entries", "Add `expires_at`, backfill in 10 k-row batches overnight. One source of truth; costs the 18-minute backfill."),
  opt("A separate expiries table", "Keyed by entry id, written only by the sweep. No backfill; two tables can disagree after a crash."),
  opt("A sorted set, rebuilt on boot", "Fastest to pop; a flush delays expiry until the next restart."),
  opt("Keep the TTL in the value", "No schema change; every read decodes the value to check it."),
  opt("Leave it until the dashboards land", "The smallest change today; drops continue at about 40 an hour."),
];

test("phone: five answers with consequences don't pin over the question; only the Send row does", () => {
  const h = estFormHeight(390, q5);
  assert.equal(footPin(h, 844), "send");
  assert.ok(844 - pinnedHeight(footPin(h, 844), h) >= 844 * (1 - PIN_SHARE), "the question keeps most of the screen");
});

test("phone: two short answers still pin under the question", () => {
  assert.equal(footPin(estFormHeight(390, two), 844), "form");
});

test("phone: a measured foot taller than its share of the screen never pins whole", () => {
  for (const view of [568, 640, 844, 932]) {
    assert.equal(footPin(view * PIN_SHARE + 1, view), "send", `${view}`);
    assert.equal(footPin(view * PIN_SHARE - 1, view), "form", `${view}`);
  }
});

test("the reader draws every option's whole consequence, beside the text or under it", () => {
  assert.equal(consequenceLines({ selected: false, reader: true, badge: true }), undefined);
  assert.equal(consequenceLines({ selected: false, reader: false, badge: true }), 2, "the pill and the dialog still clamp");
  assert.equal(consequenceLines({ selected: true, reader: false, badge: true }), undefined);
});

test("stacked answers stop at about 720 px in a wide reader", () => {
  assert.ok(STACK_MAX >= 680 && STACK_MAX <= 760);
});

test("invariant: a phone always shows the question above whatever pins (Q5's five answers)", () => {
  const inv = INVARIANTS.find(i => i.id === "a-question-reads-whole-in-either-layout")!;
  const w = workspace();
  w.questions.push({ id: "Q5", title: "Expiry", question: "How should the cache store expiry?", options: q5.map((o, i) => ({ letter: String.fromCharCode(65 + i), label: o.label, consequence: o.consequence })), recommend: "A", big: null, background: null, links: [], prKey: null, taskId: null, taskRevision: null, askedBy: null, askedAt: "2026-12-05T08:00:00.000Z", mode: "work-around", answer: null, closed: null } as never);
  assert.equal(inv.check(w, Date.parse("2026-12-05T09:00:00.000Z")), null);
});
