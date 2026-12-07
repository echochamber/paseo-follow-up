import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const read = (f: string) => readFile(join(root, f), "utf8");
async function clientFiles() {
  const files = (await readdir(join(root, "client"))).filter(f => /\.tsx?$/.test(f)).map(f => `client/${f}`);
  return [...files, "index.client.tsx"];
}

// Invariant 306, popover-pads-and-scrolls-on-every-paseo. Paseo 0.20 stopped padding and scrolling plugin popovers
// (getpaseo/paseo#12088): the pill's popover drew flush to its edges and clipped a tall body. Every host popover draws
// in the kit's popover-canvas, which pads and scrolls on 0.20+ and passes through on older Paseo.
test("every host popover draws in the popover canvas", async () => {
  let popovers = 0;
  for (const file of await clientFiles()) {
    const source = await read(file);
    if (!/kind: "popover"/.test(source)) continue;
    popovers++;
    assert.match(source, /popoverCanvas\(\{ createElement, Fragment, View, ScrollView \}, (raw|hostPopoversAreRawCanvas\(client\))\)/, `${file} builds the canvas`);
    assert.match(source, /hostPopoversAreRawCanvas\(client\)/, `${file} reads the host from the client`);
  }
  assert.ok(popovers > 0, "the pill is a host popover");
  const pill = await read("client/pill.tsx");
  assert.equal(pill.match(/return <Canvas testID="follow-up-pill-popover"/g)?.length, 2, "both of the pill's bodies (Undo and the ask) draw in the canvas");
  assert.match(pill, /<Canvas testID="follow-up-pill-popover" footer=\{footer\}>/, "the footer is pinned below the scroller on 0.20+");
});

test("the vendored canvas is the kit's, unedited", async () => {
  const pkg = JSON.parse(await read("package.json"));
  assert.match(pkg.scripts.verify, /node scripts\/check-vendored\.mjs/);
  assert.ok(!pkg.devDependencies?.["paseo-plugin-kit"], "the kit is vendored, never installed (.npmrc allow-git=none)");
  const { check } = await import("../scripts/check-vendored.mjs");
  assert.deepEqual(check(), []);
});

// Paseo 0.20's New Tab launcher lists every parameterless workspace panel by its title (#12327). Two panels named
// "Follow-up" read as a duplicate row, so each workspace panel has its own title.
test("workspace panels have distinct titles", async () => {
  const titles = [...(await read("index.client.tsx")).matchAll(/addWorkspacePanel\(\{ id: \w+, title: "([^"]+)"/g)].map(m => m[1]);
  assert.ok(titles.length >= 2, "both panels found");
  assert.equal(new Set(titles).size, titles.length, `duplicate panel titles: ${titles.join(", ")}`);
});
