import { WORKSPACE_STATE_PRESENCE, WORKSPACE_STATE_VERSION } from "../shared/workspace-state";

/**
 * The presence marker for `follow-up.state` (docs/workspace-state.md): set while Follow-up's client bundle is loaded,
 * so a surface that shows the key can tell a live Follow-up from a key a disabled or uninstalled one left behind.
 * Returns the remover the client's cleanup calls; it removes only its own marker (a newer bundle's stays).
 */
export function announceWorkspaceState(): () => void {
  const key = Symbol.for(WORKSPACE_STATE_PRESENCE);
  const g = globalThis as Record<symbol, unknown>;
  const marker = Object.freeze({ v: WORKSPACE_STATE_VERSION });
  g[key] = marker;
  return () => { if (g[key] === marker) delete g[key]; };
}
