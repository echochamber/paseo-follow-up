/**
 * Setup's "Use Follow-up as your sidebar" group (invariant 289, the-sidebar-step-shows-only-where-it-helps). Paseo keeps
 * the sidebar view choice in its own app storage and gives plugins no way to set it or to open Settings → Sidebar
 * (0.19.x; Paseo main's `paseo://settings/sidebar` link through `openExternalUrl` is unreleased), so the group names
 * the place and shows a picture of it.
 */

/** Where the choice is, in Paseo's own words; the last part is Follow-up's view title (index.client.tsx). */
export const SIDEBAR_SETUP_PLACE = "Settings → Sidebar → View → Follow-up: Needs you";

/** Paseo's Settings → Sidebar with Follow-up picked (fictional harness data), in the theme's own variant. */
export const SIDEBAR_SETUP_IMAGE = {
  light: "https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-sidebar-setup-light.png",
  dark: "https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-sidebar-setup-dark.png",
  /** Its pixel size, so the frame holds its shape before it loads. */
  width: 1440, height: 248,
  alt: "Paseo's Settings, Sidebar page: the View setting set to Follow-up: Needs you",
} as const;

/**
 * `offered`: this Paseo has sidebar views and Follow-up registered its view. `chosen`: Follow-up's view is on screen as
 * the sidebar. The group shows only when it can help: offered and not chosen yet.
 */
export function sidebarSetupShown({ offered, chosen }: { offered: boolean; chosen: boolean }): boolean {
  return offered && !chosen;
}
