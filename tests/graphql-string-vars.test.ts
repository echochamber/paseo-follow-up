// Every GraphQL variable Follow-up sends through `RepoApi.graphql` (server/github-api.ts) goes as a string: the gh
// path passes each with `gh api -f`, and the REST path posts the same string values. GitHub refuses a string for a
// non-String variable ("Could not coerce value to Int"), so a query that declares `$number: Int!` and sends "631"
// never loads against real GitHub, while a fake GitHub in a test answers it anyway. 2026-12-09: the Pull requests
// page's detail query did exactly that, and no description loaded. A number or a flag goes into the query text
// (`detailQuery`), or the query goes through an API that posts typed JSON (`graphqlAs`) and is listed below.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { detailQuery } from "../server/pr-inbox";

const ROOT = new URL("..", import.meta.url).pathname;

/** Queries that declare a non-String variable and never go through `RepoApi.graphql`, each with why. Empty today. */
const TYPED_ELSEWHERE: Record<string, string> = {
  // graphqlAs posts its variables as a JSON body, so the page's PR ids arrive as a list (invariant 400).
  "server/pr-inbox.ts $ids": "graphqlAs",
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return files(p);
    // The generated sources mirror server/*.mjs, which make no GraphQL request.
    return /\.(ts|mjs)$/.test(f) && !f.endsWith("-source.ts") ? [p] : [];
  });
}

/**
 * Each GraphQL variable declaration in a file's operation headers (`query(...)`, `mutation(...)`): `$name: Type`,
 * `$c${i}: String!` included. Only inside a header, so a `$HOME: …` in a comment isn't one.
 */
function declarations(text: string): { name: string; type: string; line: number }[] {
  const out: { name: string; type: string; line: number }[] = [];
  for (const h of text.matchAll(/\b(?:query|mutation|subscription)\s*(?:\w+\s*)?\(([^()]*)\)/g)) {
    for (const m of h[1]!.matchAll(/\$([A-Za-z_]\w*(?:\$\{\w+\})?)\s*:\s*(\[?[A-Za-z_]\w*!?\]?!?)/g)) {
      out.push({ name: m[1]!, type: m[2]!, line: text.slice(0, h.index! + h[0].indexOf(m[0])).split("\n").length });
    }
  }
  return out;
}

test("every GraphQL variable server/ declares is a String or an ID, so RepoApi.graphql's string values reach GitHub as typed", () => {
  const found: string[] = [];
  const wrong: string[] = [];
  for (const f of files(join(ROOT, "server"))) {
    const rel = relative(ROOT, f);
    for (const d of declarations(readFileSync(f, "utf8"))) {
      found.push(`${rel}:${d.line}`);
      // An ID's input coercion takes a string (the GraphQL spec, and GitHub), so `$thread: ID!` arrives as typed.
      if (/^(String|ID)!?$/.test(d.type)) continue;
      const at = `${rel}:${d.line} $${d.name}: ${d.type}`;
      if (!TYPED_ELSEWHERE[`${rel} $${d.name}`]) wrong.push(at);
    }
  }
  assert.ok(found.length >= 10, `the scan finds the queries it guards (found ${found.length})`);
  assert.deepEqual(wrong, [], "write a number or a flag into the query text instead (see detailQuery in server/pr-inbox.ts)");
});

test("the scan catches the shape it guards", () => {
  assert.deepEqual(declarations("query($owner: String!, $number: Int!, $c${i}: String!, $ids: [ID!]!)").map(d => d.type), ["String!", "Int!", "String!", "[ID!]!"]);
});

test("the detail query carries the PR number in its text and declares only strings", () => {
  const q = detailQuery(631.7);
  assert.match(q, /pullRequest\(number: 631\)/);
  assert.deepEqual(declarations(q).map(d => d.type), ["String!", "String!"]);
});
