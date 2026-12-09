// The daily message (invariant 323, the-day-is-one-message): one model for the Overseer row, its chat card and
// `daily_message`. Every string and number here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { ACTIONS_MAX, REGENERATE_MIN_MS, TASKS_MAX, askWhy, buildDailyMessage, cardLine, daySignal, dispatchFor, issueWhy, messageHeadline, quoteSaysMore, regenerateGate, validAsks, type AskCandidate, type MessageInput } from "../shared/daily-message";
import { readFileSync } from "node:fs";
import { nobodyNeeds } from "../shared/nobody";
import type { SinceLine } from "../shared/brief-since";
import type { Workstream } from "../shared/home";
import type { NobodyNeed } from "../shared/nobody";

const TZ = "UTC";
// Tuesday 2026-03-03, 09:02 UTC.
const NOW = Date.parse("2026-03-03T09:02:00Z");
const row = (key: string, workspaceId: string, patch: Partial<Workstream> = {}) => ({ key, agentId: key, workspaceId, title: key, line: "waits on you", word: "Decision", pr: null, project: null, ...patch }) as Workstream;
const nobody = (key: string, raisedTo: number | null = 1): NobodyNeed => ({ key, title: "Webhook retries drop events", url: `https://linear.example/${key}`, due: null, raisedTo, at: "2026-03-03T08:12:00Z", reasons: [] }) as NobodyNeed;
const since = (id: string, warn = false): SinceLine => ({ id, icon: "ArrowUp", warn, head: `${id} raised Low → High`, meta: null, sub: "Export fails", source: id, workspace: null, url: null });
const base = (patch: Partial<MessageInput> = {}): MessageInput => ({ now: NOW, timeZone: TZ, trigger: "morning", linear: [], merged: [], reviews: [], cleared: { line: null, titles: [] }, needs: [], others: [], nobody: [], meetings: null, asks: [], chatLabel: "Slack", sources: ["Linear", "Slack"], readAt: "2026-03-03T09:00:00Z", ...patch });
const cand = (id: string, text: string): AskCandidate => ({ id, where: "DM", who: "Dana", text, at: null, url: `https://chat.example/${id}` });

test("the title is the date and what's in it, never a concept name", () => {
  const m = buildDailyMessage(base({ asks: validAsks([cand("c1", "can you take the retry bug before Thu?"), cand("c2", "need a yes on the copy")], { asks: [{ id: "c1", title: "Take the retry bug", quote: "take the retry bug" }, { id: "c2", title: "Approve the copy", quote: "need a yes" }] }), nobody: [nobody("ACME-311")] }));
  assert.equal(m.title, "Tue, Mar 3 · 2 asks from Slack, ACME-311 raised to Urgent");
  assert.doesNotMatch(m.title, /brief|message|overseer/i);
});

test("no news reads as nothing new", () => {
  assert.equal(buildDailyMessage(base()).headline, "Nothing new since yesterday");
});

test("zero sources: no action items section and no reads named", () => {
  const m = buildDailyMessage(base({ asks: null, sources: [], readAt: null, merged: [{ title: "Saved views", number: 205, repo: "example/app", url: null, at: "2026-03-02T17:40:00Z" }] }));
  assert.equal(m.actions, null);
  assert.equal(m.headline, "1 PR merged");
  assert.match(cardLine(m, TZ), /from GitHub and your workspaces/);
});

test("an ask holds only when its quote is in the message, verbatim; the link is the message's own", () => {
  const c = [cand("c1", "the acme demo is Thu and   the retry bug still eats events, can you take it?")];
  const kept = validAsks(c, { asks: [{ id: "c1", title: "Take the retry bug", quote: "the retry bug still eats events" }, { id: "c1", title: "dup", quote: "the acme demo" }, { id: "c9", title: "made up", quote: "x" }] });
  assert.equal(kept.length, 1);
  assert.equal(kept[0].url, "https://chat.example/c1");
  assert.equal(validAsks(c, { asks: [{ id: "c1", title: "Take it", quote: "please fix the retry bug" }] }).length, 0);
});

test("main tasks never repeat a workspace Needs you lists: issues nobody's on, reviews asked, then other workspaces", () => {
  const m = buildDailyMessage(base({
    needs: [row("a1", "w1"), row("a2", "w2")],
    others: [row("b1", "w1", { group: "running" } as never), row("b2", "w3", { group: "running" } as never), row("b3", "w3", { group: "waiting" } as never), row("b4", "w4", { group: "waiting" } as never)],
    reviews: [{ title: "Webhook signing", number: 219, repo: "example/api", url: null, author: "Lee" }],
    nobody: [nobody("ACME-9"), nobody("ACME-12", null)],
  }));
  // Both issues are action items already; w1 has a Needs-you row (Catch up covers it); w3 once.
  assert.deepEqual(m.tasks.map(t => t.id), ["review:example/api#219", "b2", "b4"]);
  assert.equal(m.tasks.length, TASKS_MAX);
  assert.ok(!m.tasks.some(t => ["a1", "a2", "b1", "b3", "issue:ACME-9", "issue:ACME-12"].includes(t.id)));
  // A review asked is a task, so Since yesterday doesn't say it again.
  assert.ok(!m.since.some(l => l.id.startsWith("review:")));
});

