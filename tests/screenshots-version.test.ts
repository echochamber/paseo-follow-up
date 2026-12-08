import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript-5";

const source = readFileSync("scripts/screenshots.mjs", "utf8");
const groups: string[] = ["SHOTS", "REVIEW_SHOTS"].flatMap(name =>
  JSON.parse(source.match(new RegExp(`const ${name} = (\\[[^;]+\\]);`))![1]!));
// Execute the real preflight, without starting a daemon, packing the plugin or launching a browser.
const preflight = source.slice(source.indexOf('const paseoVersion = await exec("paseo"'), source.indexOf("if (changelogArg &&"));
const check = (version: string | null, only: string[], argv: string[] = []) => runInNewContext(
  `(async () => { ${preflight}\nreturn paseoAtLeast; })()`, {
    only, argv,
    exec: async () => ({ stdout: version ?? "" }),
    fail: (message: string) => { throw new Error(message); },
    PASTE_LIKE: (names: string[]) => names.some(n => ["paste-images", "attach-images"].includes(n)),
  });

test("every screenshot group accepts later Paseo minors and majors", async () => {
  for (const version of ["0.20.0", "0.100.0", "1.0.0", "10.0.0"]) {
    for (const group of groups) await assert.doesNotReject(() => check(version, [group]), `${group} on ${version}`);
    for (const flag of ["--sidebar-review", "--overseer-review", "--keys-review", "--parity-review"])
      await assert.doesNotReject(() => check(version, ["home"], [flag]));
  }
});

test("lower bounds reject old or missing CLIs and name the actual requirement", async () => {
  for (const [group, minimum] of [["home", 15], ["chat-section", 15], ["cards", 16], ["view-r", 16], ["sidebar", 16], ["badges", 17]] as const) {
    await assert.doesNotReject(() => check(`0.${minimum}.0`, [group]));
    for (const version of [null, "unknown", `0.${minimum - 1}.99`])
      await assert.rejects(() => check(version, [group]), new RegExp(`${group}.*0\\.${minimum}\\.0 or later`));
  }
  // Combining groups must retain the highest minimum, regardless of selection order.
  await assert.rejects(() => check("0.16.9", ["chat-section", "badges"]), /0\.17\.0 or later/);
  await assert.rejects(() => check("0.15.9", ["needs-you-chips", "cards"]), /0\.16\.0 or later/);
});

test("the shared version helper compares patches and accepts CLI output", async () => {
  const atLeast = await check("0.20.0", ["home"]);
  for (const [version, accepted] of [["0.18.0", false], ["Paseo CLI 0.18.1", true], ["0.20.0", true], ["1.0.0", true], [null, false], ["unknown", false]] as const)
    assert.equal(atLeast(version, 0, 18, 1), accepted, String(version));
});

test("no screenshot group or feature gate bypasses the shared lower-bound helper", () => {
  const file = ts.createSourceFile("screenshots.mjs", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const offenders: number[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === "paseoVersion") {
      const p = node.parent;
      const allowed = (ts.isVariableDeclaration(p) && p.name === node)
        || (ts.isCallExpression(p) && p.expression.getText(file) === "paseoAtLeast" && p.arguments[0] === node)
        || ts.isTemplateSpan(p) // diagnostics
        || (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken && ts.isTemplateSpan(p.parent))
        || ts.isShorthandPropertyAssignment(p)
        || (ts.isPropertyAssignment(p) && p.initializer === node); // evidence
      if (!allowed) offenders.push(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.deepEqual(offenders, [], "all comparisons of paseoVersion must use paseoAtLeast");
});
