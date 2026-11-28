import { createContext, createElement, useCallback, useContext, useEffect, type ReactNode } from "react";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { linkTarget } from "../shared/link-open";

/**
 * The one way Follow-up opens a URL (`one-link-opener`; tests/link-open.test.ts fails on any other caller of
 * openExternalUrl, Linking.openURL, window.open or openBrowser). A loopback link opens in Paseo's own browser in its
 * workspace when the host has one (shared/link-open.ts `linkTarget`); everything else opens as before, in the system
 * browser.
 *
 * Paseo 0.18's desktop app gives screens and panels `navigation.openBrowser`; timeline items, popovers and sheets get
 * no navigation, so every navigable surface registers its browser here (`LinkBrowser`, mounted once per surface in
 * index.client.tsx) and any link anywhere can use it. The pinned SDK predates it, so it is feature-checked, never typed.
 */
type OpenBrowser = (input: { url: string; workspaceId: string; serverId?: string }) => void;
type Browser = { open: OpenBrowser; serverId?: string };
const browsers: Browser[] = [];

/** Registers a surface's `navigation.openBrowser`, if its host has one; returns the unregister. */
export function registerBrowser(navigation: unknown, serverId?: string): () => void {
  const open = (navigation as { openBrowser?: unknown } | null | undefined)?.openBrowser;
  if (typeof open !== "function") return () => undefined;
  const entry: Browser = { open: open as OpenBrowser, ...(serverId ? { serverId } : {}) };
  browsers.push(entry);
  return () => { const i = browsers.indexOf(entry); if (i >= 0) browsers.splice(i, 1); };
}

/** Renders nothing: keeps a mounted surface's browser registered while it is on screen. */
export function LinkBrowser({ navigation, serverId }: { navigation: unknown; serverId?: string }): null {
  useEffect(() => registerBrowser(navigation, serverId), [navigation, serverId]);
  return null;
}

/** Opens `url`: Paseo's browser for a loopback link in a workspace when the host has one, else the system browser. */
export async function openLink(url: string, at: { workspaceId?: string | null } = {}): Promise<void> {
  const browser = browsers[browsers.length - 1];
  if (browser && linkTarget(url, { workspaceId: at.workspaceId, paseoBrowser: true }) === "paseo") {
    browser.open({ url, workspaceId: at.workspaceId!, ...(browser.serverId ? { serverId: browser.serverId } : {}) });
    return;
  }
  await openExternalUrl(url);
}

/** Fire and forget: what every link press does. */
export const openLinkQuietly = (url: string, at: { workspaceId?: string | null } = {}) => { void openLink(url, at).catch(() => undefined); };

const LinkWorkspace = createContext<string | null>(null);
/** The workspace every link inside belongs to: each surface that shows one workspace wraps itself in this. */
export function LinkWorkspaceProvider({ workspaceId, children }: { workspaceId: string | null | undefined; children: ReactNode }) {
  return createElement(LinkWorkspace.Provider, { value: workspaceId ?? null }, children);
}
/** `openLinkQuietly` in the nearest LinkWorkspaceProvider's workspace. */
export function useOpenLink(): (url: string) => void {
  const workspaceId = useContext(LinkWorkspace);
  return useCallback((url: string) => openLinkQuietly(url, { workspaceId }), [workspaceId]);
}
