import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { tempDir } from "./support/store-temp-dir";
import { dirname, join, relative } from "node:path";

// Invariant 357, no-import-cycles: client/ and shared/ modules import each other without a cycle. A cycle makes
// evaluation order depend on which module loads first: a value read at the top level of one module is still in its
// temporal dead zone when the other side is loaded first. (2.8.0: client/sidebar-rows.tsx read PRS_NAME from
// client/prs-entry.tsx, which reached back to it; tests/pr-copy-line.test.ts loaded the pair the other way round and
// threw "Cannot access 'PRS_NAME' before initialization".) Type-only imports are erased and never count; dynamic
// import() is lazy and never counts.

const root = join(import.meta.dirname, "..");
const SCOPE = ["client", "shared"];
const SOURCE = /\.(tsx?|mjs|js)$/;

// `import … from "x"` / `export … from "x"`: the clause holds names, braces, commas and `* as` only, so it never runs
// across a declaration (`export function f(…)`) into a later import.
const FROM = /(?:^|[;\n])[ \t]*(import|export)[ \t]+(type[ \t]+)?([\w$\s{},*]*?)\s*from\s*["']([^"']+)["']/g;
const BARE = /(?:^|[;\n])[ \t]*import[ \t]*["']([^"']+)["']/g;

/** The value imports in one module's source: specifiers of every import or re-export that survives type erasure. */
export function valueImports(source: string): string[] {
  const src = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
  const out: string[] = [];
  for (const m of src.matchAll(FROM)) {
    if (m[2]) continue; // import type / export type
    const clause = m[3]!.trim();
    const braces = clause.match(/\{([^}]*)\}/);
    const outside = clause.replace(/\{[^}]*\}/, "").replace(/,/g, "").trim();
    // `import { type A, type B } from` erases to nothing; `import X, { type A }` keeps X.
    if (braces && !outside && braces[1]!.split(",").map(s => s.trim()).filter(Boolean).every(s => /^type\s/.test(s))) continue;
    out.push(m[4]!);
  }
  for (const m of src.matchAll(BARE)) out.push(m[1]!);
  return out;
}

function resolveSpec(from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = join(dirname(from), spec);
  for (const c of [base, base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx"), `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}.js`, join(base, "index.ts")]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}

async function sourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await sourceFiles(p));
    else if (SOURCE.test(e.name) && !e.name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

/** Every value edge between the modules under `dirs`, keyed by path relative to `base`. */
export async function importGraph(base: string, dirs: string[]): Promise<Map<string, Set<string>>> {
  const files = (await Promise.all(dirs.map(d => sourceFiles(join(base, d))))).flat();
  const inScope = new Set(files);
  const graph = new Map<string, Set<string>>();
  for (const f of files) {
    const to = new Set<string>();
    for (const spec of valueImports(await readFile(f, "utf8"))) {
      const r = resolveSpec(f, spec);
      if (r && inScope.has(r)) to.add(relative(base, r));
    }
    graph.set(relative(base, f), to);
  }
  return graph;
}

/** One concrete cycle per strongly connected component (Tarjan), each as a path that ends where it starts. */
export function importCycles(graph: Map<string, Set<string>>): string[][] {
  let n = 0;
  const index = new Map<string, number>(), low = new Map<string, number>(), stack: string[] = [], on = new Set<string>();
  const comps: string[][] = [];
  const visit = (v: string) => {
    index.set(v, n); low.set(v, n); n += 1; stack.push(v); on.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) === index.get(v)) {
      const comp: string[] = [];
      let w: string;
      do { w = stack.pop()!; on.delete(w); comp.push(w); } while (w !== v);
      if (comp.length > 1 || graph.get(v)?.has(v)) comps.push(comp);
    }
  };
  for (const v of [...graph.keys()].sort()) if (!index.has(v)) visit(v);
  // A shortest way back to the component's first module (breadth-first inside the component), for a readable message.
  return comps.map(comp => {
    const inComp = new Set(comp);
    const start = [...comp].sort()[0]!;
    const prev = new Map<string, string>();
    const queue = [start];
    while (queue.length) {
      const v = queue.shift()!;
      for (const w of [...graph.get(v) ?? []].sort()) {
        if (!inComp.has(w)) continue;
        if (w === start) {
          const path = [start];
          for (let x: string | undefined = v; x && x !== start; x = prev.get(x)) path.splice(1, 0, x);
          return [...path, start];
        }
        if (!prev.has(w)) { prev.set(w, v); queue.push(w); }
      }
    }
    return [start, start];
  });
}

/** The other modules in the same tangle as a cycle (its strongly connected component), so the message names them all. */
function tangled(graph: Map<string, Set<string>>, cycle: string[]): string {
  const reach = (from: string, edges: (v: string) => Iterable<string>) => {
    const seen = new Set([from]); const todo = [from];
    while (todo.length) for (const w of edges(todo.pop()!)) if (!seen.has(w)) { seen.add(w); todo.push(w); }
    return seen;
  };
  const start = cycle[0]!;
  const back = (v: string) => [...graph].filter(([, to]) => to.has(v)).map(([k]) => k);
  const forward = reach(start, v => graph.get(v) ?? []), backward = reach(start, back);
  const rest = [...forward].filter(v => backward.has(v) && !cycle.includes(v)).sort();
  return rest.length ? ` (tangled with ${rest.join(", ")})` : "";
}

test("357: client/ and shared/ modules import each other without a cycle (type-only imports don't count)", async () => {
  const graph = await importGraph(root, SCOPE);
  assert.ok(graph.size > 300, `read ${graph.size} modules; expected the whole of client/ and shared/`);
  const cycles = importCycles(graph);
  assert.deepEqual(cycles.map(c => c.join(" → ") + tangled(graph, c)), [],
    "Import cycle. Move what the lower module needs into a module of its own that imports neither side (invariant 357).");
});

test("357: the cycle check reads value imports, skips type-only ones, and names the cycle it finds", async t => {
  assert.deepEqual(valueImports([
    `import { a } from "./a";`,
    `import type { B } from "./b";`,
    `import { type C, type D } from "./c";`,
    `import E, { type F } from "./e";`,
    `import { type G, h } from "./g";`,
    `export { i } from "./i";`,
    `export type { J } from "./j";`,
    `export * from "./k";`,
    `import "./side-effect";`,
    `// import { x } from "./commented";`,
    `/* import { y } from "./block"; */`,
    `export function later() { return import("./lazy"); }`,
    `import {\n  m,\n  type N,\n} from "./multi-line";`,
  ].join("\n")), ["./a", "./e", "./g", "./i", "./k", "./multi-line", "./side-effect"]);

  const dir = await tempDir(t, "import-cycles-");
  await mkdir(join(dir, "client"));
  // The 2.8.0 shape: the card reads the page's name from the page's module, which reaches back to the card.
  await writeFile(join(dir, "client", "page.tsx"), `import { CARD } from "./card";\nexport const NAME = "Things";\nexport const PAGE = CARD;\n`);
  await writeFile(join(dir, "client", "card.tsx"), `import { NAME } from "./page";\nexport const CARD = () => NAME;\n`);
  // A type-only edge back never makes a cycle.
  await writeFile(join(dir, "client", "store.ts"), `import type { View } from "./view";\nexport const read = (): View | null => null;\n`);
  await writeFile(join(dir, "client", "view.tsx"), `import { read } from "./store";\nexport type View = { at: number };\nexport const now = read;\n`);
  const cycles = importCycles(await importGraph(dir, ["client"]));
  assert.deepEqual(cycles, [["client/card.tsx", "client/page.tsx", "client/card.tsx"]]);
});
