// The client entry the npm package ships (`hermes-sees-what-v8-sees`, AGENTS.md invariant 299).
//
// Paseo compiles a plugin's client from source (esbuild, es2020) and the phone app evaluates that bundle with Hermes
// from source, without Metro, whose Babel step lowers block scoping for app code. Hermes compiles plugin source without
// block scoping, so `let` and `const` behave as `var`: a closure made in a loop sees the loop variable's last value (on
// an index loop, one past the end: undefined), on phones only. Paseo's own compiler patches that for esbuild's interop
// getters (makeHermesInteropEager); nothing patches the plugin's code.
//
// So the package ships `index.client.ts`, which Paseo prefers over `index.client.tsx` (CLIENT_ENTRY_FILENAMES): the
// client bundled once here with the same externals Paseo gives it, then lowered by Babel's block-scoping transform, so
// every loop binding a closure keeps is its own and no `let` or `const` is left for Hermes to read as `var`. Written
// by `prepack` and removed by `postpack`, so a working tree never holds a stale copy that would shadow the source
// (a directory install, as the harness does, compiles index.client.tsx as before).
import { writeFileSync, rmSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * What Paseo's client compile leaves external (its runtime injects them), exactly: a module missing here would be
 * bundled twice (a second React), one extra would be imported from a host that never supplies it. Mirrors Paseo's
 * `compileTarget` in packages/server/src/server/plugins/compiler.ts (dist: compiler-build.js), whose client list is
 * `PLUGIN_SDK_SPECIFIERS` (plugin-sdk-specifiers.ts) plus five names. tests/hermes-sees-what-v8-sees.test.ts reads that
 * list from the installed Paseo and fails when the two differ.
 */
export const CLIENT_EXTERNALS = [
  "@getpaseo/plugin", "@getpaseo/plugin/server", "@getpaseo/plugin/server/provider", "@getpaseo/plugin/server/usage",
  "@getpaseo/plugin/server/acp", "@getpaseo/plugin/client", "@getpaseo/plugin/client/ui", "@getpaseo/plugin/client/react-native",
  "@tanstack/react-query", "react", "react/jsx-runtime", "react-native", "zod",
];
export const SHIPPED_ENTRY = "index.client.ts";
const root = fileURLToPath(new URL("..", import.meta.url));

/** The shipped client entry's source text: index.client.tsx bundled (ESM, externals kept), then block-scoping lowered. */
export async function buildClientEntry() {
  const { build } = await import("esbuild");
  const babel = await import("@babel/core");
  const bundled = await build({
    entryPoints: [`${root}index.client.tsx`], absWorkingDir: root, bundle: true, format: "esm", jsx: "automatic", platform: "neutral",
    target: "es2020", mainFields: ["module", "main"], external: CLIENT_EXTERNALS, write: false, logLevel: "silent", legalComments: "none",
  });
  const lowered = await babel.transformAsync(bundled.outputFiles[0].text, {
    babelrc: false, configFile: false, sourceType: "module", compact: false, comments: false,
    plugins: [["@babel/plugin-transform-block-scoping", { tdz: false, throwIfClosureRequired: false }]],
  });
  if (!lowered?.code) throw new Error("scripts/build-client.mjs: Babel produced no output");
  return `// @ts-nocheck\n// Generated at pack time by scripts/build-client.mjs from index.client.tsx (invariant 299). Edit the source.\n${lowered.code}\n`;
}

// Resolved on both sides: import.meta.url is the real path, argv[1] the path as typed (a symlinked folder differs).
if ((() => { try { return !!process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })()) {
  const path = `${root}${SHIPPED_ENTRY}`;
  if (process.argv.includes("--clean")) rmSync(path, { force: true });
  else {
    const started = Date.now();
    const text = await buildClientEntry();
    writeFileSync(path, text);
    process.stderr.write(`scripts/build-client.mjs: ${SHIPPED_ENTRY} ${Math.round(text.length / 1024)} KB in ${Date.now() - started} ms\n`);
  }
}