test("main tasks are empty when only Needs-you workspaces are left, so the section hides", () => {
  const m = buildDailyMessage(base({ needs: [row("a1", "w1"), row("a2", "w2")], others: [row("b1", "w2", { group: "running" } as never)] }));
  assert.deepEqual(m.tasks, []);
});

test("the source time reads updated, never read", () => {
  const m = buildDailyMessage(base());
  assert.match(cardLine(m, TZ), /updated 09:00/);
  assert.doesNotMatch(cardLine(m, TZ), /\bread\b/);
});

test("Open a workspace names the workspace by the ask's short title, not the message's words", () => {
  const [ask] = validAsks([cand("c1", "can you look at the retry bug before Thursday when you get a moment?")], { asks: [{ id: "c1", title: "Retry bug before Thu", quote: "look at the retry bug" }] });
  assert.deepEqual(dispatchFor(ask), { source: ask.source, title: "Retry bug before Thu" });
  const [issue] = buildDailyMessage(base({ nobody: [nobody("ACME-9")] })).actions!;
  assert.deepEqual(dispatchFor(issue), { source: "ACME-9" });
});

test("action items are capped", () => {
  const m = buildDailyMessage(base({ nobody: Array.from({ length: 9 }, (_, i) => nobody(`ACME-${i + 1}`, 2)) }));
  assert.equal(m.actions!.length, ACTIONS_MAX);
});

test("the row's signal: today's title with a dot until opened; yesterday's message is no signal", () => {
  const m = buildDailyMessage(base({ linear: [since("ACME-4", true)] }));
  assert.deepEqual(daySignal(m, null, NOW, TZ), { line: m.title, dot: true });
  assert.equal(daySignal(m, "2026-03-03T09:05:00Z", NOW, TZ)!.dot, false);
  assert.equal(daySignal(m, "2026-03-03T08:00:00Z", NOW, TZ)!.dot, true);
  assert.equal(daySignal(m, null, NOW + 86_400_000, TZ), null);
});

test("the headline names a raise from the queue when nobody's on it is empty", () => {
  assert.equal(messageHeadline({ linear: [since("ACME-7", true)], merged: [], reviews: [], cleared: { line: null, titles: [] }, nobody: [], chatLabel: null, chatAsks: 0 }), "ACME-7 raised Low → High");
});

test("regenerate is rate-limited and never runs twice at once", () => {
  assert.deepEqual(regenerateGate(null, false, NOW), { ok: true });
  assert.equal(regenerateGate(new Date(NOW - 60_000).toISOString(), false, NOW).ok, false);
  assert.equal(regenerateGate(new Date(NOW - REGENERATE_MIN_MS).toISOString(), false, NOW).ok, true);
  assert.deepEqual(regenerateGate(null, true, NOW), { ok: false, reason: "running", at: null });
});

// An action item's quote shows only when it says more than the item's title (2026-12-09, the panel renders: "Take the
// retry bug before Thursday" over "take the retry bug" said the same thing twice).
test("an ask's quote shows only when it says more than its title", () => {
  assert.equal(quoteSaysMore("Take the retry bug before Thursday", "take the retry bug"), false, "every word already in the title");
  assert.equal(quoteSaysMore("Approve the onboarding copy", "Approve the onboarding copy!"), false, "case and punctuation aside");
  assert.equal(quoteSaysMore("Approve the onboarding copy", "need a yes on the onboarding copy today"), true, "the quote adds words");
  assert.equal(quoteSaysMore("Take the retry bug", null), false);
  const view = readFileSync(new URL("../client/daily-message.tsx", import.meta.url), "utf8");
  assert.match(view, /const quote = quoteSaysMore\(a\.title, a\.quote\) \? a\.quote : null;/, "the item draws the quote through the check");
  assert.doesNotMatch(view, /a\.quote\}/, "never the raw quote");
});

