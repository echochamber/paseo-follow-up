import { useMemo, useSyncExternalStore } from "react";
import { english, localesNow, resolveLocale, translator, type Tr } from "../shared/i18n";
import { displayValues } from "./display-store";
import { subscribeDisplay } from "./display-store";

/**
 * Follow-up's text in its own language (invariant 199, docs/translations.md): Display `language`, or with Same as
 * Paseo the app's language. That is read from the host's `client.i18n` (Paseo 0.16+; index.client.tsx hands it over
 * through `setAppLocaleSource`), never through the SDK's `useTranslation` hook: invariant 303 (every hook runs every
 * render). The hook used to be called inside try/catch, and on 2026-12-07 a throw from it on the Android app shifted
 * every later hook's slot (Catch up's "Cannot convert undefined value to object"). Paseo 0.15 has no `i18n`, and a read
 * that throws reads as no language: both are English, never a crash.
 */
type AppLocale = { get: () => string | undefined; subscribe: (listener: () => void) => () => void };
const NONE: AppLocale = { get: () => undefined, subscribe: () => () => {} };
let appLocale: AppLocale = NONE;
const appListeners = new Set<() => void>();
let unsubscribeHost: (() => void) | null = null;

/**
 * index.client.tsx hands the host's language here: `get` reads it (Paseo 0.16's `client.i18n.locale`; absent on 0.15)
 * and `subscribe`, when the host has one, says when it changes. Every reader (useAppLocale, textNow) reads this one source.
 */
export function setAppLocaleSource(get: () => string | undefined, subscribe?: (listener: () => void) => () => void) {
  unsubscribeHost?.(); unsubscribeHost = null;
  appLocale = { get, subscribe: subscribe ?? NONE.subscribe };
  if (appListeners.size) unsubscribeHost = hostSubscribe(changed);
  changed();
}
function changed() { for (const l of [...appListeners]) l(); }
function hostSubscribe(listener: () => void): () => void {
  try { const off = appLocale.subscribe(listener); return typeof off === "function" ? off : () => {}; } catch { return () => {}; }
}
function subscribeAppLocale(listener: () => void): () => void {
  appListeners.add(listener);
  if (appListeners.size === 1) unsubscribeHost = hostSubscribe(changed);
  return () => {
    appListeners.delete(listener);
    if (!appListeners.size) { unsubscribeHost?.(); unsubscribeHost = null; }
  };
}
/** The app's language now; undefined when the host has none or the read throws. */
function appLocaleNow(): string | undefined {
  try { const v = appLocale.get(); return typeof v === "string" && v ? v : undefined; } catch { return undefined; }
}

/** The app's language, live: one plain React hook, the same on every render. */
export function useAppLocale(): string | undefined {
  return useSyncExternalStore(subscribeAppLocale, appLocaleNow, appLocaleNow);
}

/** Display `language` as this client last read it, live. */
export function useLanguageSetting(): string | undefined {
  return useSyncExternalStore(subscribeDisplay, () => displayValues()?.language, () => undefined);
}

/** The lookup every Follow-up surface reads its words through. */
export function useText(): Tr {
  const app = useAppLocale();
  const setting = useLanguageSetting();
  const locale = resolveLocale(setting, app);
  // The locales are read at render time, so a language added under test or by a render run reaches the next render.
  const resource = localesNow()[locale];
  return useMemo(() => locale === "en" ? english : translator(locale), [locale, resource]);
}

/** Outside React (⌘K items, the row menu's builder): the setting's language, or the app's from the host. */
export function textNow(): Tr {
  return translator(resolveLocale(displayValues()?.language, appLocaleNow()));
}
