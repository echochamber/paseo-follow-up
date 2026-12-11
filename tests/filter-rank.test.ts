import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { HomeModel } from "../shared/home";
import { filterStop, homeSearchDocs, searchFooter, homeSearchResults, indexDocs, omniboxResults, workspaceProvider } from "../shared/search";
import { listEntries, type ListEntriesInput } from "../shared/list-entries";

// sidebar-filter-uses-home-search: while the sidebar's "Filter workspaces" holds a query, it lists exactly what Home's
// search lists for that query, as one flat list in the same order (one-ranking-for-every-workspace-search).
const NOW = Date.parse("2026-11-09T09:50:00.000Z");
const ago = (m: number) => new Date(NOW - m * 60_000).toISOString();
const item = (id: string, title: string, line: string, group: string, minutes = 30) =>
  ({ key: `ws:${id}`, agentId: `agent-${id}`, workspaceId: id, title, agent: null, project: "acme/app", group, tier: null, line, at: ago(minutes), activityAt: ago(minutes) });

/** Needs you holds rows that match "usage" only in their second line; the title match lives in a lower group. */
function fixture() {
  const needs = [
    item("invoices", "Invoice export", "Ask: should usage rows be split by team?", "needs", 5),
    item("audit", "Audit log retention", "Decision · Keep usage events for 90 days?", "needs", 10),
    item("hooks", "Webhook retries", "Permission · Run the migration on dev-box", "needs", 15),
  ];
  const waiting = [item("reports", "Usage reports", "Checks are running", "waiting", 40), item("digest", "Weekly digest", "Review the template", "waiting", 50)];
  const groups = [{ id: "needs", title: "Needs you", items: needs }, { id: "waiting", title: "Waiting on others", items: waiting }];
  const model = { groups, needs: needs.length, byKey: new Map([...needs, ...waiting].map(s => [s.key, s])) } as unknown as HomeModel;
  const archived = [{ id: "legacy", title: "Usage meter (old)", updatedAt: ago(9000), prs: [] }] as never;
  const docs = homeSearchDocs({ model, paseo: [], tracked: [], archived });
  return { model, index: indexDocs(docs) };
}

test("the sidebar filter lists Home's search results: one flat list, the best match first, whatever its group", () => {
  const { index } = fixture();
  const home = omniboxResults([workspaceProvider(index, NOW)], "usage");
  const sidebar = homeSearchResults(index, "usage", { now: NOW });
  assert.deepEqual(sidebar.map(r => r.key), home.map(r => r.key), "same rows, same order");
  // The title match in Waiting on others comes first, above Needs you's second-line matches; archived last.
  assert.deepEqual(sidebar.map(r => r.key), ["ws:reports", "ws:invoices", "ws:audit", "ws:legacy"]);
  assert.equal(sidebar.at(-1)!.hit?.group, "archived", "archived hits are listed, as Home lists them");
});

