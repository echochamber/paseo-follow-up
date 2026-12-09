import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { TABLES, buildSettingsIndex, renderSettingsIndex, OUT } from "../scripts/settings-index.mjs";
import { SETTINGS_INDEX, SETTINGS_INDEX_CATEGORIES } from "../shared/settings-index.mjs";
import { SYNONYMS, closestCategory, groupSettingHits, searchSettings, settingPath, settingsForAgent } from "../shared/settings-search.mjs";
import { SETTINGS_CATEGORIES, readOpen, writeOpen } from "../shared/settings-nav";
import { ROOT_ID, findSettingRow, pickSetting, revealPending } from "../client/settings-reveal";
import { callableTools, findActions } from "../server/mcp.mjs";
import { until } from "./support/until";

// Invariant 268, every-setting-is-findable: Settings search's index is read from the settings screens themselves
// (scripts/settings-index.mjs), never a hand-kept list, and every setting it holds is found by the words people use.

const built = buildSettingsIndex();
const top = (q: string) => searchSettings(q)[0]?.entry;
const labels = (q: string, n = 5) => searchSettings(q).slice(0, n).map(h => h.entry.label);

test("the committed index is the one the screens build, and the walk read every label", () => {
  assert.equal(readFileSync(new URL(`../${OUT}`, import.meta.url), "utf8"), renderSettingsIndex(built), "run node scripts/settings-index.mjs");
  assert.deepEqual(built.unread, [], "a settings row's label the walk can't read: make it static, or list it in UNREAD_OK with why");
});

