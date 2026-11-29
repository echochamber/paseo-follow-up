/**
 * Enter in Follow-up's message boxes follows Paseo's composer (docs/client.md#keyboard-send). Paseo 0.17+ has an app
 * setting, Settings → "Send with" (`sendShortcut`: "enter" | "mod-enter"), which plugins can't read through the API.
 * On web the app keeps its settings in AsyncStorage, i.e. localStorage under `@paseo:app-settings`, as JSON; Follow-up
 * reads that key read-only and never writes it. Unreadable, missing or unknown means "enter", Paseo's default.
 * Pure, so tests run it without a DOM.
 */

/** The key Paseo's app settings live under (packages/app/src/hooks/use-settings/keys.ts, APP_SETTINGS_KEY). */
export const PASEO_APP_SETTINGS_KEY = "@paseo:app-settings";

export type SendShortcut = "enter" | "mod-enter";

/** Paseo's stored `sendShortcut` from the raw settings blob, "enter" when absent or unreadable (its own `.catch`). */
export function parseSendShortcut(raw: string | null | undefined): SendShortcut {
  if (!raw) return "enter";
  try {
    const v = (JSON.parse(raw) as { sendShortcut?: unknown } | null)?.sendShortcut;
    return v === "mod-enter" ? "mod-enter" : "enter";
  } catch { return "enter"; }
}

/**
 * What plain Enter does in a message box's multiline field, as Paseo's composer decides it
 * (resolveMessageInputEnterAction): it sends only on web at a desktop width with the setting on "enter". Phones and
 * narrow windows keep Enter as a new line. Cmd/Ctrl+Enter sends either way (client/kit.tsx submitKey).
 */
export function messageEnter(web: boolean, compact: boolean, setting: SendShortcut): SendShortcut {
  return web && !compact && setting === "enter" ? "enter" : "mod-enter";
}

/** Reads the setting now, from `storage` (globalThis.localStorage on web). Any failure reads as "enter". */
export function readSendShortcut(storage: { getItem(key: string): string | null } | null | undefined): SendShortcut {
  try { return parseSendShortcut(storage?.getItem(PASEO_APP_SETTINGS_KEY)); } catch { return "enter"; }
}
