import { presetCombo, type KeyPreset } from "../shared/search-key";

/**
 * keys-are-paseo-actions-on-0-20: on Paseo 0.20+ (plugin actions and keybindings, getpaseo/paseo#12122) Search from
 * anywhere and New from anywhere are Paseo actions. They show in Settings → Shortcuts, where the developer changes
 * their keys, and on their Command Center rows with the key. The developer's current pick (the Display setting) is
 * the default key. Older Paseo keeps the document listener in client/search-key.ts and Follow-up's key picker.
 * No react-native here, so tests load it with a fake host.
 */
type Cleanup = () => unknown;
export type ActionsHost = {
  addAction(c: { id: string; title: string; icon?: string; context: "global"; run(): void }): Cleanup;
  addKeybinding(c: { action: string; combo: string }): Cleanup;
  addCommandCenterItem(c: { id: string; action: string; keywords?: string[] }): Cleanup;
};
/** The key a Display setting holds now, and its changes. */
export type AnywhereKey = { preset(): KeyPreset; subscribe(listener: () => void): () => void };

export const SEARCH_ACTION = "search";
export const NEW_ACTION = "new";
export const SEARCH_KEYWORDS = ["search", "find", "workspace", "branch", "PR", "omnibox", "shortcut"];

/** The host when it takes actions and keybindings (Paseo 0.20+), else null. */
export function actionsHost(client: unknown): ActionsHost | null {
  const c = client as Partial<Record<"addAction" | "addKeybinding" | "addCommandCenterItem", unknown>> | null;
  return c && typeof c.addAction === "function" && typeof c.addKeybinding === "function" && typeof c.addCommandCenterItem === "function" ? c as unknown as ActionsHost : null;
}

// Which of the two actions are registered now: `<Shortcut action>` throws for one that isn't, so badges ask first.
const live = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
const changed = () => { version++; for (const l of listeners) l(); };
export const actionKeys = {
  /** True while `id` is registered as a Paseo action. */
  has: (id: string) => live.has(id),
  /** Changes with every registration, for useSyncExternalStore. */
  version: () => version,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
};

/** One action with its Command Center row, and a keybinding that follows `key` (None: the action has no key). */
function registerAction(host: ActionsHost, a: { id: string; title: string; icon: string; item: string; keywords: string[]; key: AnywhereKey; run(): void }): () => void {
  const removeAction = host.addAction({ id: a.id, title: a.title, icon: a.icon, context: "global", run: a.run });
  live.add(a.id); changed();
  const removeItem = host.addCommandCenterItem({ id: a.item, action: a.id, keywords: a.keywords });
  let removeBinding: Cleanup | null = null;
  // The binding keeps the action's id, so a key the developer set in Settings → Shortcuts outlives this re-register.
  const bind = () => {
    void removeBinding?.(); removeBinding = null;
    const combo = presetCombo(a.key.preset());
    if (combo) removeBinding = host.addKeybinding({ action: a.id, combo });
  };
  bind();
  let last = a.key.preset();
  const off = a.key.subscribe(() => { const now = a.key.preset(); if (now !== last) { last = now; bind(); } });
  // The key and the row go before the action they name.
  return () => { off(); void removeBinding?.(); void removeItem(); void removeAction(); live.delete(a.id); changed(); };
}

export function installAnywhereActions(host: ActionsHost, o: {
  search: { key: AnywhereKey; run(): void };
  /** New from anywhere exists only while Dispatch is on (invariant 242): `on` now, `follow` its changes. */
  new: { key: AnywhereKey; title: string; keywords?: string[]; run(): void; on(): boolean; follow(listener: (on: boolean) => void): () => void };
}): () => void {
  const stopSearch = registerAction(host, { id: SEARCH_ACTION, title: "Follow-up: Search", icon: "Search", item: "follow-up-search", keywords: SEARCH_KEYWORDS, key: o.search.key, run: o.search.run });
  let stopNew: (() => void) | null = null;
  const syncNew = (on: boolean) => {
    if (on && !stopNew) stopNew = registerAction(host, { id: NEW_ACTION, title: o.new.title, icon: "Plus", item: "follow-up-new", keywords: o.new.keywords ?? [], key: o.new.key, run: o.new.run });
    else if (!on && stopNew) { stopNew(); stopNew = null; }
  };
  syncNew(o.new.on());
  const offNew = o.new.follow(syncNew);
  return () => { offNew(); stopNew?.(); stopNew = null; stopSearch(); };
}

/**
 * keys-are-paseo-actions-on-0-20, for screen readers: Paseo 0.20's `<Shortcut action>` badge is hidden from
 * accessibility, and Paseo gives plugins no way to read an action's current key. The badge's own rendered text is
 * that key (it follows a change in Settings → Shortcuts), so a button with a badge reads it and names the key in its
 * accessible name, as older Paseo's "Dispatch (Ctrl+Shift+O)" does.
 */
type TextNode = { textContent: string | null };
type Observer = { observe(target: unknown, options: { subtree: boolean; childList: boolean; characterData: boolean }): void; disconnect(): void };
/** The badge's key as drawn ("Ctrl+Shift+O", "⇧⌘O"), or null when it draws nothing (no key, or no hardware keyboard). */
export const badgeText = (el: TextNode | null | undefined): string | null => el?.textContent?.trim() || null;
/** Reads the badge's key now and on every change to what it draws (a key changed in Paseo's Settings → Shortcuts). */
export function watchBadgeText(el: TextNode | null | undefined, onChange: (key: string | null) => void,
  Observe: (new (callback: () => void) => Observer) | undefined = (globalThis as { MutationObserver?: new (callback: () => void) => Observer }).MutationObserver): () => void {
  if (!el) { onChange(null); return () => {}; }
  let last: string | null | undefined;
  const read = () => { const now = badgeText(el); if (now !== last) { last = now; onChange(now); } };
  read();
  if (!Observe) return () => {};
  const observer = new Observe(read);
  observer.observe(el, { subtree: true, childList: true, characterData: true });
  return () => observer.disconnect();
}
/** "Dispatch (Ctrl+Shift+O)": the button's accessible name with the key its badge shows, or the name alone. */
export const labelWithKey = (label: string, key: string | null | undefined): string => key ? `${label} (${key})` : label;
