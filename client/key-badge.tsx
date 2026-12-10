import * as ui from "@getpaseo/plugin/client/ui";
import { useSyncExternalStore, type ComponentType, type ReactElement } from "react";
import { actionKeys } from "./anywhere-actions";

/** Paseo 0.20's `<Shortcut action>` (absent on older Paseo): the action's keys, with the developer's changes. */
const HostShortcut = (ui as unknown as { Shortcut?: ComponentType<{ action: string }> }).Shortcut;

/** True while `action` is one of Follow-up's registered Paseo actions (Paseo 0.20+), so its keys are Paseo's to show. */
export function useActionKeys(action: string): boolean {
  useSyncExternalStore(actionKeys.subscribe, actionKeys.version, actionKeys.version);
  return !!HostShortcut && actionKeys.has(action);
}

/**
 * keys-are-paseo-actions-on-0-20: where Follow-up names Search's or New's key, Paseo 0.20 draws its own badge, which
 * follows a key changed in Settings → Shortcuts and draws nothing without a key or a hardware keyboard. Null on older
 * Paseo, where the caller keeps its label. Never for an action that isn't registered (Paseo throws at render).
 */
export function useKeyBadge(action: string): ReactElement | null {
  return useActionKeys(action) && HostShortcut ? <HostShortcut action={action} /> : null;
}
