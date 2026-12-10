import { featureOnNow } from "./features";
import { useSyncExternalStore } from "react";
import { useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { displayPreferences } from "../shared/display";
import { isDesktopApp, isMac, newShortcutPreset, shortcutLabel } from "../shared/search-key";
import { errorText } from "./kit";
import { Platform } from "react-native";
import { Text } from "./text";
import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useNewOpen } from "./new";
import type { NewKey } from "./search-key";
import { subscribeDisplay } from "./display-store";
import { sidebarVisibility } from "./sidebar-visibility";
import { ROW_ICONS, ownedTitle } from "../shared/sidebar-rows";
import { NEW_NAME } from "../shared/new-name";
import { useActionKeys, useKeyBadge } from "./key-badge";
import { NEW_ACTION } from "./anywhere-actions";

/**
 * The sidebar's New row (`addSidebarHeaderItem`, id "new"): a + and "New", with New's key on the right on desktop web.
 * It opens New the same way as ⌘K and the key (index.client.tsx `enterNew`) (on a phone, the list screen), and reads as active
 * while New is open. Reads nothing.
 */
export function NewSidebarRow(key: NewKey, enter: (openScreen: PluginSidebarItemProps["openScreen"]) => void) {
  return function FollowNewRow({ openScreen, theme }: PluginSidebarItemProps) {
    const label = useSyncExternalStore(key.subscribe, key.label, key.label);
    // Paseo 0.20: Paseo's badge (keys-are-paseo-actions-on-0-20), which follows Settings → Shortcuts.
    const badge = useKeyBadge(NEW_ACTION);
    const open = useNewOpen();
    return <SidebarRow icon={ROW_ICONS.dispatch} label={NEW_NAME} active={open} onPress={() => enter(openScreen)}
      trailing={badge && Platform.OS === "web" ? badge : label && Platform.OS === "web" ? <Text accessibilityElementsHidden importantForAccessibility="no" style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{label}</Text> : undefined} />;
  };
}

/**
 * The row is optional (new-row-is-optional): it follows the Display switch `enable_new_sidebar_row`, registered while
 * on and removed while off, on every device the developer uses and live when an agent's set_display changes it. It
 * registers at once (the default, so most hosts never flash) and the first Display read removes it when off. Off
 * touches nothing else: Home's + New, ⌘K and New's key keep opening New.
 */
export function contributeNewRow(client: Pick<PluginClientContext, "addSidebarHeaderItem">, key: NewKey, enter: (openScreen: PluginSidebarItemProps["openScreen"]) => void) {
  const row = sidebarVisibility(() => client.addSidebarHeaderItem({ id: "new", title: ownedTitle(NEW_NAME), Component: NewSidebarRow(key, enter) }));
  row.set(true);
  // The row shows while its own switch and Dispatch's (invariant 242) are both on; either one off removes it.
  const off = subscribeDisplay(values => row.set(values.enable_new_sidebar_row !== false && featureOnNow("dispatch")));
  return () => { off(); row.dispose(); };
}

/**
 * The row's switch, one copy for Settings → New work and setup's tour (`NEW_ROW`): its value (null until read), the
 * hint naming New's key on web, and the write, which goes through the Display document like set_display.
 */
export function useNewRowSetting() {
  const display = useSettings(displayPreferences); const toast = useToast();
  const ready = display.status === "ready";
  // Paseo 0.20: the key is Paseo's (Settings → Shortcuts), so the hint doesn't name one that may have changed.
  const paseoKeys = useActionKeys(NEW_ACTION);
  const key = ready && Platform.OS === "web" && !paseoKeys ? shortcutLabel(newShortcutPreset(display.values.new_shortcut, isDesktopApp()), isMac()) : null;
  return {
    value: ready ? display.values.enable_new_sidebar_row : null,
    saving: ready ? display.saving : false,
    key,
    set: (enable_new_sidebar_row: boolean) => {
      if (display.status !== "ready") return;
      void display.save({ ...display.values, enable_new_sidebar_row }, display.revision).catch(e => toast.error(errorText(e)));
    },
  };
}