// Each action item says on its meta line why it is one, from the rule that picked it (2026-12-09: ACME-431 was an
// item and ACME-412, raised too, only a Since line, with nothing saying why).
test("each action item's meta line says the rule that picked it", () => {
  const raise = (priority: number) => ({ key: "ACME-431", title: "Webhook retries drop events", url: null, priority, priorityBefore: 3, due: null, at: "2026-03-03T08:12:00Z" });
  const urgentAsk = { note: "n1", key: "ACME-207", title: "Invoice export", titled: true, url: null, reason: "Dana: renewal call Thu", source: "Dana · product", until: "2026-03-05", urgent: true, at: "2026-03-03T07:00:00Z", why: "" };
  const [urgent] = nobodyNeeds([raise(1)], []), [high] = nobodyNeeds([raise(2)], []), [compass] = nobodyNeeds([], [urgentAsk]);
  assert.equal(issueWhy(urgent!), "Linear · raised to Urgent · assigned to you, no workspace on it");
  assert.equal(issueWhy(high!), "Linear · raised to High · assigned to you, no workspace on it");
  assert.equal(issueWhy(compass!), "Dana: renewal call Thu · no workspace on it");
  assert.equal(askWhy("Dana", "DM"), "Dana asked you in DM");
  assert.equal(askWhy(null, "#payments", "Slack"), "Slack · Asked of you in #payments");
  const m = buildDailyMessage(base({ asks: validAsks([cand("c1", "can you take the retry bug before Thu?")], { asks: [{ id: "c1", title: "Take the retry bug", quote: "take the retry bug" }] }), nobody: nobodyNeeds([raise(1)], [urgentAsk]) }));
  assert.deepEqual(m.actions!.map(a => a.who), ["Slack · Dana asked you in DM", "Linear · raised to Urgent · assigned to you, no workspace on it", "Dana: renewal call Thu · no workspace on it"]);
});

// Open a workspace is a quiet text button beside the meta line, on desktop and phone alike (no hover-only control:
// a phone has none); Catch up stays the message's one filled button (2026-12-09, the panel renders).
test("Open a workspace is a quiet text button on the meta line; Catch up is the one filled button", () => {
  const view = readFileSync(new URL("../client/daily-message.tsx", import.meta.url), "utf8");
  const row = view.slice(view.indexOf("function ActionRow("), view.indexOf("/** Where a line goes:"));
  assert.match(row, /kind="ghost" icon="Plus" title=\{busy \? "Opening…" : "Open a workspace"\}/);
  assert.match(row, /kind="ghost" icon="SquareArrowOutUpRight"/, "the workspace already on it too");
  assert.match(row, /<Text style=\{\[t\.meta, \{ flexShrink: 1 \}\]\}>\{a\.who\}<\/Text>\s*\{buttons &&/, "the buttons sit beside the meta line");
  assert.doesNotMatch(row, /hovered|onHoverIn|under &&/, "always shown, one layout");
  // No sources: a ghost button in the footer, no card and no filled Set up (the Needs-you invite is the one call to action).
  assert.deepEqual([...view.matchAll(/kind="primary"/g)], [], "no filled button in the message; Catch up is the panel's only one");
  assert.match(view, /kind="ghost" icon="Plug" title=\{zero \? "Connect Slack, Linear or your calendar" : "Connect more"\}/);
  assert.doesNotMatch(view, /to see asks and changes here/, "no zero-sources card");
});

test("the headline counts merged changes in their forge's noun: merge requests when every one is on GitLab", async () => {
  const base = { linear: [], reviews: [], cleared: { line: null, titles: [] }, nobody: [], chatLabel: null, chatAsks: 0 };
  const mr = (n: number) => ({ title: `Change ${n}`, number: n, repo: "gitlab.acme.dev/team/app", url: null, at: "2026-03-10T09:00:00Z" });
  const pr = (n: number) => ({ title: `Change ${n}`, number: n, repo: "example/app", url: null, at: "2026-03-10T09:00:00Z" });
  assert.match(messageHeadline({ ...base, merged: [mr(41), mr(42)] }), /2 MRs merged/);
  assert.match(messageHeadline({ ...base, merged: [mr(41)] }), /1 MR merged/);
  assert.match(messageHeadline({ ...base, merged: [pr(41), pr(42)] }), /2 PRs merged/);
  assert.match(messageHeadline({ ...base, merged: [pr(41), mr(42)] }), /2 PRs merged/, "mixed reads GitHub's");
  // The class: no count of changes is pluralised with a fixed "PR" (changeNoun's short/shorts).
  const { readFile, readdir } = await import("node:fs/promises");
  const hits: string[] = [];
  for (const dir of ["shared", "server", "client"]) for (const f of await readdir(new URL(`../${dir}/`, import.meta.url))) {
    if (!/\.(ts|tsx|mts|mjs)$/.test(f)) continue;
    (await readFile(new URL(`../${dir}/${f}`, import.meta.url), "utf8")).split("\n").forEach((l, i) => { if (/plural\([^()]*, "(PR|pull request)"/.test(l)) hits.push(`${dir}/${f}:${i + 1}`); });
  }
  assert.deepEqual(hits, [], "a change count with a fixed noun");
});
