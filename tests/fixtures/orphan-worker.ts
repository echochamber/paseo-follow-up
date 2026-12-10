// A Follow-up worker in its own process, forked with an IPC channel like Paseo's plugin process
// (tests/worker-lock.test.ts). It reports its lock to the parent, then waits; the parent closes the channel.
// SLOW_LOCK_RETURN_MS holds Store.lock's return that long after the claim is written: the window a loaded host can
// open between the claim reaching disk and start-up getting its release back (invariant 380).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fakeServer, hangingHost } from "../support/hanging-host";

const host = await hangingHost();
const slowMs = Number(process.env.SLOW_LOCK_RETURN_MS ?? 0);
if (slowMs > 0) {
  const { Store } = await import("../../server/store");
  const lock = Store.prototype.lock;
  Store.prototype.lock = async function (this: InstanceType<typeof Store>, ...args: Parameters<typeof lock>) {
    const release = await lock.apply(this, args);
    await new Promise(resolve => setTimeout(resolve, slowMs));
    return release;
  };
}
const { default: contribute } = await import("../../index.server");
contribute(fakeServer().server as never);
const lock = join(host.directory, "worker.lock");
const timer = setInterval(() => {
  let owner = "";
  try { owner = readFileSync(lock, "utf8"); } catch { return; }
  if (owner.startsWith(`${process.pid}:`)) { clearInterval(timer); process.send?.({ lock }); }
}, 50);
