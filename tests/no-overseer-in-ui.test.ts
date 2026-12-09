// Invariant 350 (the-assistant-is-never-the-overseer): no string a person or an agent reads says "Overseer".
// The Overseer was renamed the Assistant in 2.8.0; internals (tool and RPC names, settings keys, stored ids, files,
// data paths) keep the old word so nothing breaks for existing installs or agents' prompts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const WORD = /\bOverseer\b/;

/** Strings that must keep the old word, each with its reason. */
const ALLOWED: [file: RegExp, text: RegExp, why: string][] = [
  [/^shared\/(overseer|message-sender|queue)\.ts$/, /^(From the developer via Overseer:|From Tom via Overseer:)$/, "old forwards already in chats still read as forwards"],
  [/^shared\/overseer\.ts$/, /^assistant overseer \$\{/, "search still finds the row by its old name"],
  [/^shared\/overseer\.ts$/, /^Overseer$/, "LEGACY_OVERSEER_TITLE: an old agent's or workspace's title, matched to rename it"],
];

/** Prose that must name the old word, each with its reason. */
const DOC_ALLOWED: [file: RegExp, text: RegExp, why: string][] = [
  [/^changes\/feat-overseer-to-assistant\.md$/, /^- The Overseer is now called the Assistant\.$/, "the release note tells people the old name"],
];

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(join(ROOT, dir), { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p));
    else out.push(p);
  }
  return out;
}

/**
 * Every string, template part, JSX text and regex literal in a source file: the text a person or agent can read.
 * A small lexer (TypeScript 7 ships no JS compiler API): comments drop, strings are read whole, and in code (where
 * JSX text and regexes live) the word counts unless it names a class or type (`new X`, `class X`, `: X`, `{ X`).
 */
function readable(_file: string, source: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  const starts = [0]; for (let k = source.indexOf("\n"); k >= 0; k = source.indexOf("\n", k + 1)) starts.push(k + 1);
  const lineAt = (i: number) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid]! <= i) lo = mid; else hi = mid - 1; } return lo + 1; };
  let i = 0, codeAt = 0;
  const flush = (end: number) => {
    const code = source.slice(codeAt, end);
    for (const m of code.matchAll(/(?<!new )(?<!class )(?<!: )(?<!\{ )\bOverseer\b(?! \|)(?!\s*[({])/g)) out.push({ line: lineAt(codeAt + m.index!), text: code.slice(Math.max(0, m.index! - 30), m.index! + 40) });
  };
  const next = /\/\/|\/\*|["'`]/g;
  while (i < source.length) {
    next.lastIndex = i;
    const m = next.exec(source);
    if (!m) break;
    i = m.index;
    flush(i);
    if (m[0] === "//" || m[0] === "/*") {
      const end = m[0] === "//" ? source.indexOf("\n", i) : source.indexOf("*/", i + 2) + 2;
      i = end <= 1 || end === -1 ? source.length : end; codeAt = i; continue;
    }
    const c = m[0];
    let j = i + 1;
    while (j < source.length && source[j] !== c) { if (source[j] === "\\") j++; else if (c !== "`" && source[j] === "\n") break; j++; }
    const text = source.slice(i + 1, j);
    if (!/^\s*(import|export)\b.*\bfrom\s*$/.test(source.slice(source.lastIndexOf("\n", i) + 1, i))) out.push({ line: lineAt(i), text });
    i = j + 1; codeAt = i;
  }
  flush(source.length);
  return out.filter(s => WORD.test(s.text));
}

/** Markdown prose: code fences and inline code spans are names, not prose. */
function prose(source: string): { line: number; text: string }[] {
  let fence = false;
  return source.split("\n").flatMap((l, i) => {
    if (l.trimStart().startsWith("```")) { fence = !fence; return []; }
    return fence ? [] : [{ line: i + 1, text: l.replace(/`[^`]*`/g, "") }];
  });
}

test("the-assistant-is-never-the-overseer: no user- or agent-facing string says Overseer", async () => {
  const code = (await Promise.all(["client", "shared", "server", "scripts"].map(walk))).flat()
    .concat(["index.client.tsx", "index.server.ts"]).filter(f => /\.(tsx?|mjs)$/.test(f) && !/\.d\.ts$/.test(f))
    // Generated from server/mcp.mjs, agent-hook.mjs, overseer-prompt.md, ... (swept as their sources): their lines are strings.
    .filter(f => !/^server\/(mcp|hook|overseer-prompt|wait-runner|update-watchdog)-source\.ts$/.test(f));
  const docs = (await Promise.all(["docs", "changes", "skills", "server"].map(walk))).flat()
    .concat(["README.md", "OVERVIEW.md", "PRODUCT.md"]).filter(f => f.endsWith(".md"));
  const found: string[] = [];
  for (const file of code) {
    for (const { line, text } of readable(file, await readFile(join(ROOT, file), "utf8"))) {
      if (WORD.test(text) && !ALLOWED.some(([f, t]) => f.test(file) && t.test(text))) found.push(`${file}:${line}: ${text.trim().slice(0, 90)}`);
    }
  }
  for (const file of docs) {
    const source = await readFile(join(ROOT, file), "utf8").catch(() => "");
    for (const { line, text } of prose(source)) if (WORD.test(text) && !DOC_ALLOWED.some(([f, t]) => f.test(file) && t.test(text))) found.push(`${relative(ROOT, join(ROOT, file))}:${line}: ${text.trim().slice(0, 90)}`);
  }
  assert.deepEqual(found, [], "say Assistant (internals keep the old word only in names, ids and comments)");
});

test("the-assistant-is-never-the-overseer: the sweep sees strings, JSX text and regexes, not names or comments", () => {
  const seen = readable("x.tsx", [
    "// the Overseer in a comment",
    "import { Overseer } from \"./overseer\";",
    "const a = new Overseer();",
    "const b = \"Ask the Overseer\";",
    "const c = <Text>Overseer</Text>;",
    "const d = /^Overseer\\. /;",
    "const e = `Hi ${x} Overseer`;",
  ].join("\n")).filter(s => WORD.test(s.text)).map(s => s.line);
  assert.deepEqual(seen, [4, 5, 6, 7]);
});
