/**
 * How old a cached reading is, for a freshness check (`cacheAge(now, x.at) < TTL`, `> TTL`). A reading stamped after
 * `now` means the wall clock stepped back since (an NTP correction, a VM resumed from a snapshot): its age counts as
 * infinite, so it is stale and read again, never kept "fresh" until the clock catches up (invariant 309,
 * `a-clock-stepping-back-never-freezes-a-cache`). 2026-12-07: Inbox.list's directory snapshot kept answering after the
 * clock stepped back, so the agent list froze.
 */
export const cacheAge = (now: number, at: number): number => now >= at ? now - at : Infinity;
