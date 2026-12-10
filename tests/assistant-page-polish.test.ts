// 2026-12-10, live QA of 2.8.0-beta.0 on the Assistant's page. Invariants 388-390, and the panel's intro made true.
// Every string here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// 388 a-panel-line-reads-as-its-row: a main task or What's moving line shows its Home row's line, clamped as the row
// clamps it. Live: one main task's meta was a three-line paragraph about its workspace's agent, unclamped, where Home's
// row shows one line.
test("388: a panel line's meta is clamped like a Home row's line, its whole text still read out", async () => {
  const s = src("client/daily-message.tsx");
  const row = s.slice(s.indexOf("export function LineRow"), s.indexOf("</Pressable>;", s.indexOf("export function LineRow")));
  assert.match(row, /<Text style=\{t\.meta\} numberOfLines=\{META_LINES\(compact\)\}/, "the meta line is clamped");
  assert.match(row, /accessibilityLabel=\{meta \? `\$\{title\}\. \$\{meta\}` : title\}/, "a screen reader still gets the whole line");
  const { META_LINES } = await import("../shared/daily-message");
  assert.equal(META_LINES(false), 1); assert.equal(META_LINES(true), 2);
});

// 389 a-source-error-says-its-source-once: the day's warning line names each source once, in plain words.
// Live: the line read "<source>: <source> HTTP 5xx".
test("389: a source's error names the source once and says what an HTTP status means", async () => {
  const { sourceErrorLine } = await import("../shared/daily-message");
  assert.equal(sourceErrorLine("GitHub", new Error("GitHub HTTP 504")), "GitHub didn't answer (HTTP 504)");
  assert.equal(sourceErrorLine("GitHub", new Error("github: HTTP 429 rate limited")), "GitHub is limiting reads (HTTP 429)");
  assert.equal(sourceErrorLine("Chat", new Error("HTTP 401")), "Chat refused the read; sign in again (HTTP 401)");
  assert.equal(sourceErrorLine("Asks", new Error("The model returned no JSON\nstack…")), "Asks: The model returned no JSON");
  assert.equal(sourceErrorLine("Linear", "Linear: token expired"), "Linear: token expired");
  // Every error the day's message collects goes through it: no hand-built "Label: raw" lines.
  for (const [file, from] of [["server/daily-message.ts", "private async build"], ["index.server.ts", "const dayGround"]] as const) {
    const s = src(file); const body = s.slice(s.indexOf(from), s.indexOf(from) + 6000);
    assert.doesNotMatch(body, /errors\.push\(`/, `${file} builds an error line by hand`);
    assert.match(body, /errors\.push\(sourceErrorLine\(/, `${file} uses sourceErrorLine`);
  }
});

// 390 a-row-click-never-does-nothing: a sidebar row whose key the model no longer has opens what the key names (its
// workspace or agent), else says it's gone. Before: nothing happened.
test("390: a stale sidebar row opens what its key names, else says it's gone", async () => {
  const { rowTarget } = await import("../shared/row-target");
  const has = (k: string) => k === "agent:a1";
  assert.deepEqual(rowTarget("agent:a1", has), { kind: "row", key: "agent:a1" });
  assert.deepEqual(rowTarget("ws:w9", has), { kind: "workspace", id: "w9" });
  assert.deepEqual(rowTarget("agent:a2", has), { kind: "agent", id: "a2" });
  assert.deepEqual(rowTarget("pr:example/app#3", has), { kind: "gone" });
  const s = src("client/sidebar-view.tsx");
  const sel = s.slice(s.indexOf("const onSelect = useCallback"), s.indexOf("const openKey ="));
  assert.match(sel, /rowTarget\(key,/);
  assert.doesNotMatch(sel, /if \(!s\) return;/, "no silent return");
  assert.match(sel, /toast\.show\(ROW_GONE/);
});

test("the Assistant's intro says where its workspace is hidden: Follow-up's lists, not Paseo's sidebar", () => {
  const s = src("client/overseer-panel.tsx");
  assert.doesNotMatch(s, /stays off your lists/);
  assert.match(s, /stays off Follow-up's lists; Paseo's sidebar still shows it/);
});
