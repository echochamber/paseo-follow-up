import { NEW_ICON } from "./new-name";

// Follow-up's sidebar rows (invariants 332 and 333): pure rules the client rows, Settings' picture and the tests share.

/**
 * Each row's own icon (invariant 332). Paseo's Settings → Sidebar lists every plugin row with one shared icon, so the
 * sidebar is the only place they are told apart by glyph, and each is a plain shape, never a metaphor. Follow-up's row
 * draws `FOLLOW_UP_ICON` (invariant 35). Catch up keeps Layers, its icon on Home's button and in ⌘K. Dispatch is
 * `NEW_ICON` (ClipboardPlus), the same on every Dispatch surface and on no other.
 */
export const ROW_ICONS = { catchUp: "Layers", dispatch: NEW_ICON, prs: "GitPullRequest" } as const;

/**
 * Every row Follow-up registers in Paseo's sidebar, each with the one Display field that switches it (invariant 332):
 * Settings → Chats & display → In the sidebar draws a switch per row, and a row registered anywhere else fails
 * tests/sidebar-rows.test.ts. Dispatch's and Pull requests' rows also follow their feature's switch.
 */
export const SIDEBAR_CARD_ROWS = [
  { id: "follow-up-overview", field: "showSidebar" },
  { id: "catch-up", field: "enable_catch_up_sidebar_row" },
  { id: "new", field: "enable_new_sidebar_row" },
  { id: "prs", field: "enable_prs_sidebar_row" },
] as const;

/** Settings → Following → Pull requests' pointer to its row's switch (one switch per row, invariant 332). */
export const PRS_ROW_POINTER = "Its sidebar row, with Follow-up's other rows, is in Settings → Chats & display → In the sidebar.";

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
