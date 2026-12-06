import { useEffect, useSyncExternalStore, type RefObject } from "react";
import { Platform } from "react-native";
import { TabLink, TabShowing, watchShown } from "../shared/tab-showing";

/** One per client (`shared/tab-showing.ts`): the tab instances report here, and so does the side panel's column. */
const tabs = new TabShowing();
const columns = new TabShowing();
/** What the tab's reader shows, and the panel's picks for it (invariant 278). */
export const tabLink = new TabLink<unknown>();

const useShowing = (store: TabShowing, workspaceId: string) => useSyncExternalStore(l => store.subscribe(l), () => store.showing(workspaceId), () => false);
const useReport = (store: TabShowing, workspaceId: string, root: RefObject<unknown>, enabled: boolean) => {
  useEffect(() => {
    const el = root.current as { isConnected?: boolean; offsetParent?: unknown } | null;
    if (!enabled || Platform.OS !== "web" || !el || typeof el.isConnected !== "boolean") return;
    const report = store.report(workspaceId);
    const stop = watchShown(el as { isConnected: boolean; offsetParent: unknown }, report.set);
    return () => { stop(); report.dispose(); };
  }, [workspaceId, root, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
};

/** Whether this workspace's Follow-up tab is on screen; false when unknown. */
export function useTabShowing(workspaceId: string): boolean { return useShowing(tabs, workspaceId); }
/** The tab instance: reports whether its root is visible, web only; cleaned up on unmount. */
export function useReportTabShowing(workspaceId: string, root: RefObject<unknown>, enabled: boolean): void { useReport(tabs, workspaceId, root, enabled); }
/** Whether the side panel's column for this workspace is on screen (the tab then gives the reader its whole width). */
export function useColumnShowing(workspaceId: string): boolean { return useShowing(columns, workspaceId); }
export function useReportColumnShowing(workspaceId: string, root: RefObject<unknown>, enabled: boolean): void { useReport(columns, workspaceId, root, enabled); }

const quiet = () => () => undefined;
/** The row the tab's reader shows, for the panel's highlight; only the panel's column listens (the tab never redraws on its own publish). */
export function useTabShows(workspaceId: string, enabled: boolean): string | null { return useSyncExternalStore(enabled ? l => tabLink.subscribe(l) : quiet, () => enabled ? tabLink.shows(workspaceId) : null, () => null); }
/** Whether the tab beside draws its reader (wide); only the side panel listens. A narrow tab draws just its index, so the panel must not draw a second one. */
export function useTabReading(workspaceId: string, enabled: boolean): boolean { return useSyncExternalStore(enabled ? l => tabLink.subscribe(l) : quiet, () => enabled && tabLink.reading(workspaceId), () => false); }
/** A pick the panel sent, until a tab takes it; only a tab listens. */
export function useTabPick(workspaceId: string, enabled: boolean): { key: string | null; open: unknown; n: number } | null { return useSyncExternalStore(enabled ? l => tabLink.subscribe(l) : quiet, () => enabled ? tabLink.pending(workspaceId) : null, () => null); }
