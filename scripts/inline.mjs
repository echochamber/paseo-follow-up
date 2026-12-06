import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
/**
 * What scripts/build.mjs ships for a source file: the file with each import of a plain-JS module under shared/ or
 * server/ (shared/agent-text.mjs, shared/turn-checks.mjs, server/daemon-url.mjs and the kit's
 * server/daemon-endpoint/) replaced by that module's text, once, depth first. The agent hook, the stdio bridge and the
 * update watchdog run from the data directory as single files, so they can't import anything beside them; in the
 * repository they import it like any module. A module inlined this way imports nothing but other such modules and
 * `node:` built-ins (only a server/ one may: Paseo's compiler keeps Node out of shared/), and keeps its private names
 * from colliding with the file it lands in (a duplicate name fails the build's syntax check). A `node:` import that
 * binds only names an earlier line already imported the same way is dropped, so the vendored kit module can import
 * `createRequire` like the file it lands in. Every inlined module's exports land in the one file, so a re-export
 * (`export { name };`) of a name an earlier module already exported would be a duplicate export, a SyntaxError that
 * stops the whole file from loading (2026-12-06: settings-search.mjs re-exported layout-swap.mjs's `layoutHint` and the
 * stdio bridge failed to start). Such names are dropped from the list, and the line when none are left;
 * scripts/build.mjs then checks each generated module's syntax, so any other collision fails the build.
 */
const IMPORT = /^import \{[^}]*\} from "(\.{1,2}\/[^"]+\.mjs)";$/;
const BUILTIN = /^import \{([^}]*)\} from "(node:[^"]+)";$/;
const EXPORT_DECL = /^export (?:async )?(?:function\*?|const|let|var|class)\s+([\w$]+)/;
const EXPORT_LIST = /^export \{([^}]*)\};?$/;
export function inlineShared(path, root = resolve(import.meta.dirname, ".."), seen = new Set(), bound = new Map(), exported = new Set()) {
  const out = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const builtin = BUILTIN.exec(line);
    if (builtin) {
      // local name -> "node:module imported-name"
      const names = builtin[1].split(",").map(s => s.trim()).filter(Boolean).map(s => { const [imported, local = imported] = s.split(/\s+as\s+/); return [local, `${builtin[2]} ${imported}`]; });
      if (names.every(([local, from]) => bound.get(local) === from)) continue;
      for (const [local, from] of names) bound.set(local, from);
      out.push(line);
      continue;
    }
    const decl = EXPORT_DECL.exec(line);
    if (decl) exported.add(decl[1]);
    const list = EXPORT_LIST.exec(line);
    if (list) {
      const names = list[1].split(",").map(n => n.trim()).filter(Boolean);
      const fresh = names.filter(n => { const as = n.split(/\s+as\s+/).at(-1); return !exported.has(as); });
      for (const n of fresh) exported.add(n.split(/\s+as\s+/).at(-1));
      if (fresh.length) out.push(fresh.length === names.length ? line : `export { ${fresh.join(", ")} };`);
      continue;
    }
    const m = IMPORT.exec(line);
    const target = m ? resolve(dirname(path), m[1]) : null;
    if (!target || !/^(?:shared|server)\//.test(relative(root, target))) { out.push(line); continue; }
    if (seen.has(target)) continue;
    seen.add(target);
    out.push(`// ---- inlined from ${relative(root, target)} by scripts/build.mjs ----`, ...inlineShared(target, root, seen, bound, exported).split("\n"), `// ---- end of ${relative(root, target)} ----`);
  }
  return out.join("\n");
}
