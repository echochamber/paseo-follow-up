import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
// @ts-expect-error plain JS build helper
import { inlineShared } from "../scripts/inline.mjs";

/**
 * scripts/build.mjs copies these sources into the TypeScript modules the plugin ships. A source edited without a
 * rebuild would ship stale code, and a generated file written as one long string conflicts on every pair of PRs that
 * touch its source. Keep this list in step with GENERATED in scripts/build.mjs.
 */
const GENERATED: Array<[source: string, generated: string, name: string]> = [
  ["server/mcp.mjs", "server/mcp-source.ts", "mcpSource"],
  ["server/agent-hook.mjs", "server/hook-source.ts", "hookSource"],
  ["server/overseer-prompt.md", "server/overseer-prompt-source.ts", "overseerPrompt"],
  ["server/wait-runner.sh", "server/wait-runner-source.ts", "runnerSource"],
  ["server/update-watchdog.mjs", "server/update-watchdog-source.ts", "watchdogSource"],
];

test("every server/*-source.ts is a known generated file", async () => {
  const found = (await readdir("server")).filter(f => f.endsWith("-source.ts")).map(f => `server/${f}`).sort();
  assert.deepEqual(found, GENERATED.map(([, generated]) => generated).sort());
});

for (const [source, generated, name] of GENERATED) {
  test(`${generated} equals ${source} (run node scripts/build.mjs)`, async () => {
    const mod = await import(`../${generated}`);
    assert.equal(mod[name], inlineShared(resolve(source)));
  });

  test(`${generated} has one line per source line, so it merges like ${source}`, async () => {
    const sourceLines = inlineShared(resolve(source)).split("\n").length;
    const generatedLines = (await readFile(generated, "utf8")).split("\n").length;
    assert.ok(generatedLines >= sourceLines, `${generated} has ${generatedLines} lines for ${sourceLines} source lines`);
  });
}

/**
 * The generated modules load (`generated-modules-load`, invariant 283's 2026-12-06 bridge break): each shipped .mjs, with
 * its shared modules inlined, parses as a module. A duplicate export from inlining (settings-search.mjs re-exporting
 * layout-swap.mjs's `layoutHint`) made the stdio bridge throw a SyntaxError before it ran a line; only the daemon-client
 * tests deep in the full suite saw it. scripts/build.mjs runs the same check.
 */
const parses = (text: string) => {
  const dir = mkdtempSync(join(tmpdir(), "follow-up-gen-"));
  try {
    const file = join(dir, "module.mjs");
    writeFileSync(file, text);
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
    return null;
  } catch (error) { return String((error as { stderr?: unknown }).stderr ?? error); } finally { rmSync(dir, { recursive: true, force: true }); }
};
for (const [source, generated, name] of GENERATED.filter(([source]) => source.endsWith(".mjs"))) {
  test(`${generated} parses as a module (the shipped ${source} can start)`, async () => {
    const mod = await import(`../${generated}`);
    assert.equal(parses(mod[name]), null);
  });
}

test("inlining drops a re-export of a name an inlined module already exported", () => {
  const root = mkdtempSync(join(tmpdir(), "follow-up-inline-"));
  try {
    mkdirSync(join(root, "shared")); mkdirSync(join(root, "server"));
    writeFileSync(join(root, "shared", "hint.mjs"), "export function hint() { return 1; }\n");
    writeFileSync(join(root, "shared", "search.mjs"), 'import { hint } from "./hint.mjs";\nexport function search() { return hint(); }\nexport { hint, search as find };\n');
    writeFileSync(join(root, "server", "bridge.mjs"), 'import { search } from "../shared/search.mjs";\nconsole.log(search());\n');
    const text = inlineShared(join(root, "server", "bridge.mjs"), root);
    assert.equal(parses(text), null, text);
    assert.match(text, /^export \{ search as find \};$/m, "a new name in the list stays");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
