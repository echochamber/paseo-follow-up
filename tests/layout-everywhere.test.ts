// every-search-forgives-the-keyboard-layout (invariant 283): every human search box finds what was meant when the
// words were typed on the wrong keyboard layout, through the one fallback in shared/layout-swap.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { searchSettings, settingsForAgent, type SettingEntry } from "../shared/settings-search.mjs";
import { layoutHint } from "../shared/layout-swap.mjs";
import { filterItems } from "../shared/search";
import { questionHistory, searchQuestionHistory } from "../shared/your-questions";
import { linkedFilter, linkedGroups } from "../shared/linked-display";
import type { ContextRequest } from "../shared/catch-up";
import type { LinkedViewItem } from "../shared/linked";

const entry = (id: string, label: string): SettingEntry => ({ id, kind: "switch", category: "general", section: null, label, hint: null, options: [], folds: [] });
const settings = [entry("a", "During the day"), entry("b", "Night mode"), entry("c", "Reviewer lists")];

test("Settings: גשט (day on the Hebrew layout) finds a setting whose label has day", () => {
  const hits = searchSettings("גשט", settings);
  assert.deepEqual(hits.map(h => h.entry.id), ["a"]);
  assert.equal(hits[0].layoutQuery, "day");
  assert.deepEqual(hits[0].labelRanges, [[11, 14]], "the real label's word is marked");
  assert.equal(layoutHint(hits), "day");
});
test("Settings: Russian layout (вфн = day) and the shipped index", () => {
  assert.deepEqual(searchSettings("вфн", settings).map(h => h.entry.id), ["a"]);
  assert.ok(searchSettings("גשט").some(h => /\bday\b/i.test(h.entry.label)), "the real index finds a day setting");
  assert.ok(settingsForAgent("גשט").length > 0, "find_action gets the same answers");
});
test("Settings: typed matches first, converted after; quiet when the typed query found enough", () => {
  const mixed = [entry("he", "גשט שבוע"), entry("en", "During the day")];
  const hits = searchSettings("גשט", mixed);
  assert.deepEqual(hits.map(h => [h.entry.id, h.layoutQuery ?? null]), [["he", null], ["en", "day"]]);
  assert.equal(layoutHint(hits), null);
  assert.equal(layoutHint(searchSettings("day", settings)), null);
});
test("Settings: a physical reconstruction (web) wins over the tables", () => {
  assert.deepEqual(searchSettings("سمرات", settings, 50, "night").map(h => h.entry.id), ["b"]);
});

test("Section search: the panel's lists keep their order and mark converted hits", () => {
  const items = ["Retry the upload", "Fix the day boundary", "Night build"];
  const fields = (t: string) => [{ label: "Title", text: t, shown: true }];
  const hits = filterItems(items, fields, "גשט")!;
  assert.deepEqual(hits.map(h => h.item), ["Fix the day boundary"]);
  assert.equal(hits[0].hit.layoutQuery, "day");
  assert.deepEqual(filterItems(items, fields, "тшпре")!.map(h => h.item), ["Night build"]);
});

const ask = (id: string, words: string): ContextRequest => ({
  id, workspaceId: "ws-1", agentId: null, cardKey: null, card: "", target: "agent", ask: words, askedOf: null, state: "answered",
  answer: null, error: null, askedAt: "2026-12-01T10:00:00.000Z", settledAt: null, deliveredAt: null, by: "developer", via: "field",
  parentId: null, readAt: null, done: null, task: null,
} as ContextRequest);
test("Question history: Hebrew and Russian layouts find the question; agents' history search agrees", () => {
  const all = [ask("q1", "Which retry policy?"), ask("q2", "Ship it by Thursday?")];
  const he = searchQuestionHistory(all, { query: "רקארט" });
  assert.deepEqual(he.rows.map(r => r.id), ["q1"]);
  assert.equal(he.layoutHint, "retry");
  assert.deepEqual(questionHistory(all, { query: "ыршз" }).map(r => r.id), ["q2"]);
});

const linked = (key: string, title: string): LinkedViewItem => ({ key, kind: "linear", url: null, title, status: null, statusTone: null, origin: "registered", by: null, why: null,
  firstSeen: "2026-12-01T10:00:00.000Z", lastSeen: "2026-12-01T10:00:00.000Z", checkedAt: null, spec: false } as LinkedViewItem);
test("Linked sheet: the filter forgives the layout", () => {
  const items = [linked("ACME-12", "Invoice exports"), linked("ACME-14", "Smart session")];
  assert.deepEqual(linkedGroups(items, { query: "ןמהםןבק" }).flatMap(g => g.rows.map(r => r.key)), ["ACME-12"]);
  assert.equal(linkedFilter(items, "ןמהםןבק").layoutHint, "invoice");
  assert.deepEqual(linkedGroups(items, { query: "ыьфке" }).flatMap(g => g.rows.map(r => r.key)), ["ACME-14"]);
});

test("Every human search box's field takes the physical keys (web)", () => {
  for (const file of ["client/settings-search.tsx", "client/your-questions.tsx", "client/linked.tsx", "client/section-search.tsx", "client/home-chrome.tsx"]) {
    assert.match(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), /onLayoutQuery=\{/, `${file} passes onLayoutQuery to its field`);
  }
});

test("Settings: every feature switch row (#510's registry) is found the same from the Hebrew layout as typed", async () => {
  const { FEATURES } = await import("../shared/features.mjs");
  const { swapLayout } = await import("../shared/layout-swap.mjs");
  for (const f of FEATURES as { label: string }[]) {
    const top = (q: string) => searchSettings(q).slice(0, 3).map(h => h.entry.id);
    assert.ok(top(f.label.toLowerCase()).length > 0, `${f.label} is in the index`);
    assert.deepEqual(top(swapLayout(f.label.toLowerCase(), "hebrew")), top(f.label.toLowerCase()), f.label);
  }
});
