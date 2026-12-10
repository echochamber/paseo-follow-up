/**
 * app-wide-surfaces-cover-every-host (AGENTS.md). Paseo mounts a plugin's sidebar view once, from one installation,
 * with no host in its props, while every host runs its own copy of Follow-up. The mounted view draws one section per
 * host the app knows, in the app's order; this decides which copy of Follow-up draws which host's section, so the
 * answer is the same whichever copy Paseo mounted.
 */
export type SidebarHost = { readonly serverId: string; readonly label: string; readonly status: string };
export type SectionClaim = {
  /** The copy's registration key. */
  readonly key: string;
  /** The workspace ids this copy's own host lists (what its own model is built from). */
  readonly workspaceIds: readonly string[];
  /** The host a mounted surface of this copy was given, when one was. */
  readonly knownHost: string | null;
};
export type HostSection = { readonly host: SidebarHost; readonly section: string | null };

/**
 * One entry per host, in `hosts` order. A copy goes to the host whose workspace ids it lists most (refs carry each
 * workspace's host), else to the host a surface told it; a host is never drawn by two copies, and a host no copy
 * claims gets `null` (plain rows). Placement doesn't depend on the order of `sections`.
 */
export function assignHostSections(hosts: readonly SidebarHost[], refs: readonly { hostId: string; id: string }[], sections: readonly SectionClaim[]): HostSection[] {
  const known = new Set(hosts.map(h => h.serverId));
  const hostsOf = new Map<string, string[]>();
  for (const r of refs) if (known.has(r.hostId)) (hostsOf.get(r.id) ?? hostsOf.set(r.id, []).get(r.id)!).push(r.hostId);
  const ordered = [...sections].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const byHost = new Map<string, string>();
  const placed = new Set<string>();
  // Votes first: what a copy's own host lists is the strongest evidence of which host it is.
  const votes = ordered.map(s => {
    const count = new Map<string, number>();
    for (const id of s.workspaceIds) for (const h of hostsOf.get(id) ?? []) count.set(h, (count.get(h) ?? 0) + 1);
    return { key: s.key, ranked: [...count].sort((a, b) => b[1] - a[1] || hosts.findIndex(h => h.serverId === a[0]) - hosts.findIndex(h => h.serverId === b[0])) };
  }).sort((a, b) => (b.ranked[0]?.[1] ?? 0) - (a.ranked[0]?.[1] ?? 0));
  for (const v of votes) {
    const top = v.ranked.find(([h]) => !byHost.has(h));
    if (top) { byHost.set(top[0], v.key); placed.add(v.key); }
  }
  // Then a copy with no workspaces yet, by the host a surface gave it.
  for (const s of ordered) if (!placed.has(s.key) && s.knownHost && known.has(s.knownHost) && !byHost.has(s.knownHost)) { byHost.set(s.knownHost, s.key); placed.add(s.key); }
  return hosts.map(host => ({ host, section: byHost.get(host.serverId) ?? null }));
}

/** What a plain host section says when it draws no rows. */
export const HOST_UNREACHABLE = "Can't reach this host right now.";
export const HOST_EMPTY = "No workspaces on this host.";
/** How long an online host's list may take to arrive before an empty one counts as empty. */
export const LIST_SETTLE_MS = 3_000;
/**
 * The line under a plain host section with no rows (app-wide-surfaces-cover-every-host): "empty" only when the host is
 * online and has been long enough for its list to arrive; offline, connecting, in error or still loading, it can't say.
 * `onlineForMs`: how long the section has seen the host online (0 when it just came online).
 */
export function hostListNote(status: string, rows: number, onlineForMs: number): string | null {
  if (rows > 0) return null;
  return status === "online" && onlineForMs >= LIST_SETTLE_MS ? HOST_EMPTY : HOST_UNREACHABLE;
}
