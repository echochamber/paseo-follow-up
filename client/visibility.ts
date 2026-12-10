import { AppState } from "react-native";

type Doc = { visibilityState?: string; addEventListener(type: string, fn: () => void): void; removeEventListener(type: string, fn: () => void): void };
const doc = (): Doc | undefined => (globalThis as { document?: Doc }).document;

/**
 * Whether the app is in the foreground (1.3.0-beta.4). Background polls slow down instead of flooding the daemon
 * from a hidden window. Unknown counts as visible.
 */
export function appVisible(): boolean {
  try {
    const d = doc(); if (d?.visibilityState) return d.visibilityState === "visible";
    return AppState.currentState !== "background" && AppState.currentState !== "inactive";
  } catch { return true; }
}
/** Calls `wake` when the app comes back to the foreground, so a slowed poll refreshes right away. */
export function onVisible(wake: () => void): () => void {
  const subscription = (() => { try { return AppState.addEventListener("change", state => { if (state === "active") wake(); }); } catch { return null; } })();
  const listener = () => { if (appVisible()) wake(); };
  try { doc()?.addEventListener("visibilitychange", listener); } catch { /* no DOM */ }
  return () => { subscription?.remove(); try { doc()?.removeEventListener("visibilitychange", listener); } catch { /* no DOM */ } };
}
/** Calls `changed` whenever the app goes to or from the foreground (for `useSyncExternalStore` over `appVisible`). */
export function onVisibilityChange(changed: () => void): () => void {
  const subscription = (() => { try { return AppState.addEventListener("change", changed); } catch { return null; } })();
  try { doc()?.addEventListener("visibilitychange", changed); } catch { /* no DOM */ }
  return () => { subscription?.remove(); try { doc()?.removeEventListener("visibilitychange", changed); } catch { /* no DOM */ } };
}
/**
 * Schedules the next run of a background poll: after `ms` while the app is in the foreground, never while it is
 * hidden (1.4.0: the stores pair this with `onVisible`, which polls once on return).
 */
export function whileVisible(ms: number, run: () => void): ReturnType<typeof setTimeout> | null {
  return appVisible() ? setTimeout(run, ms) : null;
}
/** The poll interval for now: `visibleMs` in the foreground, `hiddenMs` otherwise. */
export const pollDelay = (visibleMs: number, hiddenMs: number): number => appVisible() ? visibleMs : hiddenMs;

type FocusDoc = Doc & { hasFocus?: () => boolean };
type Win = { addEventListener(type: string, fn: () => void): void; removeEventListener(type: string, fn: () => void): void };
const win = (): Win | undefined => { const w = (globalThis as { window?: Win }).window; return w && typeof w.addEventListener === "function" ? w : undefined; };

/**
 * Whether the developer can be looking at the app now: in the foreground (`appVisible`; on a phone the app active) and,
 * on web and desktop, its window focused (`document.hasFocus`). A window open behind another one at 09:00 is visible
 * but not looked at. Unknown counts as looked at.
 */
export function appLookedAt(): boolean {
  if (!appVisible()) return false;
  try { const d = doc() as FocusDoc | undefined; return typeof d?.hasFocus === "function" ? d.hasFocus() : true; } catch { return true; }
}
/** Calls `changed` whenever `appLookedAt` may have changed: foreground, background, window focus and blur. */
export function onLookedAtChange(changed: () => void): () => void {
  const off = onVisibilityChange(changed);
  const w = win();
  try { w?.addEventListener("focus", changed); w?.addEventListener("blur", changed); } catch { /* no window */ }
  return () => { off(); try { w?.removeEventListener("focus", changed); w?.removeEventListener("blur", changed); } catch { /* no window */ } };
}
