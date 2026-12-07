import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "./support/store-temp-dir";

const require = createRequire(import.meta.url);

test("glob keeps absolute ignore rules literal when the root contains braces", async t => {
  const base = await tempDir(t, "glob-override-");
  const cwd = join(base, "root{7,8}");
  mkdirSync(cwd);
  writeFileSync(join(cwd, "keep.txt"), "x");
  writeFileSync(join(cwd, "skip.log"), "x");
  const { globSync } = require("glob");
  assert.deepEqual(globSync("*", { cwd, root: cwd, ignore: ["/skip.log"], platform: "posix" }), ["keep.txt"]);
});

test("Babel coverage instrumentation loads and instruments with the overridden test-exclude", () => {
  const babel = require("@babel/core");
  const result = babel.transformSync("export const value = 1;", {
    filename: join(process.cwd(), "client", "example.js"),
    configFile: false,
    babelrc: false,
    plugins: [[require("babel-plugin-istanbul").default, { cwd: process.cwd(), exclude: ["**/excluded.js"] }]],
  });
  assert.match(result.code, /__coverage__/);
  const TestExclude = require("test-exclude");
  const filter = new TestExclude({ cwd: process.cwd(), exclude: ["**/excluded.js"] });
  assert.equal(filter.shouldInstrument(join(process.cwd(), "client/example.js")), true);
  assert.equal(filter.shouldInstrument(join(process.cwd(), "client/excluded.js")), false);
});

test("React Native codegen and debugger launcher retain their required APIs", async t => {
  const codegen = require("@react-native/codegen/lib/cli/combine/combine-js-to-schema.js");
  const directory = await tempDir(t, "codegen-glob-");
  // Passing a directory exercises codegen's glob.sync call.
  assert.deepEqual(codegen.combineSchemasInFileList([directory]).modules, {});
  const middleware = dirname(require.resolve("@react-native/dev-middleware/package.json"));
  const launcher = require(join(middleware, "dist/utils/DefaultBrowserLauncher.js")).default;
  assert.equal(typeof launcher.launchDebuggerAppWindow, "function");
  const { Launcher } = require("chromium-edge-launcher");
  assert.equal(typeof Launcher.getFirstInstallation, "function");
});
