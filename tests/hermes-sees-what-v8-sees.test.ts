// The client entry the package ships runs the same on the phone's Hermes as on web's V8 (invariant 299). Hermes
// compiles plugin source without block scoping, so every `let` and `const` is a `var` there: a closure made in a loop
// keeps the loop's last value, on phones only. scripts/build-client.mjs lowers block scoping before the package ships,
// so no `let` or `const` is left for the two engines to read differently.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import ts from "typescript-5";
// @ts-expect-error: a plain .mjs build script, no types
import { buildClientEntry, CLIENT_EXTERNALS, SHIPPED_ENTRY } from "../scripts/build-client.mjs";

const built: string = await buildClientEntry();
const source = ts.createSourceFile(SHIPPED_ENTRY, built, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const where = (n: ts.Node) => { const { line } = source.getLineAndCharacterOfPosition(n.getStart()); return `${SHIPPED_ENTRY}:${line + 1}: ${n.getText().slice(0, 100)}`; };
function find(match: (n: ts.Node) => boolean) {
  const hits: string[] = [];
  const visit = (n: ts.Node) => { if (match(n)) hits.push(where(n)); ts.forEachChild(n, visit); };
  visit(source);
  return hits;
}

test("the shipped client entry has no let or const: Hermes, which reads them as var, runs what V8 runs", () => {
  const blockScoped = find(n => ts.isVariableDeclarationList(n) && (n.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) !== 0);
  assert.deepEqual(blockScoped.slice(0, 5), [], `${blockScoped.length} block-scoped declarations left`);
});

test("a closure made in a loop keeps its own iteration's value once lowered", async () => {
  const babel = await import("@babel/core");
  // The same transform, over the shape the phone got wrong: three closures, one per iteration.
  const lowered = (await babel.transformAsync("const out = []; for (let i = 0; i < 3; i++) { const k = `k${i}`; out.push(() => [i, k].join(':')); } result = out.map(f => f()).join(',');", {
    babelrc: false, configFile: false, plugins: [["@babel/plugin-transform-block-scoping", { tdz: false, throwIfClosureRequired: false }]],
  }))!.code!;
  assert.doesNotMatch(lowered, /\b(let|const)\b/, "nothing left for Hermes to read as var");
  const scope = { result: "" };
  new Function("scope", `with (scope) { ${lowered} }`)(scope);
  assert.equal(scope.result, "0:k0,1:k1,2:k2");
});

test("the shipped client entry imports only what Paseo's runtime injects", () => {
  const allowed = (spec: string) => CLIENT_EXTERNALS.some((e: string) => e.endsWith("/*") ? spec.startsWith(e.slice(0, -1)) : spec === e);
  const specs = source.statements.filter(ts.isImportDeclaration).map(d => (d.moduleSpecifier as ts.StringLiteral).text);
  assert.ok(specs.includes("react"), "the bundle keeps react external");
  assert.deepEqual(specs.filter(s => !allowed(s)), [], "every other module is bundled in");
});

test("the package builds the entry at pack time, ships it, and never keeps it in the tree", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts.prepack, "node scripts/build-client.mjs");
  assert.equal(pkg.scripts.postpack, "node scripts/build-client.mjs --clean");
  assert.ok(pkg.files.includes(SHIPPED_ENTRY), "the files list ships it");
  const ignored = execFileSync("git", ["check-ignore", SHIPPED_ENTRY], { cwd: new URL("..", import.meta.url), encoding: "utf8" }).trim();
  assert.equal(ignored, SHIPPED_ENTRY, "a pack that stopped half way can't leave it to be committed (it would shadow index.client.tsx)");
});
