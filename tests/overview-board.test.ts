import { test } from "node:test";
import assert from "node:assert/strict";
import { boardColumns, boardLayout, BOARD_COLUMNS_AT, type BoardInput, type BoardTile } from "../shared/overview-board";

// the-overview-shows-the-whole-workspace (invariant 320): the Overview's board, every shape the live survey found
// (numbers only) at every width the renders use.
const READER = { 1440: 820, 1920: 1220, 2560: 1860, 3440: 2740 } as const;
const SHAPES: Record<string, Omit<BoardInput, "width" | "phone">> = {
  quiet: { needs: 0, agent: true, prs: 0, tasks: 0, agents: 0, cards: 0 },
  few: { needs: 1, agent: true, prs: 1, tasks: 1, agents: 0, cards: 0 },
  bigAsk: { needs: 1, agent: true, prs: 1, tasks: 2, agents: 0, cards: 0 },
  busy: { needs: 4, agent: true, prs: 9, tasks: 6, agents: 3, cards: 0 },
  huge: { needs: 2, agent: true, prs: 12, tasks: 8, agents: 2, cards: 1 },
  research: { needs: 1, agent: true, prs: 0, tasks: 0, agents: 0, cards: 3 },
  packed: { needs: 5, agent: true, prs: 6, tasks: 3, agents: 3, cards: 4 },
};
const tiles = (s: Omit<BoardInput, "width" | "phone">): BoardTile[] => [
  ...(s.needs ? ["needs" as const] : []), ...(s.agent ? ["agent" as const] : []), ...(s.prs ? ["prs" as const] : []),
  ...(s.tasks ? ["tasks" as const] : []), ...(s.agents ? ["agents" as const] : []), ...(s.cards ? ["cards" as const] : []),
];

test("columns grow with the reader's width, and a phone or the side panel draws one", () => {
  assert.equal(boardColumns(READER[1440], false), 1);
  assert.equal(boardColumns(READER[1920], false), 2);
  assert.equal(boardColumns(READER[2560], false), 3);
  assert.equal(boardColumns(READER[3440], false), 4);
  assert.equal(boardColumns(3000, true), 1);
  assert.equal(boardColumns(BOARD_COLUMNS_AT[0] - 1, false), 1);
});

test("every shape draws every tile it has, once, at every width; the lead is first", () => {
  for (const [name, s] of Object.entries(SHAPES)) for (const width of [390, ...Object.values(READER)]) {
    const b = boardLayout({ ...s, width, phone: width === 390 });
    const drawn = b.columns.flat();
    const want = tiles(s);
    for (const t of want) assert.equal(drawn.filter(x => x === t).length, 1, `${name} @${width}: ${t} once`);
    assert.ok(drawn.every(t => want.includes(t) || t === "card"), `${name} @${width}: nothing it lacks`);
    assert.equal(b.columns[0]![0], s.needs ? "needs" : "agent", `${name} @${width}: the lead`);
    assert.ok(b.columns.every(c => c.length), `${name} @${width}: no empty column`);
  }
});

test("Needs you leads whenever anything needs the developer; else the main agent's turn does", () => {
  assert.deepEqual(boardLayout({ ...SHAPES.quiet!, width: READER[3440], phone: false }).columns, [["agent"]]);
  const busy = boardLayout({ ...SHAPES.busy!, width: READER[1920], phone: false });
  assert.deepEqual(busy.columns[0], ["needs", "agent"], "two columns: Needs you and the main agent together");
});

test("the newest card is drawn whole only with four columns", () => {
  assert.ok(boardLayout({ ...SHAPES.packed!, width: READER[3440], phone: false }).columns.flat().includes("card"));
  for (const w of [READER[1440], READER[1920], READER[2560]]) assert.ok(!boardLayout({ ...SHAPES.packed!, width: w, phone: false }).columns.flat().includes("card"));
});

test("a wide board uses its width: the packed workspace fills four columns at 3440 and three at 2560", () => {
  assert.equal(boardLayout({ ...SHAPES.packed!, width: READER[3440], phone: false }).columns.length, 4);
  assert.equal(boardLayout({ ...SHAPES.packed!, width: READER[2560], phone: false }).columns.length, 3);
});

test("one column pairs the small tiles only on a wide enough desktop reader", () => {
  assert.equal(boardLayout({ ...SHAPES.packed!, width: READER[1440], phone: false }).paired, true);
  assert.equal(boardLayout({ ...SHAPES.packed!, width: 390, phone: true }).paired, false);
});
