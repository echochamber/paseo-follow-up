// a-test-file-exits-when-its-tests-end (docs/testing.md). 2026-12-01: tests/source-line-says-something.test.ts and
// tests/disclosure-beside-itself.test.ts passed in under a second, then sat idle until a 30-minute gc timer fired when run
// alone. Each unmounted its card outside act; the card's query unsubscribed after the file's test.after had already
// cleared the QueryClient, so the detached query scheduled TanStack Query's gc timer, which nothing could
// clear and which held the process open: client code sets its own gcTime (useWorkspace: DETAIL_KEEP_MS, 30 minutes).
// TanStack Query 5.108.4 fixed that detached-query race (upstream #12683, commit 89bb082). Cached entries still
// schedule real timers until cleared. Every test builds its client through testQueryClient, which forces
// gcTime Infinity on every query and mutation, the call's own option included: no gc timer at all.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { QueryClient, QueryObserver, type Query } from "@tanstack/react-query";
import { testQueryClient } from "./support/query-client";

const timeouts = () => process.getActiveResourcesInfo().filter(r => r === "Timeout").length;

/** The race: an observer that leaves after the client was cleared. Returns the timers it left and the query. */
async function lateUnsubscribe(client: QueryClient): Promise<{ left: number; query: Query }> {
  // A gcTime of its own, as client/workspace-data.ts sets one.
  const observer = new QueryObserver(client, { queryKey: ["late"], queryFn: async () => 1, gcTime: 60_000 });
  const stop = observer.subscribe(() => {});
  await observer.refetch();
  const query = observer.getCurrentQuery();
  client.clear();
  const before = timeouts();
  stop();
  return { left: timeouts() - before, query: query as unknown as Query };
}

test("a plain QueryClient leaves no gc timer when an observer leaves after clear (upstream #12683)", async () => {
  const { left, query } = await lateUnsubscribe(new QueryClient());
  try { assert.equal(left, 0, "a removed query must not schedule another gc timer"); }
  finally { query.destroy(); }
});

test("a plain QueryClient still schedules timers for cached queries and mutations", async () => {
  const client = new QueryClient();
  try {
    const beforeQuery = timeouts();
    const observer = new QueryObserver(client, { queryKey: ["cached"], queryFn: async () => 1, gcTime: 60_000 });
    const stop = observer.subscribe(() => {});
    await observer.refetch();
    stop();
    assert.equal(timeouts() - beforeQuery, 1, "a cached query still needs the helper's timer suppression");
    const beforeMutation = timeouts();
    await client.getMutationCache().build(client, { mutationFn: async () => 1, gcTime: 60_000 }).execute(undefined);
    assert.equal(timeouts() - beforeMutation, 1, "a cached mutation still needs timer suppression");
  } finally { client.clear(); }
});

test("testQueryClient leaves no timer behind: not after a late unsubscribe, not after a mutation", async () => {
  const client = testQueryClient({ defaultOptions: { queries: { retry: false } } });
  assert.equal(client.getDefaultOptions().queries?.retry, false, "the caller's options are kept");
  const { left } = await lateUnsubscribe(client);
  assert.equal(left, 0, "no gc timer for a detached query");
  const before = timeouts();
  await client.getMutationCache().build(client, { mutationFn: async () => 1, gcTime: 60_000 }).execute(undefined);
  assert.equal(timeouts() - before, 0, "no gc timer for a finished mutation");
  client.clear();
});

test("every test builds its QueryClient through tests/support/query-client.ts", () => {
  const root = fileURLToPath(new URL(".", import.meta.url));
  const helper = join(root, "support", "query-client.ts");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (name === "fixtures" || name === "node_modules") continue;
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx|mts|mjs)$/.test(name)) files.push(path);
    }
  };
  walk(root);
  const direct = files.filter(f => f !== helper && f !== fileURLToPath(import.meta.url) && /new QueryClient\s*\(/.test(readFileSync(f, "utf8")));
  assert.deepEqual(direct.map(f => relative(root, f)), [], "use testQueryClient() from ./support/query-client: a cached query or mutation's gc timer can hold the test process open for gcTime (30 minutes for useWorkspace)");
});
