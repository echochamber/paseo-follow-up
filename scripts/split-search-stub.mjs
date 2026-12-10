// Invariant 400: the page's search asks ids only and reads each PR's fields by id (`nodes(ids:)`). A fake GitHub that
// answers the search with whole PR nodes (every test and render fixture written before the split) goes through here:
// its search reply's PRs get an id (`PR_<repo>#<n>` when they have none), and a `nodes(ids:)` read answers from the
// last search reply's nodes. A fake that answers `nodes(ids:)` itself never calls these.
const idOf = n => n?.id ?? (n?.repository?.nameWithOwner && n?.number ? `PR_${n.repository.nameWithOwner}#${n.number}` : null);

/** Gives every open and merged PR in a search reply an id and remembers the nodes in `known` (a Map), in place. */
export function rememberSearch(reply, known) {
  for (const key of ["open", "merged"]) for (const n of reply?.data?.[key]?.nodes ?? []) {
    const id = idOf(n); if (!id || !n || typeof n !== "object") continue;
    n.id = id; known.set(id, n);
  }
  return reply;
}

/** The reply to a `nodes(ids:)` read, from the remembered nodes. */
export function nodesReply(ids, known) {
  return { data: { rateLimit: { cost: 1, remaining: 4800, limit: 5000, resetAt: new Date(Date.now() + 3_600_000).toISOString() }, nodes: (ids ?? []).map(id => known.get(id) ?? null) } };
}

export const isNodesRead = query => /\bnodes\(ids:/.test(query ?? "");
export const isPageSearch = query => /\bopen: search\(/.test(query ?? "");
