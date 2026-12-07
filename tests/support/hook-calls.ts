import { parse } from "@babel/parser";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Where the client calls a React hook somewhere a render can skip it (invariant 303, tests/hooks-every-render.test.ts):
 * inside a `try` block (a throw part-way leaves the hook list shorter than on the next render), or after a guard
 * `return` in the same function body whose condition can change between renders. Only `try` is scanned mechanically;
 * returns before a hook are listed for review in the test. A hook is a call to `use`, `useX`, or `x.useX`.
 */
export type HookCall = { file: string; line: number; text: string };

type N = { type: string; loc?: { start: { line: number } }; start?: number; end?: number; [k: string]: unknown };
const FUNCTION = /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod)$/;

function hookName(callee: N): string | null {
  let c = callee;
  if (c.type === "TSNonNullExpression") c = c.expression as N;
  if (c.type === "Identifier") return c.name as string;
  if (c.type === "MemberExpression" && (c.property as N).type === "Identifier") return (c.property as N).name as string;
  return null;
}
const isHook = (name: string | null) => !!name && (name === "use" || /^use[A-Z0-9]/.test(name));

export function hookCallsInTry(source: string, file: string): HookCall[] {
  const ast = parse(source, { sourceType: "module", plugins: ["typescript", "jsx"] }) as unknown as N;
  const out: HookCall[] = [];
  const visit = (n: unknown, inTry: boolean): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const x of n) visit(x, inTry); return; }
    const node = n as N;
    if (typeof node.type !== "string") return;
    if (FUNCTION.test(node.type)) inTry = false; // a function made in a try runs later, on its own terms
    if (node.type === "TryStatement") { visit(node.block, true); visit(node.handler, inTry); visit(node.finalizer, inTry); return; }
    if (inTry && node.type === "CallExpression" && isHook(hookName(node.callee as N)))
      out.push({ file, line: node.loc!.start.line, text: source.slice(node.start!, Math.min(node.end!, node.start! + 90)) });
    for (const [k, v] of Object.entries(node)) if (k !== "loc" && k !== "leadingComments" && k !== "trailingComments") visit(v, inTry);
  };
  visit(ast, false);
  return out;
}

/** Every client source file: client/, the entry, and the shared modules the client imports hooks through. */
export function clientSources(root: string): string[] {
  const walk = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);
  return [...walk("client"), "index.client.tsx"];
}

export const read = (root: string, file: string) => readFileSync(join(root, file), "utf8");
