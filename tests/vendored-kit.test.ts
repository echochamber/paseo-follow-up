import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

// vendored-kit-matches-its-tag, for every copy at once: a kit module copied into this repo is found by its header,
// not by a list, so a copy nobody wired into CI fails here (server/call-plugin was never checked until 2.7.1).
const HEADER = /^\/\/ Vendored from paseo-plugin-kit v(\S+) \(([^/]+)\/[^)]+\)\./;
const SKIP = new Set(["node_modules", ".git", "dist", ".paseo-plugin-kit"]);

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await sources(path));
    else if (/\.(?:ts|mts|mjs)$/.test(entry.name)) out.push(path);
  }
  return out;
}

test("vendored-kit-matches-its-tag: every vendored kit module is checked in CI at the one tag its headers name", async () => {
  const copies = new Map<string, string>(); // dir -> kit module
  const versions = new Set<string>();
  for (const file of await sources(".")) {
    const first = (await readFile(file, "utf8")).split("\n", 1)[0];
    const m = HEADER.exec(first);
    if (!m) continue;
    versions.add(m[1]);
    const dir = file.slice(0, file.lastIndexOf("/"));
    assert.equal(copies.get(dir) ?? m[2], m[2], `${dir} holds files of one kit module`);
    copies.set(dir, m[2]);
  }
  assert.ok(copies.size >= 3, "finds the vendored copies (daemon-endpoint, call-plugin, popover-canvas)");
  assert.equal(versions.size, 1, `every vendored file comes from one kit version, got ${[...versions].join(", ")}`);
  const ci = await readFile(".github/workflows/ci.yml", "utf8");
  const tag = [...versions][0].replace(/\./g, "\\.");
  assert.match(ci, new RegExp(`repository: tomgrin10/paseo-plugin-kit\\n\\s+ref: v${tag}\\n`), "CI checks out the kit at that tag");
  for (const [dir, module] of copies) {
    const line = `run: node .paseo-plugin-kit/bin/paseo-kit.mjs vendor --check ${module} ${dir}`;
    assert.ok(ci.split("\n").some(l => l.trim() === line), `CI runs: ${line}`);
  }
});
