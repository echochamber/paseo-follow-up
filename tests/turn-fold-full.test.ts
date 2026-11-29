// The Chat section's read-back (AGENTS.md invariant 172): `foldTurn` with `turns` reads that many turns back and says when
// an older one exists; `full` keeps every row and each message's whole text (up to FULL_*_CHARS), so nothing is cut to a
// dead "…". The peek keeps its bounded single turn. The RPC's `turns` cap is MAX_TURNS.
import test from "node:test";
import assert from "node:assert/strict";
import { foldTurn, FULL_MESSAGE_CHARS, MAX_TURNS, MESSAGE_CHARS, TURN_ROWS, type TurnItem } from "../shared/turn";
import { agentTurnRpc } from "../shared/contracts";
import { overflows } from "../shared/turn-clamp";

const you = (text: string): TurnItem => ({ type: "user_message", text });
const reply = (text: string): TurnItem => ({ type: "assistant_message", text });
const run = (n: number): TurnItem[] => Array.from({ length: n }, (_, i) => ({ type: "tool_call", name: "Read", status: "completed", detail: { type: "read", filePath: `src/f${i}.ts` } }));
const turns = (n: number) => Array.from({ length: n }, (_, i) => [you(`Ask ${i + 1}`), ...run(2), reply(`Answer ${i + 1}`)]).flat();

test("foldTurn reads back the asked number of turns and says when there are older ones", () => {
  const items = turns(4);
  const one = foldTurn(items, false);
  assert.equal(one.rows[0]!.kind, "you");
  assert.equal((one.rows[0] as { text: string }).text, "Ask 4");
  const two = foldTurn(items, false, { turns: 2, full: true });
  assert.deepEqual(two.rows.filter(r => r.kind === "you").map(r => (r as { text: string }).text), ["Ask 3", "Ask 4"]);
  assert.equal(two.older, true);
  const all = foldTurn(items, false, { turns: 4, full: true });
  assert.equal(all.older, undefined, "nothing older than the first turn");
});

test("full keeps every row and long text; the peek stays bounded", () => {
  const long = "x".repeat(3000);
  const items = [you(long), ...Array.from({ length: 30 }, (_, i) => [...run(1), reply(`step ${i}`)]).flat()];
  const peek = foldTurn(items, false);
  assert.ok(peek.rows.length <= TURN_ROWS);
  const full = foldTurn(items, false, { full: true });
  assert.ok(full.rows.length > TURN_ROWS);
  const first = full.rows[0] as { kind: string; text: string };
  assert.equal(first.kind, "you"); assert.equal(first.text.length, 3000);
  assert.ok(3000 > MESSAGE_CHARS && 3000 < FULL_MESSAGE_CHARS);
});

test("the RPC's turns cap is MAX_TURNS", () => {
  assert.equal(agentTurnRpc.input.safeParse({ agentId: "a", turns: MAX_TURNS }).success, true);
  assert.equal(agentTurnRpc.input.safeParse({ agentId: "a", turns: MAX_TURNS + 1 }).success, false);
});

test("Show more appears only for text that runs past its lines", () => {
  assert.equal(overflows("short", 4), false);
  assert.equal(overflows("a\nb\nc\nd", 4), false);
  assert.equal(overflows("a\nb\nc\nd\ne", 4), true);
  assert.equal(overflows("y".repeat(300), 4), true);
});
