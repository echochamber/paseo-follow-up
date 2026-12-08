import test from "node:test";
import assert from "node:assert/strict";
import { fakeServer, hangingHost, type Registered } from "./support/hanging-host";
import { seed } from "./support/seed";
import { FIXTURE } from "./support/sample-input";
import { Store } from "../server/store";

/**
 * start-up-commits-once (invariant 2): the worker's start-up mutations (the one-time migrations, recovery, history
 * pruning) commit inside one Store.batch, so state.json is scheduled and onChanged (scopes for every workspace, the
 * inbox's questions pass, the feeds) runs once for all of them, however many migrations there are. Each committed on
 * its own before: on a host that hasn't run them (an upgrade, and every cold start of test:scale's seed) each new
 * migration added a whole commit to the start-up peak. 2026-12-06/07: #562's drop-unsent-answers and a1e0a325's pointer
 * fold moved CI's judged peak 328 → 333-334 MB; a seed that already recorded drop-unsent-answers read 5 MB lower on the
 * same code.
 */
test("start-up's mutations commit in one batch (start-up-commits-once)", { timeout: 120_000 }, async t => {
  const host = await hangingHost();
  t.after(() => host.close());
  // The seed records no migration, so every one-time migration runs: an upgrade's first start.
  await seed(host.directory);
  const unbatched: string[] = []; let batched = 0; let ready = false;
  type Counted = { holds: number };
  const mutate = Store.prototype.mutate; const mutateWorkspace = Store.prototype.mutateWorkspace;
  const count = (self: Counted) => {
    if (ready) return;
    if (self.holds > 0) { batched++; return; }
    unbatched.push(new Error().stack!.split("\n").slice(3, 6).map(l => l.trim()).join(" < "));
  };
  Store.prototype.mutate = function (this: Counted, ...args) { count(this); return mutate.apply(this as never, args as never); } as typeof mutate;
  Store.prototype.mutateWorkspace = function (this: Counted, ...args) { count(this); return mutateWorkspace.apply(this as never, args as never); } as typeof mutateWorkspace;
  t.after(() => { Store.prototype.mutate = mutate; Store.prototype.mutateWorkspace = mutateWorkspace; });
  const { default: contribute } = await import("../index.server");
  const { server, handlers } = fakeServer();
  const stop = contribute(server as never) as unknown as () => Promise<void>;
  t.after(() => stop());
  // Any RPC waits for start-up (requireReady).
  const get = handlers.get("follow.get") as Registered;
  await get.run(await get.input.parseAsync({ workspaceId: FIXTURE.workspaceId }), { paseo: {} });
  ready = true;
  assert.deepEqual(unbatched, [], "every start-up mutation commits in start-up's one batch (start-up-commits-once)");
  assert.ok(batched >= 5, `start-up's migrations ran (${batched} batched mutations)`);
});
