import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parse } from "@babel/parser";

/**
 * hooks-run-before-any-return (invariant 277): in a component, every hook call comes before its first early return, so each render
 * calls the same hooks in the same order. 2026-12-06, the view-r-misclick renders: answering a question from its chip on
 * Home blanked the plugin ("Minified React error #300", fewer hooks than expected), because ChipLine's held-pick branch
 * returned before two useRef calls. No lint runs here, so this sweep stands in for rules-of-hooks' early-return check.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = /^use[A-Z0-9]/;
type N = { type: string; [k: string]: unknown };
const FN = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ObjectMethod", "ClassMethod"]);
const kids = (n: N): N[] => Object.entries(n).flatMap(([k, v]) => k === "loc" || k === "extra" ? [] : Array.isArray(v) ? v.filter(x => x && typeof x.type === "string") : v && typeof (v as N).type === "string" ? [v as N] : []);
/** Every node under `n`, but not inside a nested function (a callback's own body is not this render). */
function* walk(n: N): Generator<N> { for (const k of kids(n)) { if (FN.has(k.type)) continue; yield k; yield* walk(k); } }
const calleeName = (n: N): string => { const c = n.callee as N; return c.type === "Identifier" ? c.name as string : c.type === "MemberExpression" && (c.property as N).type === "Identifier" ? (c.property as N).name as string : ""; };

/** For each component or hook (a function named Capital or useX): hook calls in statements after the first that can return. */
export function hooksAfterReturn(src: string): string[] {
  const ast = parse(src, { sourceType: "module", plugins: ["typescript", "jsx"], errorRecovery: true }) as unknown as N;
  const bad: string[] = [];
  const check = (name: string, body: N) => {
    if (body.type !== "BlockStatement") return;
    let after = false;
    for (const st of body.body as N[]) {
      if (after) for (const n of [st, ...walk(st)]) if (n.type === "CallExpression" && HOOK.test(calleeName(n))) bad.push(`${name}: ${calleeName(n)} at line ${(n.loc as { start: { line: number } }).start.line}`);
      if (!after && (st.type === "ReturnStatement" || [...walk(st)].some(n => n.type === "ReturnStatement"))) after = true;
    }
  };
  (function visit(n: N, parent: N | null) {
    if (FN.has(n.type)) {
      const id = n.id as N | null; const name = id?.name as string | undefined ?? (parent?.type === "VariableDeclarator" && (parent.id as N).type === "Identifier" ? (parent.id as N).name as string : undefined);
      if (name && (/^[A-Z]/.test(name) || HOOK.test(name))) check(name, n.body as N);
    }
    for (const k of kids(n)) visit(k, n);
  })(ast, null);
  return bad;
}

test("hooks-run-before-any-return: the sweep sees a hook after an early return, and not one inside a callback", () => {
  assert.deepEqual(hooksAfterReturn("function Row({ h }) { const a = useState(0); if (h) return null; const b = useRef(0); return b; }"), ["Row: useRef at line 1"]);
  assert.deepEqual(hooksAfterReturn("const Line = memo(function Line({ h }) { if (h) { return 1; } useEffect(() => {}); return 2; });"), ["Line: useEffect at line 1"]);
  assert.deepEqual(hooksAfterReturn("function Row({ h }) { const a = useState(0); const f = () => { if (h) return; }; useRef(0); return a; }"), []);
  assert.deepEqual(hooksAfterReturn("function Row() { const x = useMemo(() => { if (1) return 2; return 3; }, []); useRef(0); return x; }"), []);
});

test("hooks-run-before-any-return: no client component calls a hook after an early return", async () => {
  const files = [...(await readdir(join(root, "client"))).filter(f => /\.tsx?$/.test(f)).map(f => `client/${f}`), "index.client.tsx"];
  const bad: string[] = [];
  for (const f of files) for (const b of hooksAfterReturn(await readFile(join(root, f), "utf8"))) bad.push(`${f} ${b}`);
  assert.deepEqual(bad, []);
});
