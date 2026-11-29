import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ago, needsYou } from "../shared/attention";
import { age, type InboxRow } from "../shared/inbox";
import { buildHome } from "../shared/home";
import { questionSchema, questionTitle } from "../shared/questions";
import type { Workspace } from "../shared/model";
import { workspace } from "./fixtures";

/**
 * one-age-per-ask (2026-11-29 polish audit P2-3, P2-5): one Q1 read 39m on its Home row, 34m on Catch up's meta line and
 * the pill, and "Asked 40m ago" on its card: three clocks (the workspace's update, the flag, the question) and two
 * roundings (`age` floored, `ago` rounded). Its title, "fail with card_declined retry", read as a lowercase fragment.
 */
const NOW = Date.parse("2026-11-29T10:00:00.000Z");
const at = (m: number) => new Date(NOW - m * 60_000).toISOString();
type Question = Workspace["questions"][number];
const q1 = { id: "Q1", title: "fail with card_declined retry", question: "Should card_declined charges retry?", background: null, big: null,
  options: [{ letter: "A", label: "Only network failures" }], recommend: "A", links: [], prKey: null, taskId: null, taskRevision: null,
  askedBy: "agent-w", askedAt: at(39.6), mode: "work-around", answer: null, closed: null } as unknown as Question;

test("one rounding: every age reads the same whole minutes", () => {
  for (const m of [0.2, 0.9, 1, 39.4, 39.6, 59.9, 61, 125, 60 * 25]) {
    const short = age(at(m), NOW); const long = ago(at(m), NOW);
    assert.equal(long === "just now" ? "now" : long.replace(/ ago$/, "").replace(/^(\d+h) \d+m$/, "$1"), short, `${m} minutes: ${short} vs ${long}`);
  }
});

test("one age per ask: a question's Home row is as old as the question", () => {
  const w = workspace({ id: "w", mainAgentId: "agent-w", questions: [q1], updatedAt: at(5) });
  const fromWorkspace = buildHome({ now: NOW, rows: [], tracked: [w], paseo: [] });
  assert.equal([...fromWorkspace.byKey.values()].find(i => i.workspaceId === "w")?.at, q1.askedAt, "the workspace row");
  const flagged: InboxRow = { agentId: "agent-w", workspaceId: "w", title: "Main", workspaceTitle: "Billing", multiRoot: false, status: "idle", delegatedFrom: null, resumesAt: null,
    lastActivityAt: at(34), needs: { reasons: [{ reason: "finished", at: at(34), detail: "Done", dedupeKey: "f" }], since: at(34) }, snooze: null, signedOffAt: null,
    undoable: false, seq: 1, muteTurn: false, enable_finish_flags: true, brief: null };
  const fromFlag = buildHome({ now: NOW, rows: [flagged], tracked: [w], paseo: [] });
  const row = [...fromFlag.byKey.values()].find(i => i.workspaceId === "w")!;
  assert.equal(row.word, "Question");
  assert.equal(row.at, q1.askedAt, "the flag's row reads the question's age, not the flag's");
  assert.equal(age(row.at, NOW), ago(q1.askedAt, NOW).replace(/ ago$/, ""), "the row and the card agree");
  void needsYou;
});

test("a question's title reads as a title, stored or new", () => {
  assert.equal(questionTitle(" fail with card_declined retry"), "Fail with card_declined retry");
  assert.equal(questionSchema.parse(q1).title, "Fail with card_declined retry", "a title stored lowercase reads capitalised");
  assert.equal(questionTitle("Retry #142?"), "Retry #142?");
});

test("narrow cards move the age under the title", async () => {
  const src = await readFile(join(import.meta.dirname, "..", "client", "needs-you.tsx"), "utf8");
  assert.match(src, /const narrow = compact \|\| \(width > 0 && width < NARROW_ASK_PX\)/);
  assert.match(src, /\{!narrow && <Text style=\{\[t\.meta/);
});

test("Catch up's meta line reads a question card's own age", async () => {
  const src = await readFile(join(import.meta.dirname, "..", "client", "catch-up.tsx"), "utf8");
  assert.match(src, /const cardAt = q\?\.askedAt \?\? s\.at;/);
  assert.match(src, /\[cardAt \? agoText\(age\(cardAt, Date\.now\(\)\)\)/);
});
