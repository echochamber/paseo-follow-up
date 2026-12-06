import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { NeedItem } from "../shared/attention";

/**
 * Invariant 291, alike-rows-say-which. 2026-12-06 (2.7.0-beta.19, live, and the stale-rows renders after #557): the new
 * view's index drew two "Deferred message not sent" rows with nothing else on them, so which was which, and which one
 * Dismiss would act on, could only be found by opening each. Another plugin's row always shows its detail (the plugin
 * wrote it to be read beside the title), and any row whose title another row shares shows its detail too.
 * Imported dynamically so a missing export fails this test alone.
 */
const alert = (key: string, detail: string): NeedItem => ({ kind: "alert", key: `alert:acme-queue/${key}`, source: "acme-queue", alertKey: key, severity: "warning", label: "Dismiss", failed: null, agentId: null, title: "Queued message not sent", detail });
const hold = (key: string, title: string, detail: string): NeedItem => ({ kind: "hold", key, title, detail });

test("291 alike-rows-say-which: two plugin rows with one title each show their own detail", async () => {
  const { needSubs } = await import("../shared/view-r");
  const subs = needSubs([alert("a", "“Rerun the checkout tests…” · due 14:05 · The session is gone."), alert("b", "“Check the deploy” · due 16:30 · The session is gone.")]);
  assert.equal(subs.get("alert:acme-queue/a"), "“Rerun the checkout tests…” · due 14:05 · The session is gone.");
  assert.equal(subs.get("alert:acme-queue/b"), "“Check the deploy” · due 16:30 · The session is gone.");
});

test("291 alike-rows-say-which: a lone plugin row shows its detail; a lone row of Follow-up's own doesn't; a repeated one does", async () => {
  const { needSubs } = await import("../shared/view-r");
  const lone = needSubs([alert("a", "3 GB left on /data"), hold("h1", "Follow-up is paused", "Paused by you")]);
  assert.equal(lone.get("alert:acme-queue/a"), "3 GB left on /data");
  assert.equal(lone.has("h1"), false, "a lone row of Follow-up's own keeps its one line");
  const twice = needSubs([hold("h1", "Same words", "first"), hold("h2", "Same words", "second")]);
  assert.deepEqual([twice.get("h1"), twice.get("h2")], ["first", "second"]);
  assert.equal(needSubs([alert("a", "")]).has("alert:acme-queue/a"), false, "no detail, no second line");
});

test("291 alike-rows-say-which: the new view's index draws needSubs as the row's second line", async () => {
  const src = await readFile(new URL("../client/view-r.tsx", import.meta.url), "utf8");
  assert.match(src, /needSubs\(/);
  assert.match(src, /sub: subs\.get\(n\.key\)/);
});
