// Every GraphQL stub in tests checks its variables as GitHub does. A stub that answers whatever it is sent let
// `$number: Int!` go out as the string "631" (11c25dce), so a stub either goes through checkedApi / checkedGraphql
// (tests/support/checked-graphql.ts) or calls scripts/graphql-vars.mjs itself.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { checkedApi } from "./support/checked-graphql";

const ROOT = join(import.meta.dirname, "..");
const TESTS = join(ROOT, "tests");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" || name === "fixtures" ? [] : files(path);
    return /\.(ts|mts|mjs|tsx)$/.test(name) ? [path] : [];
  });
}

/** Each place a test file defines a graphql or graphqlAs stub: a property, a method or an assignment. */
function stubSites(text: string): number[] {
  const lines = text.split("\n");
  const sites: number[] = [];
  lines.forEach((line, i) => {
    if (/\bgraphql(As)?\s*:\s*(async\b|\(|[\w.]+\.bind\()|\basync\s+graphql(As)?\s*\(|\.graphql(As)?\s*=\s*(async\b|\()/.test(line)) sites.push(i + 1);
  });
  return sites;
}

/** A stub site is checked when its statement goes through the helper (on its line or the few above it) or the file checks with graphql-vars itself. */
function unchecked(text: string): number[] {
  if (/\bvariableErrors\(/.test(text)) return [];
  const lines = text.split("\n");
  return stubSites(text).filter(n => {
    const near = lines.slice(Math.max(0, n - 4), n).join("\n");
    // A reassignment that wraps the stub it replaces keeps that stub's check.
    if (/\.graphql(As)?\s*=/.test(lines[n - 1]!) && /\b(graphql|api)\(repo, query, vars\)/.test(lines.slice(n - 1, n + 1).join("\n"))) return false;
    return !/checked(Api|Graphql)\(/.test(near);
  });
}

test("every graphql stub in tests checks its variables as GitHub does", () => {
  const self = join(TESTS, "graphql-stubs-checked.test.ts");
  const found: string[] = [];
  let sites = 0;
  for (const path of files(TESTS)) {
    if (path === self) continue;
    const text = readFileSync(path, "utf8");
    sites += stubSites(text).length;
    for (const line of unchecked(text)) found.push(`${relative(ROOT, path)}:${line}`);
  }
  assert.ok(sites >= 15, `found only ${sites} stub sites; the scan no longer sees them`);
  assert.deepEqual(found, [], "wrap these stubs in checkedApi (tests/support/checked-graphql.ts)");
});

test("the scan sees each stub shape and the helper's own check", async () => {
  assert.deepEqual(unchecked('const api = { graphql: async () => ({}), rest: async () => [] };'), [1]);
  assert.deepEqual(unchecked('const api = {\n  async graphql(repo, query) {\n    return {};\n  },\n};'), [2]);
  assert.deepEqual(unchecked('api.graphqlAs = async () => ({});'), [1]);
  assert.deepEqual(unchecked('const api = checkedApi({ graphql: async () => ({}), rest: async () => [] });'), []);
  assert.deepEqual(unchecked('await api.graphql("example/app", "{x}", {});'), [], "a call is no stub");
  const api = checkedApi({ graphql: async (_repo: string, _query: string, _variables: Record<string, string>): Promise<unknown> => ({ data: { ok: true } }), rest: async () => [] });
  const refused = await api.graphql("example/app", "query($number: Int!) { x }", { number: "631" }) as { data?: unknown; errors?: { extensions: { code: string } }[] };
  assert.equal(refused.data, undefined, "a string sent as Int! never reaches the stub");
  assert.equal(refused.errors?.[0]?.extensions.code, "variableMismatch");
  assert.deepEqual(await api.graphql("example/app", "query($owner: String!) { x }", { owner: "example" }), { data: { ok: true } });
});
