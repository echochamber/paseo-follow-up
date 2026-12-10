import { useEffect, useRef, useSyncExternalStore } from "react";
import { WithFleet } from "./fleet-view";
import { Animated, Easing, View } from "react-native";
import { useSettings } from "@getpaseo/plugin/client";
import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Icon, SettingsCard, SettingsSwitch, SidebarRow } from "@getpaseo/plugin/client/ui";
import { Pressable, Text } from "./text";
import { displayPreferences } from "../shared/display";
import { displayValues } from "./display-store";
import { subscribeDisplay } from "./display-store";
import { sidebarVisibility } from "./sidebar-visibility";
import { featureOnNow } from "./features";
import { useHomeCounts, type HomeSources } from "./home-data";
import { useSidebarViewActive } from "./inbox";
import { useReducedMotion } from "./motion";
import { FOLLOW_UP_ICON } from "./follow-up-icon";
import { NEW_NAME } from "../shared/new-name";
import { MODE } from "../shared/catch-up";
import { ROW_ICONS, SIDEBAR_CARD_ROWS, catchUpRowOn, countRow, ownedTitle } from "../shared/sidebar-rows";
import { PRS_NAME } from "../shared/pr-inbox";
import type { Theme } from "./kit";

/**
 * Follow-up's sidebar rows (invariants 332 and 333): Follow-up (Home), Catch up and Dispatch, each its own Display
 * switch, all three in one card under Settings → Chats & display → In the sidebar. Paseo owns their order and a
 * per-device hide (its Settings → Sidebar), which it lists by title with one shared icon, so each title names Follow-up
 * (`ownedTitle`) and each row draws an icon of its own (`ROW_ICONS`). The Needs-you count sits on one row: Catch up
 * while its row is on, Follow-up's otherwise (`countRow`).
 */

/** Live Display read for components (null until read). */
export function useDisplayNow() {
  return useSyncExternalStore(subscribeDisplay, displayValues, () => null);
}

