/**
 * A press on Follow-up's button in a workspace's header (invariant 315, `header-button-opens-what-settings-say`).
 *
 * Display `header_button_opens` picks the target:
 * - "view" (the default): the workspace view as a tab in the main area. A second press while that tab is in front goes
 *   back to the tab that was in front before the first press, so the button switches between the two.
 * - "side": the workspace view docked in the side panel. A second press while it shows there hides the side panel,
 *   as Paseo's own side panel button does.
 *
 * Opening always goes through the same calls as before (`open`), so the first press is unchanged. The layout handle
 * (Paseo 0.19's `client.workspaceLayout`) only decides whether this press closes or goes back. Without it (older
 * Paseo) or when it throws, every press opens, as before.
 */
import type { HeaderButtonOpens } from "./display";

/** The parts of Paseo's `PluginWorkspaceLayout` a press reads. Structural, so older type packages still compile. */
export interface HeaderLayout {
  get(): {
    readonly panes: readonly { readonly id: string; readonly kind: "main" | "explorer"; readonly activeTabId: string | null; readonly tabIds?: readonly string[] }[];
    readonly tabs: readonly { readonly id: string; readonly panelId: string }[];
    readonly focusedTabId: string | null;
  };
  focus(tabId: string): void;
  readonly explorer: { hide(): void };
}

export type HeaderPressResult = "opened" | "closed" | "back" | "kept";

/** Paseo qualifies a plugin's panel ids with the plugin id: `follow-up/follow-up-view`. */
const isPanel = (panelId: string, id: string) => panelId === id || panelId === `follow-up/${id}`;

export interface HeaderPressDeps {
  /** Follow-up's panel ids: the side panel's and the main-area tab's. */
  panels: { side: string; view: string };
  layout: HeaderLayout | null;
  /** Opens the target the way Follow-up always has (`client.openPanel`). */
  open(target: HeaderButtonOpens): void;
  /** The tab in front before the last press opened the view, per workspace. */
  previous: Map<string, string>;
}

export function pressHeader(workspaceId: string, target: HeaderButtonOpens, deps: HeaderPressDeps): HeaderPressResult {
  let state: ReturnType<HeaderLayout["get"]> | null = null;
  try { state = deps.layout?.get() ?? null; } catch { state = null; }
  const tab = (id: string | null) => (id ? state?.tabs.find(t => t.id === id) ?? null : null);
  try {
    if (state && target === "side") {
      const explorer = state.panes.find(p => p.kind === "explorer");
      const shown = tab(explorer?.activeTabId ?? null);
      if (shown && isPanel(shown.panelId, deps.panels.side)) { deps.layout!.explorer.hide(); return "closed"; }
    }
    if (state && target === "view") {
      const front = tab(state.focusedTabId);
      if (front && isPanel(front.panelId, deps.panels.view)) {
        // The tab in front before the first press; else (the workspace opened on the view, or that tab closed) the
        // view's neighbour in its pane, so a press on the view always leads somewhere.
        const remembered = tab(deps.previous.get(workspaceId) ?? null);
        const pane = state.panes.find(p => p.kind === "main" && p.activeTabId === front.id);
        const ids = pane?.tabIds ?? [];
        const at = ids.indexOf(front.id);
        const neighbour = tab([...ids.slice(at + 1), ...ids.slice(0, Math.max(at, 0)).reverse()].find(id => id !== front.id) ?? null);
        const back = remembered && remembered.id !== front.id ? remembered : neighbour;
        if (back) { deps.layout!.focus(back.id); return "back"; }
        return "kept";
      }
      if (front) deps.previous.set(workspaceId, front.id);
    }
  } catch { /* the layout went away mid-press: open, as before */ }
  deps.open(target);
  return "opened";
}
