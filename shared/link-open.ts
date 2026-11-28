/**
 * Where a link opens (`one-link-opener`). Pure, so the opener (client/open-link.ts) and the tests share one rule.
 *
 * A loopback link (a page served on the daemon host's own loopback, like a dev server at http://localhost:8787) opens in
 * Paseo's own browser, in the workspace the link belongs to: only that browser reaches the host's loopback, by
 * tunnelling through the daemon. That needs the host's `navigation.openBrowser` (Paseo 0.18, desktop app only) and a
 * workspace. Every other link, and every link on the phone or without a workspace, opens in the system browser.
 */
export type LinkTarget = "paseo" | "system";

/** `localhost`, `*.localhost`, `127.0.0.0/8`, `[::1]` and `0.0.0.0`, over http(s) only. */
export function isLoopbackUrl(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "[::1]" || host === "::1" || host === "0.0.0.0") return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  return !!v4 && v4[1] === "127" && v4.slice(2).every(p => Number(p) <= 255);
}

/** Paseo's browser for a loopback link when the host has one and the link has a workspace; else the system browser. */
export function linkTarget(url: string, at: { workspaceId?: string | null; paseoBrowser: boolean }): LinkTarget {
  return at.paseoBrowser && !!at.workspaceId && isLoopbackUrl(url) ? "paseo" : "system";
}