/** The sidebar's count badge: the same pill on whichever row carries it. */
export function CountBadge({ theme, count, label }: { theme: PluginSidebarItemProps["theme"]; count: number; label: string }) {
  const c = theme.colors;
  return <View accessibilityLabel={label} style={{ minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: c.statusWarning }}>
    <Text style={{ color: c.surface0, fontSize: 11, lineHeight: 14, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{count}</Text>
  </View>;
}

/**
 * Settings in one press from Follow-up's sidebar row. It sits in the row's trailing slot, so it presses on its own and
 * never opens Home under it; a phone gets a larger target.
 */
export function SidebarGear({ theme, compact, onPress }: { theme: PluginSidebarItemProps["theme"]; compact: boolean; onPress: () => void }) {
  const c = theme.colors;
  return <Pressable accessibilityRole="button" accessibilityLabel="Follow-up settings" hitSlop={compact ? 10 : 4} onPress={onPress}
    style={state => ({ alignItems: "center", justifyContent: "center", width: compact ? 28 : 20, height: compact ? 28 : 20, borderRadius: 4, backgroundColor: (state as { hovered?: boolean }).hovered ? c.surface2 : "transparent" })}>
    <Icon name="Settings" size={compact ? 16 : 13} color={c.foregroundMuted} />
  </Pressable>;
}

function CatchUpRow(sources: HomeSources, screenId: string, open: () => void) {
  // With two hosts or more the count is every host's (one-needs-you-number-fleet-wide, invariant 402).
  const noOpen = () => undefined;
  const Row = ({ currentScreen, theme, counted }: PluginSidebarItemProps & { counted: HomeSources }) => {
    const count = useHomeCounts(counted).needs;
    const inSidebarView = useSidebarViewActive();
    const active = currentScreen?.screenId === screenId && (currentScreen.params as Record<string, unknown> | undefined)?.view === "catchup";
    // Nothing new: the row stays and opens Catch up's "Nothing needs you" end; only the count goes.
    const shown = count > 0 && !inSidebarView;
    return <SidebarRow icon={ROW_ICONS.catchUp} label={MODE.name} active={active} onPress={open}
      trailing={shown ? <CountBadge theme={theme} count={count} label={`${count} to catch up on`} /> : undefined} />;
  };
  return function FollowCatchUpRow(props: PluginSidebarItemProps) {
    return <WithFleet own={sources} openView={noOpen} dockSide={noOpen}>{f => <Row {...props} counted={f.sources} />}</WithFleet>;
  };
}

/** Home's sources, for Settings' picture to count what the sidebar counts (invariant 333). */
let countSources: HomeSources | null = null;

/**
 * The Catch up row: registered while `enable_catch_up_sidebar_row` is on (unreadable means on), live on every device.
 * Off removes only the row: Home's Catch up button and ⌘K's Catch up never read it.
 */
export function contributeCatchUpRow(client: Pick<PluginClientContext, "addSidebarHeaderItem">, sources: HomeSources, screenId: string, open: () => void) {
  countSources = sources;
  const row = sidebarVisibility(() => client.addSidebarHeaderItem({ id: "catch-up", title: ownedTitle(MODE.name), Component: CatchUpRow(sources, screenId, open) }));
  row.set(true);
  const off = subscribeDisplay(values => row.set(catchUpRowOn(values)));
  return () => { off(); row.dispose(); if (countSources === sources) countSources = null; };
}

// ---------------------------------------------------------------------------------------------------------------
// Settings → Chats & display → In the sidebar: one card, a live picture of the sidebar beside a switch per row.

type RowKey = "home" | "catchUp" | "dispatch" | "prs";
type Field = (typeof SIDEBAR_CARD_ROWS)[number]["field"];
/** The card's words, one place (Settings search reads them from the switches, invariant 268). */
export const ROW_HINTS = {
  home: "Opens Home: Needs you first, then your workspaces. Its gear opens Settings.",
  catchUp: "What needs you, one card at a time. The count moves here while it's on.",
  dispatch: `Start work from an issue, a PR or your own words.`,
  dispatchOff: `${NEW_NAME} is off in Settings → ${NEW_NAME}.`,
  prs: "Your pull requests in one place, with how many wait for your review.",
  prsOff: `${PRS_NAME} is off in Settings → Following → ${PRS_NAME}.`,
} as const;

export const SIDEBAR_ROWS_INFO = "Follow-up's rows at the top of Paseo's sidebar, the same on every device. A row you switch off goes; what it opens stays on Home and in ⌘K.";
export const SIDEBAR_ROWS_PASEO = "To reorder these rows, or hide one on this device only: Paseo Settings → Sidebar.";

/** One row of the picture: slides open and fades in when switched on, folds away when off. */
function PreviewRow({ theme, on, icon, label, count, gear, reduced }: { theme: Theme; on: boolean; icon: string | typeof FOLLOW_UP_ICON; label: string; count?: number; gear?: boolean; reduced: boolean }) {
  const c = theme.colors;
  const v = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => { Animated.timing(v, { toValue: on ? 1 : 0, duration: reduced ? 0 : 220, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start(); }, [on, reduced]);
  const height = v.interpolate({ inputRange: [0, 1], outputRange: [0, 30] });
  const shift = v.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] });
  return <Animated.View style={{ height, opacity: v, overflow: "hidden" }}>
    <Animated.View style={{ height: 30, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 10, transform: [{ translateX: shift }] }}>
      {typeof icon === "string" ? <Icon name={icon} size={15} color={c.foreground} /> : <Icon icon={icon} size={15} color={c.foreground} />}
      <Text numberOfLines={1} style={{ flex: 1, color: c.foreground, fontSize: 13, fontWeight: "500" }}>{label}</Text>
      {!!count && <View style={{ minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: c.statusWarning }}><Text style={{ color: c.surface0, fontSize: 10, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{count}</Text></View>}
      {gear && <Icon name="Settings" size={12} color={c.foregroundMuted} />}
    </Animated.View>
  </Animated.View>;
}

function PaseoRow({ theme, icon, label }: { theme: Theme; icon: string; label: string }) {
  const c = theme.colors;
  return <View style={{ height: 30, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 10, opacity: 0.45 }}>
    <Icon name={icon} size={15} color={c.foregroundMuted} />
    <Text numberOfLines={1} style={{ flex: 1, color: c.foregroundMuted, fontSize: 13 }}>{label}</Text>
  </View>;
}

/** The picture: Paseo's rows dimmed, Follow-up's at full strength, a few workspace stubs under them. */
function SidebarPreview({ theme, on, needs, compact }: { theme: Theme; on: Record<RowKey, boolean>; needs: number; compact: boolean }) {
  const c = theme.colors;
  const reduced = useReducedMotion();
  const counted = countRow(on);
  const stub = (w: number, i: number) => <View key={i} style={{ height: 8, width: `${w}%` as `${number}%`, borderRadius: 4, backgroundColor: c.surface2, marginHorizontal: 10, marginTop: 10 }} />;
  return <View accessibilityLabel="Preview of the sidebar" style={{ width: compact ? "100%" : 220, borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1, paddingVertical: 8, overflow: "hidden" }}>
    <PaseoRow theme={theme} icon="Plus" label="New workspace" />
    <PreviewRow theme={theme} reduced={reduced} on={on.home} icon={FOLLOW_UP_ICON} label="Follow-up" count={counted === "home" ? needs : undefined} gear />
    <PreviewRow theme={theme} reduced={reduced} on={on.catchUp} icon={ROW_ICONS.catchUp} label={MODE.name} count={counted === "catchUp" ? needs : undefined} />
    <PreviewRow theme={theme} reduced={reduced} on={on.dispatch} icon={ROW_ICONS.dispatch} label={NEW_NAME} />
    <PreviewRow theme={theme} reduced={reduced} on={on.prs} icon={ROW_ICONS.prs} label={PRS_NAME} />
    <View style={{ height: 1, backgroundColor: c.border, marginHorizontal: 10, marginTop: 8 }} />
    {[62, 78, 50, 70].map(stub)}
    <View style={{ height: 6 }} />
  </View>;
}

/** The sidebar's own count: the same Home counts its row reads, so the picture never shows another number. */
function CountedPreview({ sources, ...rest }: { sources: HomeSources; theme: Theme; on: Record<RowKey, boolean>; compact: boolean }) {
  return <SidebarPreview {...rest} needs={useHomeCounts(sources).needs} />;
}

export function SidebarRowsCard({ theme, compact }: { theme: Theme; compact: boolean }) {
  const settings = useSettings(displayPreferences);
  if (settings.status !== "ready") return null;
  const values = settings.values;
  const dispatchOn = featureOnNow("dispatch");
  const prsOn = featureOnNow("prs");
  const on: Record<RowKey, boolean> = { home: values.showSidebar, catchUp: catchUpRowOn(values), dispatch: dispatchOn && values.enable_new_sidebar_row !== false,
    prs: prsOn && (values as { enable_prs_sidebar_row?: boolean }).enable_prs_sidebar_row !== false };
  const save = (field: Field, v: boolean) => void settings.save({ ...values, [field]: v }, settings.revision);
  const sources = countSources;
  return <SettingsCard>
    <View style={{ flexDirection: compact ? "column" : "row", gap: compact ? 4 : 20, padding: compact ? 12 : 16, paddingBottom: compact ? 0 : 16, alignItems: compact ? "stretch" : "flex-start" }}>
      {sources ? <CountedPreview sources={sources} theme={theme} on={on} compact={compact} /> : <SidebarPreview theme={theme} on={on} needs={0} compact={compact} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <SettingsSwitch label="Follow-up" hint={ROW_HINTS.home} value={on.home} disabled={settings.saving} onValueChange={v => save("showSidebar", v)} />
        <SettingsSwitch label={MODE.name} hint={ROW_HINTS.catchUp} value={on.catchUp} disabled={settings.saving} onValueChange={v => save("enable_catch_up_sidebar_row", v)} />
        <SettingsSwitch label={NEW_NAME} hint={dispatchOn ? ROW_HINTS.dispatch : ROW_HINTS.dispatchOff} value={on.dispatch} disabled={settings.saving || !dispatchOn} onValueChange={v => save("enable_new_sidebar_row", v)} />
        <SettingsSwitch label={PRS_NAME} hint={prsOn ? ROW_HINTS.prs : ROW_HINTS.prsOff} value={on.prs} disabled={settings.saving || !prsOn} onValueChange={v => save("enable_prs_sidebar_row", v)} />
      </View>
    </View>
  </SettingsCard>;
}
