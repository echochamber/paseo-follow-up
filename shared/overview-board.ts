/**
 * The new view's Overview as a board (invariant 343, the-overview-shows-the-whole-workspace): what the Overview draws
 * and where, decided from the reader's width and what the workspace holds. The client (client/view-r.tsx `Board`)
 * draws; this decides. Pure, so the tests read every shape at every width.
 *
 * - The lead tile is Needs you (one card, browsed one ask at a time) when anything needs the developer, else the main
 *   agent (its latest turn and a reply box): the first thing on the board is always what moves the work.
 * - The rest (the main agent when it isn't the lead, pull requests, tasks, agents, cards, the newest card whole) fill
 *   the other columns, each tile into the shortest column so far, in this order, so nothing sits under a blank half.
 * - Columns grow with the width (`boardColumns`): one on a phone, the side panel and a narrow tab, then two, three and
 *   four. Never more columns than tiles to fill them.
 * - A board never shows one tile beside empty space: what exists is shown (Agents whenever there is an agent, the
 *   resources and the recent activity Follow-up already holds), from three columns up or whenever the board would
 *   otherwise hold fewer tiles than three; the client stretches every column to the fold and lets lists show the rows
 *   that fit (2026-12-08 review: a quiet workspace at 2560 was one chat tile with 40 % blank beside it).
 */

export type BoardTile = "needs" | "agent" | "prs" | "tasks" | "agents" | "resources" | "activity" | "cards" | "card";

/** The reader widths, in px, from which the board draws 2, 3 and 4 columns. */
export const BOARD_COLUMNS_AT = [1000, 1560, 2200] as const;
/** A column never draws narrower than this; the lead column never narrower than LEAD_MIN. */
export const COLUMN_MIN = 300;
export const LEAD_MIN = 560;
/** One column: from this width the small tiles (everything after the lead and the main agent) sit two by two. */
export const PAIR_MIN = 640;
/** The rows a tile lists before its "All N" (its section's whole list in the reader). */
export const TILE_ROWS: Record<Exclude<BoardTile, "needs" | "agent" | "card">, number> = { prs: 8, tasks: 6, agents: 5, resources: 5, activity: 6, cards: 4 };
/** A board with fewer tiles than this shows the extras (resources, activity) at any width. */
export const SPARSE_TILES = 3;

export function boardColumns(width: number, phone: boolean): 1 | 2 | 3 | 4 {
  if (phone || width < BOARD_COLUMNS_AT[0]) return 1;
  return width < BOARD_COLUMNS_AT[1] ? 2 : width < BOARD_COLUMNS_AT[2] ? 3 : 4;
}

export type BoardInput = {
  width: number;
  phone: boolean;
  /** Asks in Needs you (the card's count). */
  needs: number;
  /** Whether the workspace has a main agent to show. */
  agent: boolean;
  /** Rows each list tile would draw before its cap (0: no tile). */
  prs: number; tasks: number; agents: number; cards: number;
  /** Resources pinned or found, and the activity rows Follow-up holds (0: no tile). */
  resources: number; activity: number;
};

export type Board = {
  /** Columns left to right; the first is the lead's. One column on a narrow surface. */
  columns: BoardTile[][];
  /** One column wide enough: the small tiles under the lead sit two by two. */
  paired: boolean;
};

/** A tile's height, in list rows, for the balance: a header and its rows, capped as the tile caps them. */
function weight(t: BoardTile, i: BoardInput): number {
  if (t === "needs") return 14;
  if (t === "agent") return 10;
  if (t === "card") return 9;
  return 2 + Math.min(i[t], TILE_ROWS[t]);
}

/** The resource chips under the goal on a desktop board; past these, a Resources tile lists the rest (invariant 343). */
export const BAND_CHIPS = 4;

export function boardLayout(i: BoardInput): Board {
  const lead: BoardTile | null = i.needs > 0 ? "needs" : i.agent ? "agent" : null;
  // The newest card whole only where there is room for it beside everything else (four columns).
  const cols = boardColumns(i.width, i.phone);
  const base: BoardTile[] = [
    ...(lead === "needs" && i.agent ? ["agent" as const] : []),
    ...(i.prs ? ["prs" as const] : []),
    ...(i.tasks ? ["tasks" as const] : []),
    ...(i.agents ? ["agents" as const] : []),
    ...(i.cards && cols === 4 ? ["card" as const] : []),
    // Where the newest card shows in full, the Cards tile lists only the others, and none means no tile.
    ...(i.cards && (cols !== 4 || i.cards > 1) ? ["cards" as const] : []),
  ];
  const head = lead ? [lead] : [];
  const extras = cols >= 3 || head.length + base.length < SPARSE_TILES;
  const rest: BoardTile[] = [...base, ...(extras && i.resources ? ["resources" as const] : []), ...(extras && i.activity ? ["activity" as const] : [])];
  if (cols === 1) return { columns: [[...head, ...rest]], paired: !i.phone && i.width >= PAIR_MIN };
  // Never a column with nothing in it: as many as the tiles fill.
  const n = Math.max(1, Math.min(cols, head.length + rest.length));
  if (n === 1) return { columns: [[...head, ...rest]], paired: false };
  const columns: BoardTile[][] = Array.from({ length: n }, () => []);
  const heights = columns.map(() => 0);
  if (lead) { columns[0]!.push(lead); heights[0] = weight(lead, i); }
  // The lead's column also takes the main agent under Needs you (the work's two live things together), whose chat then
  // grows into the rest of the column.
  let queue = rest;
  if (lead === "needs" && rest[0] === "agent") { columns[0]!.push("agent"); heights[0]! += weight("agent", i); queue = rest.slice(1); }
  const from = lead ? 1 : 0;
  for (const t of queue) {
    let best = from;
    for (let k = from; k < n; k++) if (heights[k]! < heights[best]!) best = k;
    columns[best]!.push(t); heights[best]! += weight(t, i);
  }
  return { columns: columns.filter(c => c.length), paired: false };
}