test("every category is indexed, in the tabs' order and words", () => {
  assert.deepEqual(SETTINGS_INDEX_CATEGORIES, SETTINGS_CATEGORIES.map(c => ({ id: c.id, title: c.title })));
  for (const c of SETTINGS_CATEGORIES) assert.ok(SETTINGS_INDEX.filter(e => e.category === c.id).length >= 2, `${c.id} has settings in the index`);
  const ids = SETTINGS_INDEX.map(e => e.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
});

test("every static settings row in the client is in the index (a screen the walk doesn't reach fails here)", () => {
  // A table's rows (TABLES) carry their per-row selects as choices: Provider, Model, Effort under each role.
  const indexed = new Set([...SETTINGS_INDEX.flatMap(e => [e.label, ...(e.also ?? [])]), ...TABLES.flatMap(t => t.options)]);
  const missing: string[] = [];
  for (const name of readdirSync(new URL("../client/", import.meta.url))) {
    if (!name.endsWith(".tsx")) continue;
    const src = readFileSync(new URL(`../client/${name}`, import.meta.url), "utf8");
    for (const m of src.matchAll(/<(SettingsSwitch|SettingsSelect|SettingsAction|SettingsInput|SettingsRow|SettingsSection)\b[^>]*?\s(?:label|title)="([^"]+)"/g)) {
      const label = m[2];
      if (/^(Couldn't|Could not|Try loading|Replace invalid|Use the default|Loading)\b/.test(label)) continue;
      if (!indexed.has(label)) missing.push(`${name}: ${m[1]} "${label}"`);
    }
  }
  assert.deepEqual(missing, [], "a settings row outside the screens FollowSettings renders: reach it from a category, or it isn't a setting");
});

test("synonyms name settings that exist", () => {
  const ids = new Set(SETTINGS_INDEX.map(e => e.id));
  assert.deepEqual(Object.keys(SYNONYMS).filter(id => !ids.has(id)), []);
});

test("every setting is found by its own label, first or among settings with the same label", () => {
  for (const e of SETTINGS_INDEX) {
    const hits = searchSettings(e.label, SETTINGS_INDEX, Infinity);
    const best = hits[0]?.rank;
    const peers = hits.filter(h => h.rank.tier === best?.tier && h.rank.strength === best?.strength);
    assert.ok(peers.some(h => h.entry.id === e.id) || hits.slice(0, 8).some(h => h.entry.id === e.id), `"${e.label}" finds ${e.id}`);
  }
});

test("forgiving matching: case, word order, partial words, a typo, words people use", () => {
  assert.equal(top("REPAIRS AT ONCE")?.label, "Repairs at once");
  assert.equal(top("once repairs")?.label, "Repairs at once");
  assert.equal(top("repai")?.label, "Repairs at once");
  assert.equal(top("langauge")?.label, "Language");
  assert.equal(top("composr pill")?.label, "Composer pill");
  assert.ok(labels("shortcut").includes("Search from anywhere"));
  assert.ok(labels("notifications").includes("Needs-you inbox"));
  assert.ok(labels("model", 8).includes("Assistant"));
  assert.ok(labels("changelog").includes("Release notes"));
  assert.equal(top("ranker")?.label, "AI priority");
});

test("Shipping PRs' workflows: 'workflow' and 'review' land on the workflow rows", () => {
  const workflow = searchSettings("workflow").map(h => settingPath(h.entry));
  assert.equal(workflow[0], "Following → Shipping PRs → Workflows");
  for (const row of ["Ship with", "Merge method", "Review", "Review comments"]) assert.ok(workflow.includes(`Following → Workflows → ${row}`), `workflow finds ${row}`);
  const review = searchSettings("review").slice(0, 3).map(h => settingPath(h.entry));
  assert.ok(review.includes("Following → Workflows → Review"), JSON.stringify(review));
  assert.ok(review.includes("Following → Workflows → Review comments"), JSON.stringify(review));
  assert.equal(top("graphite")?.label, "Workflows");
});

test("action words are optional and lift switches: 'turn off the pill' finds the switch", () => {
  assert.equal(top("turn off the composer pill")?.label, "Composer pill");
  assert.equal(top("disable trust bypass")?.label, "Trust bypass agents");
  assert.equal(top("enable auto-send")?.kind, "switch");
  // A query of only such words still searches them.
  assert.ok(searchSettings("show").length > 0);
});

test("a big feature's one switch is findable by its name (invariant 242, FeatureSwitch)", () => {
  for (const [q, id] of [["turn off Dispatch", "new.dispatch"], ["Sources", "brief.sources"], ["disable sources", "brief.sources"], ["sources", "brief.sources"]] as const) {
    const hit = top(q);
    assert.equal(hit?.id, id, q); assert.equal(hit?.kind, "switch", q);
  }
  // Bare "Dispatch" is also Agents' Dispatch agent row: both carry the exact name, so the switch is among the first two.
  assert.ok(searchSettings("Dispatch").slice(0, 2).some(h => h.entry.id === "new.dispatch"));
});

test("a query reaches across categories, grouped in the tabs' order with the best hit's group first", () => {
  const hits = searchSettings("auto-send");
  const cats = new Set(hits.map(h => h.entry.category));
  assert.ok(cats.size >= 1);
  const groups = groupSettingHits(searchSettings("review"));
  assert.ok(groups.length >= 2, "review is in Following and Reviewers");
  assert.equal(groups[0].hits[0].entry.id, searchSettings("review")[0].entry.id);
  for (const g of groups) assert.ok(g.hits.every(h => h.entry.category === g.category));
});

test("matches are marked in the label, and a match elsewhere says where", () => {
  const hit = searchSettings("repairs once")[0];
  assert.deepEqual(hit.labelRanges, [[0, 7], [11, 15]]);
  const via = searchSettings("hotkey").find(h => h.entry.label === "Search from anywhere")!;
  assert.equal(via.via?.label, "Also called");
});

test("no match says so, and points at the closest category when its words are there", () => {
  assert.deepEqual(searchSettings("xyzzy plover"), []);
  assert.equal(closestCategory("xyzzy plover"), null);
  assert.deepEqual(searchSettings("composer workdays"), []);
  assert.ok(closestCategory("composer workdays"), "each word alone is somewhere");
  assert.deepEqual(searchSettings("   "), []);
});

test("numbers never fuzz", () => {
  assert.deepEqual(searchSettings("4123"), []);
});

test("a pick opens the setting's folds and switches to its category", () => {
  const entry = SETTINGS_INDEX.find(e => e.folds.length > 0)!;
  for (const f of entry.folds) assert.equal(readOpen(f, false), false);
  const opened: string[] = [];
  pickSetting(entry, id => opened.push(id), id => writeOpen(id, true));
  assert.deepEqual(opened, [entry.category]);
  for (const f of entry.folds) assert.equal(readOpen(f, false), true, `fold ${f} opened`);
});

type FakeNode = { textContent: string; children: FakeNode[]; parentElement: FakeNode | null; tag: string };
const el = (tag: string, kids: (FakeNode | string)[]): FakeNode => {
  const node: FakeNode = { tag, textContent: "", children: [], parentElement: null };
  for (const k of kids) { const child = typeof k === "string" ? { tag: "text", textContent: k, children: [], parentElement: null } : k; child.parentElement = node; node.children.push(child); }
  node.textContent = node.children.map(c => c.textContent).join("");
  return node;
};
test("the reveal finds the setting's row in the page: its label widened to the row, never the card", () => {
  const row = el("row", [el("labels", [el("label", ["Repairs at once"]), el("hint", ["How many repairs Follow-up sends."])]), el("value", ["3"])]);
  const other = el("row", [el("label", ["Pause auto-send after"]), el("value", ["3 days"])]);
  const card = el("card", [other, row]);
  const root = el("root", [el("section", [el("title", ["Advanced"]), card])]);
  assert.equal(findSettingRow(root as never, { label: "Repairs at once", hint: "How many repairs Follow-up sends." }), row);
  assert.equal(findSettingRow(root as never, { label: "Nothing here", hint: null }), null);
});

test("on web a pick is revealed on the screen that shows it: the row scrolls to the middle and is marked", async () => {
  const entry = SETTINGS_INDEX.find(e => e.label === "Repairs at once")!;
  // The category's page as Paseo draws it after the switch: the previous screen's copy still mounted but hidden.
  type Live = FakeNode & { offsetParent?: unknown; scrolled?: object; marked?: { keys: Record<string, unknown>[]; opts: Record<string, unknown> }; scrollIntoView?(o: object): void; animate?(k: Record<string, unknown>[], o: Record<string, unknown>): void };
  const live = (n: FakeNode): Live => Object.assign(n, { scrollIntoView(this: Live, o: object) { this.scrolled = o; }, animate(this: Live, keys: Record<string, unknown>[], opts: Record<string, unknown>) { this.marked = { keys, opts }; } });
  const rowOf = () => live(el("row", [el("labels", [el("label", ["Repairs at once"]), el("hint", [entry.hint ?? ""])]), el("value", ["2"])]));
  const hiddenRow = rowOf(), shownRow = rowOf();
  const hidden = Object.assign(el("root", [el("card", [el("row", [el("label", ["Pause auto-send after"])]), hiddenRow])]), { offsetParent: null });
  const shown = Object.assign(el("root", [el("section", [el("title", ["Advanced"]), el("card", [el("row", [el("label", ["Pause auto-send after"])]), shownRow])])]), { offsetParent: {} });
  const queried: string[] = [];
  const doc = { querySelector: () => hidden, querySelectorAll: (q: string) => { queried.push(q); return [hidden, shown]; } };
  const colors = { accent: "#3b82f6", surface0: "#ffffff", foreground: "#111111" } as never;
  const switched: string[] = [];
  pickSetting(entry, id => switched.push(id), () => undefined);
  assert.deepEqual(switched, ["following"]);
  // Another category's screen leaves the pick alone; the screen that shows it reveals it.
  assert.equal(revealPending("display", doc as never, colors), undefined);
  const stop = revealPending("following", doc as never, colors);
  await until(() => !!shownRow.marked, "the shown row's mark");
  stop?.();
  assert.ok(queried.every(q => q === `[data-testid="${ROOT_ID}"]`));
  assert.equal(hiddenRow.marked, undefined, "never the hidden copy");
  assert.deepEqual(shownRow.scrolled, { block: "center", behavior: "smooth" });
  assert.ok(shownRow.marked, "the row on screen is marked");
  assert.match(String(shownRow.marked!.keys[0].backgroundColor), /^rgba?\(|^#/);
  assert.ok(Number(shownRow.marked!.opts.duration) >= 2000, "long enough to see");
  // Done: a second reveal finds nothing pending.
  assert.equal(revealPending("following", doc as never, colors), undefined);
});

test("find_action lists the settings a query names, from the same index", () => {
  const callable = callableTools(false, false, false, true, true);
  const found = findActions({ query: "repairs at once" }, callable) as { settings?: { setting: string }[] };
  assert.equal(found.settings?.[0]?.setting, "Settings → Following → Advanced → Repairs at once");
  assert.deepEqual(settingsForAgent("repairs at once")[0], found.settings?.[0]);
  assert.equal(settingPath(top("repairs at once")!), "Following → Advanced → Repairs at once");
});
