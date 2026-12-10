import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

// The client side (client/, shared/, index.client.tsx) never imports server/, not even a pure file: code both sides
// need lives in shared/ (a vendored kit module included, like shared/report-issue-sheet/).
async function files(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await files(p));
    else if (/\.(?:ts|tsx|mts|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

test("client and shared code never import server code", async () => {
  const bad: string[] = [];
  for (const f of [...await files("client"), ...await files("shared"), "index.client.tsx"]) {
    const src = await readFile(f, "utf8");
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) if (/(^|\/)server\//.test(m[1])) bad.push(`${f} imports ${m[1]}`);
  }
  assert.deepEqual(bad, []);
});
