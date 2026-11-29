import test from "node:test";
import assert from "node:assert/strict";
import { homeSortSync } from "../shared/display";
import type { SortMode } from "../shared/sort";

/** A host Display document behind the settings read/write RPCs, with revisions. */
function host(values: Record<string, unknown>) {
  let doc = { revision: "r1", values };
  const writes: Record<string, unknown>[] = [];
  const client = {
    rpc: async (contract: { method?: string; name?: string } & object, input: { revision?: string; values?: Record<string, unknown> }) => {
      const name = JSON.stringify(contract);
      if (/write/.test(name)) {
        if (input.revision !== doc.revision) return { status: "conflict", error: "changed" };
        writes.push(input.values!);
        doc = { revision: `r${writes.length + 1}`, values: input.values! };
        return { status: "saved", revision: doc.revision, values: doc.values };
      }
      return { status: "ready", revision: doc.revision, values: doc.values };
    },
  };
  return { client: client as never, writes, doc: () => doc };
}
function device(start: SortMode, h: ReturnType<typeof host>) {
  let sort = start;
  const sync = homeSortSync(h.client, () => sort, s => { sort = s; });
  return { sync, sort: () => sort };
}

test("the first device to load moves its per-device order to the host, once", async () => {
  const h = host({ enable_inbox: true });
  const a = device("recent", h);
  assert.equal(await a.sync.read(), false);
  assert.deepEqual(h.writes, [{ enable_inbox: true, home_sort: "recent", sidebar_sort: "recent" }], "merged into the Display document (the sidebar's order seeded with it), nothing else changed");
  const b = device("name", h);
  assert.equal(await b.sync.read(), true, "a second device takes the host's order instead of migrating its own");
  assert.equal(b.sort(), "recent");
  assert.equal(h.writes.length, 1);
});

test("a device on the default order migrates nothing; the host's order wins when set", async () => {
  const h = host({});
  await device("priority", h).sync.read();
  assert.deepEqual(h.writes, []);
  const h2 = host({ home_sort: "oldest" });
  const d = device("priority", h2);
  assert.equal(await d.sync.read(), true);
  assert.equal(d.sort(), "oldest");
});

test("choosing an order writes home_sort, re-reading once after a conflicting write", async () => {
  const h = host({ enable_inbox: true, home_sort: "priority" });
  const d = device("priority", h);
  await d.sync.write("project");
  assert.equal(h.doc().values.home_sort, "project");
  assert.equal(h.doc().values.enable_inbox, true);
});

// 2.6: the sidebar view keeps its own order (`sidebar_sort`). 2026-11-29, the developer: "save different sorting
// decisions for the sidebar follow-up and for the homepage of follow-up, maybe on the sidebar I want to see by recent
// and in the homepage to sort by priority."
function twoSurfaces(home: SortMode, sidebar: SortMode, h: ReturnType<typeof host>) {
  let a = home, b = sidebar;
  const sync = homeSortSync(h.client, () => a, s => { a = s; }, undefined, { current: () => b, adopt: s => { b = s; } });
  return { sync, home: () => a, sidebar: () => b };
}

test("own sort: today's single saved order seeds the sidebar's, once, so nothing changes", async () => {
  const h = host({ enable_inbox: true, home_sort: "oldest" });
  const d = twoSurfaces("priority", "priority", h);
  assert.equal(await d.sync.read(), true);
  assert.equal(d.home(), "oldest");
  assert.equal(d.sidebar(), "oldest", "the sidebar reads what it read before");
  assert.deepEqual(h.writes, [{ enable_inbox: true, home_sort: "oldest", sidebar_sort: "oldest" }], "the seed is written, nothing else changed");
  await twoSurfaces("oldest", "oldest", h).sync.read();
  assert.equal(h.writes.length, 1, "a second read seeds nothing");
});

test("own sort: Home's control changes only Home, the sidebar's only the sidebar", async () => {
  const h = host({ home_sort: "priority", sidebar_sort: "priority" });
  const d = twoSurfaces("priority", "priority", h);
  await d.sync.read();
  await d.sync.writeSidebar("recent");
  assert.deepEqual([h.doc().values.home_sort, h.doc().values.sidebar_sort], ["priority", "recent"]);
  await d.sync.write("name");
  assert.deepEqual([h.doc().values.home_sort, h.doc().values.sidebar_sort], ["name", "recent"]);
  // Another device picks up both, each for its own surface.
  const other = twoSurfaces("priority", "priority", h);
  await other.sync.read();
  assert.deepEqual([other.home(), other.sidebar()], ["name", "recent"]);
});

test("own sort: a change before the seed landed still leaves the other surface where it was", async () => {
  // A host that has home_sort but no sidebar_sort yet (written by an older client after this one read).
  const h = host({ home_sort: "oldest" });
  const d = twoSurfaces("oldest", "oldest", h);
  await d.sync.write("recent");
  assert.deepEqual([h.doc().values.home_sort, h.doc().values.sidebar_sort], ["recent", "oldest"], "Home moved; the sidebar kept the order it showed");
  const h2 = host({ home_sort: "oldest" });
  await twoSurfaces("oldest", "oldest", h2).sync.writeSidebar("name");
  assert.deepEqual([h2.doc().values.home_sort, h2.doc().values.sidebar_sort], ["oldest", "name"]);
});

test("own sort: the sidebar's order re-sorts the shared model without rebuilding it", async () => {
  const { buildHome, resortHome } = await import("../shared/home");
  const ws = (id: string, name: string, at: string) => ({ id, name, project: "acme/app", activityAt: at, labels: [], background: false }) as never;
  const paseo = [ws("a", "Zeta", "2026-11-03T00:00:00Z"), ws("b", "Alpha", "2026-11-01T00:00:00Z"), ws("c", "Mid", "2026-11-02T00:00:00Z")];
  const now = Date.parse("2026-11-04T00:00:00Z");
  const model = buildHome({ rows: [], tracked: [], paseo, now, sort: "name" });
  assert.equal(resortHome(model, "name"), model, "the same order is the same object (shared with Home)");
  const recent = resortHome(model, "recent");
  const titles = (m: typeof model) => m.groups.flatMap(g => g.items.map(s => s.title));
  assert.deepEqual(titles(model), ["Alpha", "Mid", "Zeta"]);
  assert.deepEqual(titles(recent), ["Zeta", "Mid", "Alpha"], "latest activity first");
  assert.deepEqual(titles(recent), titles(buildHome({ rows: [], tracked: [], paseo, now, sort: "recent" })), "the order a build in that sort gives");
  assert.equal(recent.sort, "recent");
  assert.equal(recent.byKey, model.byKey, "the rows themselves are Home's");
});
