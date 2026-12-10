// No concept names in the UI: the client's own copy never says "Compass", "Morning brief" or "mcpproxy" (the code's
// identifiers keep them). A note from the developer's sources shows its own words ("Dana: renewal call Thu"), never a
// feature name beside it. Shared copy the screens draw is checked by its own tests (nobody, daily-message, priorities).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { nobodyRow } from "../shared/nobody";
import { issueWhy } from "../shared/daily-message";
import { PRIORITY_SOURCE_LABEL } from "../shared/priorities";

const WORDS = /\b(Compass|Morning brief|mcpproxy)\b/;
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

test("no-concept-names: no client string literal or JSX text names Compass, Morning brief or mcpproxy", () => {
  const dir = join(import.meta.dirname, "..", "client");
  const hits: string[] = [];
  for (const f of readdirSync(dir).filter(f => /\.tsx?$/.test(f))) {
    const src = stripComments(readFileSync(join(dir, f), "utf8"));
    // string literals ("…", '…', `…`) and JSX text (>…<)
    for (const m of src.matchAll(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|>[^<>{}\n]+</g)) {
      if (!WORDS.test(m[0])) continue;
      // a data value compared in code ("mcpproxy" as a host id) isn't copy
      const before = src.slice(Math.max(0, m.index! - 6), m.index!);
      if (/^["']mcpproxy["']$/.test(m[0]) && /[=!]==?\s*$/.test(before)) continue;
      hits.push(`${f}: ${m[0].slice(0, 80)}`);
    }
  }
  assert.deepEqual(hits, []);
});

test("no-concept-names: a note's reason is its own words, never '· Compass' or 'Compass ·'", () => {
  const reasons = [{ from: "compass" as const, line: "Dana: renewal call Thu", source: "Dana · product" }];
  assert.equal(issueWhy({ raisedTo: null, reasons } as never), "Dana: renewal call Thu · no workspace on it");
  const row = nobodyRow({ key: "ACME-1", title: "Renewal", due: null, raisedTo: null, reasons } as never, Date.parse("2026-03-04T09:00:00Z"), "UTC");
  assert.equal(row.reason, "Dana: renewal call Thu");
  assert.doesNotMatch(Object.values(PRIORITY_SOURCE_LABEL).join(" "), WORDS);
});
