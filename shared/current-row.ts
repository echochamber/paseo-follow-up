/**
 * Where am I (the-current-row-is-always-findable): pure parts of the current row's edge marker and reveal
 * (client/current-row.tsx). The list draws the current row always (the-current-row-is-always-drawn,
 * shared/list-entries.ts); these say where it is relative to what the list shows, and whether a switch may scroll.
 */

/** Which edge of the list the current row is past, or null while it shows (or there is none). */
export type CurrentSide = "above" | "below" | null;

type Keyed = { key: string; type: string; s?: { key: string } };

/** The current row's place in what the list draws: its own row, or a search result for it. -1 when not drawn. */
export function currentIndex(data: readonly Keyed[], key: string | null): number {
  if (!key) return -1;
  return data.findIndex(e => e.key === key ? e.type === "row" || e.type === "overseer" : e.type === "result" && e.s?.key === key);
}

/**
 * Where the current row is against the rows on screen (`visible`: the list's viewable keys). Unknown (nothing
 * reported yet) or showing: null, so the marker never flashes before the list has laid out.
 */
export function currentSide(data: readonly Keyed[], key: string | null, visible: readonly string[]): CurrentSide {
  const at = currentIndex(data, key);
  if (at < 0 || !visible.length) return null;
  if (visible.includes(data[at].key)) return null;
  const shown = visible.map(k => data.findIndex(e => e.key === k)).filter(i => i >= 0);
  if (!shown.length) return null;
  return at < Math.min(...shown) ? "above" : at > Math.max(...shown) ? "below" : null;
}

/**
 * Whether a switch may scroll the list to the new current row: it is drawn and off screen, the list has reported
 * what it shows, the developer hasn't scrolled it themselves within `ownScrollMs` (never-yank-a-list-being-scrolled),
 * and the switch didn't come from a press or key in the list within `ownPickMs` (that row is where they are looking).
 */
export function mayReveal(o: { index: number; visible: readonly string[]; key: string | null; now: number; ownScrollAt: number; ownPickAt: number; ownScrollMs: number; ownPickMs: number; measured: boolean }): boolean {
  if (o.index < 0 || !o.key || !o.measured) return false;
  if (o.visible.includes(o.key)) return false;
  if (o.now - o.ownScrollAt < o.ownScrollMs) return false;
  if (o.now - o.ownPickAt < o.ownPickMs) return false;
  return true;
}

/**
 * Where a drawn row sits against the list's visible box (web: their client rects): null while at least `shown` of its
 * height is inside, else the edge it is past. The list's own viewability report lags a change of what it draws (a
 * fold, a filter), so where the row is drawn, its box decides.
 */
export function sideOfBox(row: { top: number; bottom: number }, view: { top: number; bottom: number }, shown = 0.6): CurrentSide {
  const height = Math.max(1, row.bottom - row.top);
  const inside = Math.max(0, Math.min(row.bottom, view.bottom) - Math.max(row.top, view.top));
  if (inside / height >= shown) return null;
  return (row.top + row.bottom) / 2 < (view.top + view.bottom) / 2 ? "above" : "below";
}
