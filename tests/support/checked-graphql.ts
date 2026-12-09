// Every GraphQL stub in tests goes through here, so it checks variables as GitHub does (scripts/graphql-vars.mjs):
// a declared type the value doesn't have, or a missing required variable, gets GitHub's `{ errors }` reply instead
// of the stub's answer. tests/graphql-stubs-checked.test.ts fails on a test file that stubs graphql without it.
import { variableErrorReply, variableErrors } from "../../scripts/graphql-vars.mjs";

type Graphql<A, V> = (first: A, query: string, variables: V) => Promise<unknown>;

/** One stub function, checked. RepoApi.graphql's values arrive as strings; graphqlAs's keep their JSON types. */
export function checkedGraphql<A, V extends Record<string, unknown>, R>(fn: (first: A, query: string, variables: V) => Promise<R>): (first: A, query: string, variables: V) => Promise<R> {
  return async (first, query, variables) => {
    const wrong = variableErrors(query, variables ?? {});
    if (wrong.length) return variableErrorReply(wrong) as R;
    return fn(first, query, variables);
  };
}

/** Checks the `graphql` and `graphqlAs` an API stub has, in place (a test may wrap them again later), and returns it. */
export function checkedApi<T extends object>(api: T): T {
  const o = api as { graphql?: Graphql<unknown, Record<string, unknown>>; graphqlAs?: Graphql<unknown, Record<string, unknown>> };
  if (typeof o.graphql === "function") o.graphql = checkedGraphql(o.graphql.bind(api));
  if (typeof o.graphqlAs === "function") o.graphqlAs = checkedGraphql(o.graphqlAs.bind(api));
  return api;
}