test("Home's search and the sidebar filter call one function; only Home adds the Assistant ask", async () => {
  const { index } = fixture();
  const home = homeSearchResults(index, "usage", { now: NOW, askOn: true });
  assert.equal(home.at(-1)!.provider, "overseer");
  assert.deepEqual(home.filter(r => !r.ask).map(r => r.key), homeSearchResults(index, "usage", { now: NOW }).map(r => r.key));
  const chrome = await readFile(new URL("../client/home-chrome.tsx", import.meta.url), "utf8");
  const omnibox = chrome.slice(chrome.indexOf("export function useOmnibox"), chrome.indexOf("export function SearchField"));
  const filter = chrome.slice(chrome.indexOf("export function useListFilter"), chrome.indexOf("export function FilterField"));
  for (const hook of [omnibox, filter]) {
    assert.match(hook, /homeSearchResults\(/, "one result list for both surfaces");
    assert.match(hook, /archived: sources\.live\.archived\(\)/, "both index archived workspaces");
    assert.doesNotMatch(hook, /byRank|tokenMatch|\.sort\(/, "no ranking of its own");
  }
  const search = await readFile(new URL("../shared/search.ts", import.meta.url), "utf8");
  assert.doesNotMatch(search, /export function filterHome/, "the grouped in-place filter is gone");
});

test("drawn, the filter is Home's result list: no group headers, the Assistant row first only when it's asked for", () => {
  const { model, index } = fixture();
  const results = homeSearchResults(index, "usage", { now: NOW });
  const base = { model, closed: new Set(), openProjects: new Set(), pages: {}, results, hits: null, filter: null, touch: false, afterNeeds: false } as unknown as ListEntriesInput;
  const sidebar = listEntries({ ...base, overseer: true, overseerInResults: true });
  assert.ok(!sidebar.some(e => e.type === "header" || e.type === "section"), "no group headers");
  assert.deepEqual(sidebar.filter(e => e.type === "result" || e.type === "overseer").map(e => e.type === "result" ? e.item.key : e.key), ["overseer", "ws:reports", "ws:invoices", "ws:audit", "ws:legacy"]);
  // Home's search draws no Overseer row (its ask row stands for it).
  assert.ok(!listEntries({ ...base, overseer: true }).some(e => e.type === "overseer"));
});

test("the sidebar's field steps and opens results like Home's search field", async () => {
  const chrome = await readFile(new URL("../client/home-chrome.tsx", import.meta.url), "utf8");
  const field = chrome.slice(chrome.indexOf("export function FilterField"), chrome.indexOf("/** Kept outside the textbox"));
  assert.match(field, /onArrow=\{filter\.move\}/);
  assert.match(field, /onSubmit=/);
  assert.match(field, /listKeys=\{!filter\.query\.trim\(\)\}/, "arrows walk the list only while the filter is empty, as on Home");
});

test("the Assistant row drawn first is the first stop of the arrows and Enter (one-keyboard-walk-for-every-list)", () => {
  assert.deepEqual(filterStop(true, 3, 0), { stops: 4, active: -1, overseerActive: true });
  assert.deepEqual(filterStop(true, 3, 1), { stops: 4, active: 0, overseerActive: false });
  assert.deepEqual(filterStop(true, 3, 9), { stops: 4, active: 2, overseerActive: false }, "clamped to the last result");
  assert.deepEqual(filterStop(false, 3, 0), { stops: 3, active: 0, overseerActive: false }, "no Assistant row: Home's first result");
  assert.deepEqual(filterStop(true, 0, 0), { stops: 1, active: -1, overseerActive: true }, "only the Assistant matches");
});

test("the sidebar's results say what a search covers: every workspace, past Display's filters", async () => {
  assert.equal(searchFooter(false, false), "Searching all workspaces · Esc clears");
  assert.equal(searchFooter(true, false), "Searching all workspaces, past your filters · Esc clears");
  assert.equal(searchFooter(true, true), "Searching all workspaces, past your filters", "no Esc on touch");
  const sidebar = await readFile(new URL("../client/sidebar-view.tsx", import.meta.url), "utf8");
  assert.match(sidebar, /searchFooter\(homeViewFiltered\(display\) \|\| within !== "any", touch\)/, "Display's filters include Active");
  assert.doesNotMatch(sidebar, /Filtering this list/, "the old in-place wording is gone");
});

// The status strip's "to archive" filter (#727): it lists what Display's filters kept (arranged.byGroup), counted as
// shown, and folds under its own key, never Quiet's (pressing it once folded Quiet for good).
const archivableModel = () => ({ groups: [
  { id: "needs", title: "Needs you", items: [{ key: "ws:n1", group: "needs", readyToArchive: false }] },
  { id: "quiet", title: "Quiet", items: [{ key: "ws:q1", group: "quiet", readyToArchive: true }, { key: "ws:q2", group: "quiet", readyToArchive: true }, { key: "ws:q3", group: "quiet", readyToArchive: false }] },
], needs: 1, running: 0, byKey: new Map(), hold: null, sort: "priority", rankedAt: null, priorities: new Map(), activityKnown: false });
const archivableBase = (closed: string[] = []) => ({ closed: new Set(closed), openProjects: new Set(), pages: {}, results: null, hits: null, filter: "archivable", overseer: false, touch: false, afterNeeds: false });
const shownKeys = (entries: ReturnType<typeof listEntries>) => entries.filter(e => e.type === "row").map(e => (e as { s: { key: string } }).s.key);

test("to-archive filter: Display's filters apply, and its header counts the rows shown", () => {
  const model = archivableModel();
  // Display hides ws:q2 (say, a label filter): arranged.byGroup keeps only ws:n1 and ws:q1.
  const arranged = { byGroup: [model.groups[0], { ...model.groups[1], items: [model.groups[1].items[0]] }], pinned: null, sections: [], projects: [], labels: [], hidden: 1, inactive: 0, outsideFocus: 0 };
  const entries = listEntries({ model, arranged, ...archivableBase() } as unknown as ListEntriesInput);
  assert.deepEqual(shownKeys(entries), ["ws:q1"]);
  const head = entries.find(e => e.type === "header") as { count: number } | undefined;
  assert.equal(head?.count, 1);
});

test("to-archive filter folds under its own key, not Quiet's", () => {
  const model = archivableModel();
  const head = listEntries({ model, ...archivableBase() } as unknown as ListEntriesInput).find(e => e.type === "header") as { fold?: string; group: string } | undefined;
  assert.equal(head?.fold, "archivable", "the header toggles its own fold");
  assert.deepEqual(shownKeys(listEntries({ model, ...archivableBase(["quiet"]) } as unknown as ListEntriesInput)), ["ws:q1", "ws:q2"], "Quiet folded leaves it open");
  assert.deepEqual(shownKeys(listEntries({ model, ...archivableBase(["archivable"]) } as unknown as ListEntriesInput)), [], "its own fold closes it");
});
