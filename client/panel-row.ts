// Where a tap on one of the Assistant panel's rows goes (invariant 387, `a-panel-row-tap-shows-its-row`): its tasks,
// Since yesterday, What's moving and an action item's workspace button all hand a Home row key to `onRow`.
//
// 2026-12-10, live QA of 2.8.0-beta.0: on the full-width Assistant page (`view=overseer`, the sidebar view's Assistant
// row and the day's chat card) every such row did nothing on a desktop. Home handed the panel its own select, which only
// sets the detail pane's row; that page draws the panel alone, with no list and no detail pane, so the selection was
// never drawn. A host that draws the panel without a detail pane opens Home on the row instead.

export type PanelRowHost = {
  /** The panel is drawn alone (`view=overseer`): no detail pane on screen to show a selection. */
  alone: boolean;
  /** Phones: a row opens its own screen. */
  route: ((key: string) => void) | null;
  /** Home's detail pane shows this row (in place, beside the list). */
  select: (key: string) => void;
  /** Home with this row selected, from any of Follow-up's screens. */
  openItem: ((key: string) => void) | null;
};

export function panelRowOpener(h: PanelRowHost): (key: string) => void {
  if (h.route) return h.route;
  if (h.alone && h.openItem) return h.openItem;
  return h.select;
}

type RowLike = { key: string; agentId: string | null; workspaceId: string | null };
/**
 * Home's row for a key handed to it (invariant 387): the exact row, else the row now about the same agent or workspace.
 * The day's message keeps the keys it was built with, and a workspace's row changes form (`ws:<id>` while nothing in it
 * needs you, `agent:<id>` once its agent has a row), so a stored key must not stop finding its row.
 */
export function resolveRow<T extends RowLike>(byKey: ReadonlyMap<string, T>, key: string | null): T | null {
  if (!key) return null;
  const exact = byKey.get(key); if (exact) return exact;
  const rows = [...byKey.values()];
  if (key.startsWith("agent:")) return rows.find(x => x.agentId === key.slice(6)) ?? null;
  if (key.startsWith("ws:")) return rows.find(x => x.workspaceId === key.slice(3)) ?? null;
  return null;
}
