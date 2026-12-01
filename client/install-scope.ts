import { useEffect } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { onWorkerBack } from "./feeds";

/**
 * Reads kept for the whole app session follow the installed version (invariant 198,
 * `install-scoped-reads-follow-the-installed-version`). A live update whose client code didn't change (an rc becoming
 * a stable) leaves Paseo's client running with its query cache: Paseo re-evaluates a plugin only when its client
 * bundle changes. So a read the client keeps for the session (`staleTime: Infinity`) would keep the old version's
 * answer until the app reloads. Every such read uses a key in `INSTALL_SCOPED_KEYS`, and `watchInstalledVersion`
 * refetches them all the moment any reply in the cache carries a different installed version: the updater's view
 * (its poll while installing, an install's reply, a refetch) or the release notes' own read. A worker coming back
 * after a restart (`onWorkerBack`) asks for the updater's view again, so the new version is read within seconds.
 */

export const releaseNotesKey = ["follow-up", "release-notes"];
/** The updater's view (`client/updates.tsx` reads it). */
export const updatesKey = ["follow-up", "updates"];
export const onboardingKey = ["follow-up", "onboarding"];

/** Every read the client keeps for the session: each refetches when the installed version changes. */
export const INSTALL_SCOPED_KEYS: readonly (readonly string[])[] = [releaseNotesKey, onboardingKey];

/** Replies that name the installed version (`version` on each). */
const VERSION_SOURCES: readonly (readonly string[])[] = [updatesKey, releaseNotesKey];

const sameKey = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const versionOf = (data: unknown) => {
  const v = (data as { version?: unknown } | undefined)?.version;
  return typeof v === "string" && v ? v : null;
};

const watched = new WeakMap<QueryClient, { users: number; stop: () => void }>();

/** Starts following the installed version on `cache` (shared by every caller; the last stop ends it). */
export function watchInstalledVersion(cache: QueryClient): () => void {
  const entry = watched.get(cache);
  if (entry) { entry.users++; return () => release(cache); }
  let known: string | null = null;
  for (const key of VERSION_SOURCES) known ??= versionOf(cache.getQueryData(key));
  const note = (version: string | null) => {
    if (!version || version === known) return;
    const was = known; known = version;
    if (was == null) return;
    for (const key of INSTALL_SCOPED_KEYS) void cache.invalidateQueries({ queryKey: key, exact: true, refetchType: "all" }, { cancelRefetch: false });
  };
  const offCache = cache.getQueryCache().subscribe(event => {
    if (event.type !== "updated" || event.action.type !== "success") return;
    if (VERSION_SOURCES.some(key => sameKey(key, event.query.queryKey))) note(versionOf(event.query.state.data));
  });
  const offWorker = onWorkerBack(() => { void cache.invalidateQueries({ queryKey: updatesKey, exact: true }, { cancelRefetch: false }); });
  watched.set(cache, { users: 1, stop: () => { offCache(); offWorker(); } });
  return () => release(cache);
}

function release(cache: QueryClient) {
  const entry = watched.get(cache);
  if (!entry || --entry.users > 0) return;
  watched.delete(cache); entry.stop();
}

/** Follows the installed version on this surface's query cache while it is mounted (every install-scoped read calls it). */
export function useInstalledVersion(): void {
  const cache = useQueryClient();
  useEffect(() => watchInstalledVersion(cache), [cache]);
}
