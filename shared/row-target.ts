// What a list row's key opens when the model no longer has the row (invariant 390, `a-row-click-never-does-nothing`).
// A key names its row (`agent:<id>`, `ws:<id>`); a stale one still names its agent or workspace, which open on their
// own. Anything else is gone, and the click says so. 2026-12-10, live QA of 2.8.0-beta.0: the sidebar view returned
// without a word when the clicked row had left the model between the draw and the click.

export type RowTarget = { kind: "row"; key: string } | { kind: "workspace"; id: string } | { kind: "agent"; id: string } | { kind: "gone" };

/** The words a click on a row that is gone shows. */
export const ROW_GONE = "That row isn't on your list anymore.";

export function rowTarget(key: string, has: (key: string) => boolean): RowTarget {
  if (has(key)) return { kind: "row", key };
  if (key.startsWith("ws:") && key.length > 3) return { kind: "workspace", id: key.slice(3) };
  if (key.startsWith("agent:") && key.length > 6) return { kind: "agent", id: key.slice(6) };
  return { kind: "gone" };
}
