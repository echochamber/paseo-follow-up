import { rmSync as removeSync } from "node:fs";
import { mkdtemp, realpath, rm as remove } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * The one way tests make and remove a temp directory (`a-temp-dir-is-removed-after-its-writers`, invariant 39). Removal
 * drains every writer registered under it first, then removes with retries: a write the test never registered (a
 * fire-and-forget read still saving, a child process's last line) can land between rm's listing and its rmdir, which
 * fails with ENOTEMPTY (2026-11, compass-suggestions on CI). tests/store-temp-dir.test.ts fails on a bare fs rm.
 */
export async function tempDir(t: { after(fn: () => Promise<void> | void): void }, prefix: string): Promise<string> {
  // Resolved, so paths a test builds match the ones code under test resolves (macOS: /var is /private/var).
  const directory = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
/** Retries rm gives a directory a late write landed in (ENOTEMPTY, EBUSY, EPERM), 20 ms apart. */
export const REMOVE_RETRIES = 10;

type Flushable = { flush(): Promise<void> };
type QueuedStore = { mutate(work: () => undefined): Promise<unknown> };
type PersistentStore = Flushable | QueuedStore;
const stores = new Map<PersistentStore, string>();

/** Only for shutdown tests whose deliberately stuck fake can never touch the filesystem. */
export function discardFakeStore(store: PersistentStore): void { stores.delete(store); }

/** Register every instance, including reopened stores and stores in subdirectories. */
export function trackPersistence<T extends PersistentStore>(directory: string, store: T): T {
  stores.set(store, resolve(directory));
  return store;
}

/** Construct a store without losing its concrete type or evaluating its arguments twice. */
export function testStore<A extends [string, ...any[]], T extends PersistentStore | { store: PersistentStore }>(
  Store: new (...args: A) => T, ...args: A
): T {
  const store = new Store(...args);
  trackPersistence(args[0], "store" in store ? store.store : store);
  return store;
}

/** Same interface as fs.rm; only removal of a writer's directory drains that writer. */
export const rm: typeof remove = async (path, options) => {
  if (options?.recursive) {
    const directory = resolve(String(path));
    const owned = [...stores].filter(([, child]) => {
      const rest = relative(directory, child);
      return rest === "" || (rest !== ".." && !rest.startsWith(`..${sep}`) && !isAbsolute(rest));
    });
    // Sequential: multiple stores can write the same file when a test simulates a restart.
    for (const [store] of owned) {
      if ("flush" in store) await store.flush();
      // JsonFileStore writes inside mutate. A no-op queues behind those writes without saving another value.
      else await store.mutate(() => undefined);
    }
    await remove(path, { maxRetries: REMOVE_RETRIES, retryDelay: 20, ...options });
    for (const [store] of owned) stores.delete(store);
    return;
  }
  await remove(path, options);
};

/** Sync removal for a directory nothing writes into any more (a finished child process's scratch); still retried. */
export const rmSync: typeof removeSync = (path, options) =>
  removeSync(path, options?.recursive ? { maxRetries: REMOVE_RETRIES, retryDelay: 20, ...options } : options);
