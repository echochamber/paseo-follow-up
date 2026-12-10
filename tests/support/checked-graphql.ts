// Every GraphQL stub in tests goes through here, so it checks variables as GitHub does (scripts/graphql-vars.mjs):
// a declared type the value doesn't have, or a missing required variable, gets GitHub's `{ errors }` reply instead
// of the stub's answer. tests/graphql-stubs-checked.test.ts fails on a test file that stubs graphql without it.
import { variableErrorReply, variableErrors } from "../../scripts/graphql-vars.mjs";
import { isNodesRead, isPageSearch, nodesReply, rememberSearch } from "../../scripts/split-search-stub.mjs";

type Graphql<A, V> = (first: A, query: string, variables: V) => Promise<unknown>;

/** One stub function, checked. RepoApi.graphql's values arrive as strings; graphqlAs's keep their JSON types. */
export function checkedGraphql<A, V extends Record<string, unknown>, R>(fn: (first: A, query: string, variables: V) => Promise<R>): (first: A, query: string, variables: V) => Promise<R> {
  return async (first, query, variables) => {
    const wrong = variableErrors(query, variables ?? {});
    if (wrong.length) return variableErrorReply(wrong) as R;
    return fn(first, query, variables);
  };
}

/**
 * Checks the `graphql` and `graphqlAs` an API stub has, in place (a test may wrap them again later), and returns it.
 * A `graphqlAs` stub that answers the page's search with whole PRs also answers its `nodes(ids:)` reads from that
 * search (invariant 400, scripts/split-search-stub.mjs); `ownNodes` leaves those reads to the stub.
 */
export function checkedApi<T extends object>(api: T, opts: { ownNodes?: boolean } = {}): T {
  const o = api as { graphql?: Graphql<unknown, Record<string, unknown>>; graphqlAs?: Graphql<unknown, Record<string, unknown>> };
  if (typeof o.graphql === "function") o.graphql = checkedGraphql(o.graphql.bind(api));
  if (typeof o.graphqlAs === "function") {
    const inner = o.graphqlAs.bind(api);
    const known = new Map<string, unknown>();
    const split: Graphql<unknown, Record<string, unknown>> = opts.ownNodes ? inner : async (account, query, variables) => {
      if (isNodesRead(query)) return nodesReply(variables?.ids as string[] | undefined, known);
      const reply = await inner(account, query, variables);
      return isPageSearch(query) ? rememberSearch(reply, known) : reply;
    };
    o.graphqlAs = checkedGraphql(split);
  }
  return api;
}
