// The fakes' variable check (scripts/graphql-vars.mjs) refuses what GitHub refuses, so no fake answers a query real
// GitHub won't (2026-12-09: `$number: Int!` sent as "631").
import assert from "node:assert/strict";
import { test } from "node:test";
import { declaredVariables, variableErrors } from "../scripts/graphql-vars.mjs";

test("a variable must arrive with its declared JSON type", () => {
  const q = "query($owner: String!, $name: String!, $number: Int!, $draft: Boolean, $ids: [ID!]!) { x }";
  assert.deepEqual(declaredVariables(q).map(d => [d.name, d.type, d.required, d.list]), [["owner", "String", true, false], ["name", "String", true, false], ["number", "Int", true, false], ["draft", "Boolean", false, false], ["ids", "ID", true, true]]);
  assert.deepEqual(variableErrors(q, { owner: "example", name: "app", number: 631, ids: ["a"] }), []);
  assert.match(variableErrors(q, { owner: "example", name: "app", number: "631", ids: [] })[0]!, /\$number of type Int! .*Could not coerce value "631" to Int/);
  assert.match(variableErrors(q, { owner: "example", number: 631, ids: [] })[0]!, /\$name of type String! .*not be null/, "a missing required variable");
  assert.match(variableErrors(q, { owner: "example", name: "app", number: 631, draft: "true", ids: [] })[0]!, /\$draft of type Boolean/);
  assert.match(variableErrors(q, { owner: 1, name: "app", number: 631, ids: [] })[0]!, /\$owner of type String!/);
  assert.match(variableErrors(q, { owner: "example", name: "app", number: 631, ids: "a" })[0]!, /to a list/);
});

test("an operation without declarations takes anything", () => {
  assert.deepEqual(variableErrors("{ viewer { login } }", { x: 1 }), []);
  assert.deepEqual(variableErrors("query { viewer { login } }"), []);
  assert.deepEqual(declaredVariables("mutation Reply($thread: ID!, $body: String!) { x }").map(d => d.name), ["thread", "body"]);
});
