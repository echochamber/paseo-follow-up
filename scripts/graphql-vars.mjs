/**
 * What GitHub checks before it runs a GraphQL request: each variable the operation declares arrives with the JSON type
 * its declaration names (`$number: Int!` a whole number, `String!` a string, `Boolean` true or false, a list an array),
 * and a required one (`!`) is there and not null. The fakes (scripts/fake-github.mjs, tests/support/fake-stats-github.ts)
 * answer a request that fails it the way GitHub does, so a fake can't answer a query real GitHub refuses. 2026-12-09:
 * the Pull requests page sent `$number: Int!` as "631"; every fake answered it, and GitHub answered "Could not coerce
 * value to Int", so no description ever loaded.
 */

/** The operation's variable declarations: name, base type, required, list. Anonymous `{ … }` and `query { … }` have none. */
export function declaredVariables(query) {
  const head = /^\s*(?:query|mutation|subscription)\s*(?:[A-Za-z_]\w*\s*)?\(([^)]*)\)/.exec(String(query ?? ""));
  if (!head) return [];
  return [...head[1].matchAll(/\$([A-Za-z_]\w*)\s*:\s*(\[?)\s*([A-Za-z_]\w*)\s*(!?)\s*(\]?)\s*(!?)/g)].map(m => {
    const list = m[2] === "[";
    return { name: m[1], type: m[3], list, required: list ? m[6] === "!" : m[4] === "!", itemRequired: list && m[4] === "!" };
  });
}

const fits = (type, v) => {
  switch (type) {
    case "Int": return Number.isInteger(v);
    case "Float": return typeof v === "number" && Number.isFinite(v);
    case "Boolean": return typeof v === "boolean";
    case "String": case "ID": case "URI": case "DateTime": case "GitObjectID": case "GitTimestamp": case "HTML": return typeof v === "string" || (type === "ID" && Number.isInteger(v));
    default: return true; // an enum or input object: its own shape isn't checked here
  }
};

/** GitHub's errors for these variables, or [] when they'd be accepted. */
export function variableErrors(query, variables = {}) {
  const errors = [];
  for (const d of declaredVariables(query)) {
    const v = variables?.[d.name];
    const shown = d.list ? `[${d.type}${d.itemRequired ? "!" : ""}]${d.required ? "!" : ""}` : `${d.type}${d.required ? "!" : ""}`;
    if (v === undefined || v === null) {
      if (d.required) errors.push(`Variable $${d.name} of type ${shown} was provided invalid value (Expected value to not be null)`);
      continue;
    }
    const items = d.list ? (Array.isArray(v) ? v : null) : [v];
    if (!items) { errors.push(`Variable $${d.name} of type ${shown} was provided invalid value (Could not coerce value ${JSON.stringify(v)} to a list)`); continue; }
    for (const item of items) {
      if (item === null && !d.itemRequired) continue;
      if (!fits(d.type, item)) { errors.push(`Variable $${d.name} of type ${shown} was provided invalid value (Could not coerce value ${JSON.stringify(item)} to ${d.type})`); break; }
    }
  }
  return errors;
}

/** GitHub's reply to a request whose variables fail: HTTP 200 with `errors` and no `data`. */
export const variableErrorReply = errors => ({ errors: errors.map(message => ({ extensions: { code: "variableMismatch" }, message })) });
