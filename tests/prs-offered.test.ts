import { test } from "node:test";
import assert from "node:assert/strict";
import { pageOffered } from "../shared/pr-inbox";

// A host with nothing the page lists (no GitHub sign-in; GitLab isn't listed yet) is never offered the page: no sidebar
// row and no ⌘K item, and both wait for the worker's answer, so a GitLab-only host never sees an empty page offered.
test("the Pull requests page is offered only once the host is found to have something to list", async () => {
  assert.equal(pageOffered({ listable: false }), false);
  assert.equal(pageOffered({}), true, "unknown is listable (invariant 7)");
  assert.equal(pageOffered(null), true);

  const entry = await import("../client/prs-entry");
  let answer: { listable?: boolean } = { listable: false };
  const added: string[] = [];
  const client = {
    addSidebarHeaderItem: (item: { id: string }) => { added.push(item.id); return () => { added.splice(added.indexOf(item.id), 1); }; },
    rpc: async () => answer,
  } as unknown as Parameters<typeof entry.contributePrsRow>[0];
  assert.equal(entry.prsEntryShown(true), false, "before the worker answers, nothing is offered");
  const stop = entry.contributePrsRow(client, () => undefined);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(entry.prsOffered(), false);
  assert.deepEqual(added, [], "no sidebar row on a host with nothing to list");
  assert.equal(entry.prsEntryShown(true), false, "no ⌘K item either");
  // GitHub signed in later: the next answer offers both.
  answer = { listable: true };
  entry.notePrsOffered(true);
  assert.deepEqual(added, ["prs"]);
  assert.equal(entry.prsEntryShown(true), true);
  assert.equal(entry.prsEntryShown(false), false, "the feature switch still decides");
  stop();
  assert.deepEqual(added, []);
});

test("a direct route on a host with nothing to list draws a plain empty state that names no other forge", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../client/prs.tsx", import.meta.url), "utf8");
  assert.match(src, /if \(v && !pageOffered\(v\)\) return .*<NothingToList /);
  const body = src.slice(src.indexOf("function NothingToList"), src.indexOf("function OffPage"));
  assert.doesNotMatch(body, /GitLab|merge request/i);
});
