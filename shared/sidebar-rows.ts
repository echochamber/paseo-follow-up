// Follow-up's sidebar rows (invariants 332 and 333): pure rules the client rows, Settings' picture and the tests share.

/**
 * Each row's own icon (invariant 332). Paseo's Settings → Sidebar lists every plugin row with one shared icon, so the
 * sidebar is the only place they are told apart by glyph: none of these is used anywhere else in Follow-up, and none
 * is a glyph Paseo's own rows draw. Follow-up's row draws `FOLLOW_UP_ICON` (invariant 35). Catch up keeps Layers, its
 * icon on Home's button and in ⌘K. Dispatch is Pickaxe ("go do the work"): Send is the paper plane of Send and the
 * Sending section, and SquarePen is Paseo's New agent.
 */
export const ROW_ICONS = { catchUp: "Layers", dispatch: "Pickaxe" } as const;

/** Paseo's Settings → Sidebar lists plugin rows by title alone; the title names whose row it is. */
export const ownedTitle = (name: string) => `Follow-up: ${name}`;

/** Unknown is not off (invariant 7): only an explicit false hides the row. */
export function catchUpRowOn(values: { enable_catch_up_sidebar_row?: boolean } | null | undefined) {
  return values?.enable_catch_up_sidebar_row !== false;
}

/**
 * The count shows once (invariant 333): on Catch up while its row is on, else on Follow-up's row while that is on,
 * else nowhere in the sidebar (Home still counts).
 */
export function countRow(on: { home: boolean; catchUp: boolean }): "catchUp" | "home" | null {
  return on.catchUp ? "catchUp" : on.home ? "home" : null;
}

/**
 * One row lit at a time: Catch up is Home's screen with `view: "catchup"`, so while the Catch up row is on, that view
 * lights Catch up's row and not Follow-up's. With the Catch up row off, Follow-up's row stays lit for it.
 */
export function followUpRowActive(current: { screenId?: string; params?: unknown } | null | undefined, screenId: string, catchUpRow: boolean) {
  if (current?.screenId !== screenId) return false;
  return !(catchUpRow && (current.params as Record<string, unknown> | undefined)?.view === "catchup");
}
